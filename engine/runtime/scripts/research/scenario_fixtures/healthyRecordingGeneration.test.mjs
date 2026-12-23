import assert from 'node:assert/strict';
import test from 'node:test';
import {HealthyRecordingGeneration, bindHealthyPlayerRecorder} from './healthyRecordingGeneration.mjs';

function trial() {
  return {runId: 'run-1', sourceId: 'a'.repeat(32), phase: 'healthy',
    challenge: {peerId: 'peer', offerHash: 'b'.repeat(64), bindingId: 'c'.repeat(64)}};
}

test('one immutable synthetic snapshot preserves source clocks and unavailable rows', () => {
  const owner = new HealthyRecordingGeneration();
  const input = trial();
  const token = owner.begin(input);
  input.challenge.offerHash = 'd'.repeat(64);
  const browser = {elapsedMs: 5000, fps: 30};
  assert.ok(owner.append(token, 'browser', browser));
  browser.elapsedMs = 6000;
  assert.ok(owner.append(token, 'browser', browser));
  const engine = {runId: 'run-1', elapsedMs: 12, available: false, targetFps: null};
  assert.ok(owner.append(token, 'engine', {...engine, source: 'engine_runtime'}));
  assert.ok(owner.append(token, 'engine', {...engine, source: 'encoder_pipeline'}));
  const snapshot = owner.seal(token);
  assert.deepEqual(snapshot.trial, trial());
  assert.deepEqual(snapshot.browser.map(row => row.elapsedMs), [5000, 6000]);
  assert.deepEqual(snapshot.engine[1], {...engine, source: 'encoder_pipeline'});
  assert.throws(() => { snapshot.engine[1].available = true; }, TypeError);
  assert.equal(owner.append(token, 'browser', browser), false);
  assert.equal(owner.seal(token), null);
});

test('queued callbacks and seals cannot cross replacement, even with identical labels', () => {
  const owner = new HealthyRecordingGeneration();
  const old = owner.begin(trial());
  owner.append(old, 'browser', {elapsedMs: 100});
  const next = owner.begin(trial());
  assert.equal(owner.append(old, 'engine', {runId: 'run-1', elapsedMs: 200}), false);
  assert.equal(owner.seal(old), null);
  assert.ok(owner.append(next, 'browser', {elapsedMs: 1}));
  assert.ok(owner.append(next, 'engine', {runId: 'run-1', elapsedMs: 2}));
  assert.equal(owner.seal(next), null); // One new browser row; old rows were discarded.
  assert.equal(owner.append(next, 'browser', {elapsedMs: 3}), false);
});

test('wrong trial, invalid phase and explicit invalidation close the generation', () => {
  const owner = new HealthyRecordingGeneration();
  let token = owner.begin(trial());
  assert.equal(owner.append(token, 'engine', {runId: 'other', elapsedMs: 0}), false);
  assert.equal(owner.append(token, 'browser', {elapsedMs: 0}), false);
  token = owner.begin(trial());
  owner.invalidate();
  assert.equal(owner.seal(token), null);
  assert.throws(() => owner.begin({...trial(), phase: 'degraded'}), /healthy trial/);
});

test('a malformed engine poll consumes only its own player generation', () => {
  const owner = new HealthyRecordingGeneration();
  const identity = {gameId: 'fixture', sessionId: 'session'};
  const bind = () => bindHealthyPlayerRecorder(owner, trial(), {...identity, isCurrent: () => true});
  const browser = {...identity, elapsedMs: 0};
  const engine = {...identity, runId: 'run-1', capturedAt: 'fixture', elapsedMs: 0, available: true};
  const pair = [{...engine, source: 'engine_runtime'}, {...engine, source: 'encoder_pipeline'}];
  for (const invalid of [[pair[0]], [pair[0], pair[0]], [pair[0], {...pair[1], source: 'other'}],
    [pair[0], {...pair[1], runId: 'other'}], [pair[0], {...pair[1], sessionId: 'other'}]]) {
    const attempt = bind();
    attempt.callbacks.browser(browser);
    attempt.callbacks.engine(pair);
    attempt.callbacks.engine(invalid);
    attempt.callbacks.browser({...browser, elapsedMs: 1});
    attempt.callbacks.complete();
    assert.equal(attempt.seal(), null);
  }
  const previous = bind(), next = bind();
  previous.callbacks.invalidate();
  previous.callbacks.engine([]);
  assert.equal(previous.seal(), null);
  next.callbacks.browser(browser);
  next.callbacks.engine(pair);
  next.callbacks.browser({...browser, elapsedMs: 1});
  next.callbacks.complete();
  assert.equal(next.seal().engine.length, 2);
  assert.equal(next.seal(), null);
});

test('private launcher consumes a rejected attempt and cannot arm another run', async () => {
  const {preparePrivateHealthyPlayer} = await import('./privateHealthyPlayer.mjs');
  const approved = trial();
  for (const [input, current] of [[{...approved, sourceId:'f'.repeat(32)}, true],
    [{...approved, runId:'other'}, true], [{...approved, phase:'degraded'}, true], [approved, false]]) {
    const host = preparePrivateHealthyPlayer({...approved, gameId:'fixture'});
    assert.equal(host.waiting.healthyRecorder, undefined);
    assert.throws(() => host.accept(input, 'session', () => current), /current approved trial/);
    assert.throws(() => host.accept(approved, 'session', () => true), /already consumed/);
  }
});

test('private writer rejects other frames, wrong trial identity and a revoked runner lease', async () => {
  const {bindPrivateHealthyWriter} = await import('./healthyBrowserCapture.mjs');
  const url = 'http://127.0.0.1/private-player';
  let location = url, receive;
  const frame = {url:() => location};
  const page = {mainFrame:() => frame, isClosed:() => false,
    exposeBinding:async (_name, callback) => { receive = callback; }};
  const approved = trial();
  let exports = 0;
  const options = {trial:approved, isCurrent:() => false, exportSnapshot:() => { exports++; }};
  await assert.rejects(bindPrivateHealthyWriter(page, 'https://example.com/player', options), /loopback/);
  await bindPrivateHealthyWriter(page, url, options);
  assert.throws(() => receive({page, frame:{}}, {}), /unexpected player frame/);
  location += '?other';
  assert.throws(() => receive({page, frame}, {}), /unexpected player frame/);
  location = url;
  await assert.rejects(receive({page, frame}, {trial:{...approved, runId:'other'}}), /unexpected player trial/);
  await assert.rejects(receive({page, frame}, {trial:approved}), /no longer current/);
  assert.equal(exports, 0);
});
