/** Explicit campaign-owner seam. The caller owns the private directory and the
 * accepted generation/deadline check. A return value is a provisional relay
 * reply only; the runner retains and consumes its own custody records. */
import {createHash} from 'node:crypto';
import {linkSync} from 'node:fs';
import {mkdir, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';

import {receiverChallenge} from '../../../src/signaling/receiverObservations.ts';

export async function retainHealthyBrowserCapture({
  directory, challenge, phase, isCurrent, recordFresh,
}) {
  const accepted = receiverChallenge(challenge);
  if (phase !== 'healthy' || !accepted) throw Error('healthy source-local challenge required');
  const binding = Object.freeze(accepted);
  const assertCurrent = () => {
    if (isCurrent(binding) !== true) throw Error('healthy challenge no longer current');
  };
  assertCurrent();
  // Exclusive reservation also consumes failed attempts. Never overwrite evidence.
  const slot = path.join(directory, binding.bindingId);
  await mkdir(slot, {mode: 0o700});
  assertCurrent();
  const capture = await recordFresh(binding);
  assertCurrent();
  if (!isDeepStrictEqual(capture?.binding, binding) ||
      !(capture.archive instanceof Uint8Array) || capture.archive.byteLength === 0 ||
      capture.archive.byteLength > 64 * 1024 * 1024 ||
      capture.context?.versions?.pixelatedTemporalContract !== 'source_local_stable_phase_v1') {
    throw Error('complete bound browser export required');
  }
  const bounds = capture.elapsedMs;
  if (!Array.isArray(bounds) || bounds.length < 2 ||
      !Array.from(bounds).every((v, i) => Number.isSafeInteger(v) && v >= 0 && (!i || v > bounds[i - 1]))) {
    throw Error('ordered browser bounds required');
  }
  const elapsedStartMs = bounds[0], elapsedEndMs = bounds.at(-1);
  const bytes = Buffer.from(capture.archive);
  const contextJson = JSON.stringify(capture.context) + '\n';
  const options = {flag: 'wx', mode: 0o600, flush: true};
  const pending = path.join(slot, '.pending-bundle');
  try {
    await writeFile(pending, bytes, options);
    await writeFile(path.join(slot, 'context.json'), contextJson, options);
    assertCurrent();
    const reply = {peerId: binding.peerId, bindingId: binding.bindingId,
      bundleSha256: createHash('sha256').update(bytes).digest('hex'), elapsedStartMs, elapsedEndMs};
    await writeFile(path.join(slot, 'browser-capture.json'),
      JSON.stringify({phase, challenge: binding, provisionalReply: reply}) + '\n', options);
    // No asynchronous gap between the last lease check and exclusive publication.
    assertCurrent();
    linkSync(pending, path.join(slot, 'bundle.tar'));
    return reply;
  } finally {
    await rm(pending, {force: true});
  }
}

// The operator supplies a trusted directory, independently issued trial and
// native export/context implementation. The renderer cannot select a path.
export function privateHealthyWriter({directory, trial, isCurrent, exportSnapshot}) {
  const accepted = receiverChallenge(trial.challenge);
  if (trial.phase !== 'healthy' || !accepted) throw Error('issued healthy trial required');
  const approved = {phase:'healthy', runId:trial.runId, sourceId:trial.sourceId, challenge:accepted};
  return async snapshot => {
    if (!isDeepStrictEqual(snapshot?.trial, approved)) throw Error('unexpected player trial');
    return retainHealthyBrowserCapture({directory, phase:'healthy', challenge:accepted, isCurrent,
      recordFresh: () => exportSnapshot(snapshot)});
  };
}

// Install only on a dedicated operator page. exposeBinding identifies the
// calling frame; the renderer supplies neither an output path nor a trial ID.
export async function bindPrivateHealthyWriter(page, pageUrl, options) {
  const url = new URL(pageUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('private loopback player URL required');
  }
  const frame = page.mainFrame();
  const isCurrent = binding => !page.isClosed() && frame.url() === pageUrl && options.isCurrent(binding);
  const retain = privateHealthyWriter({...options, isCurrent});
  await page.exposeBinding('privateRetain', ({page:sender, frame:caller}, snapshot) => {
    if (sender !== page || caller !== frame || caller.url() !== pageUrl) throw Error('unexpected player frame');
    return retain(snapshot);
  });
}
