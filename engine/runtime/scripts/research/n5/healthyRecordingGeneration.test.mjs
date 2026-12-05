import assert from 'node:assert/strict';
import test from 'node:test';
import {HealthyRecordingGeneration} from './healthyRecordingGeneration.mjs';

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
