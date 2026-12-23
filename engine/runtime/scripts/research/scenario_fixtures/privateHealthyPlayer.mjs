import {collectPrivateOriginals} from "./privateHealthyAcquisition.mjs";
// Construct inside the private operator host. Re-render the same player after
// acceptance so negotiation and capture use the same peer.
import {createDefaultResearchRunConfig} from '../../../../../apps/web/src/features/research-mode/run/researchRunConfig.ts';
import {bindHealthyPlayerRecorder, HealthyRecordingGeneration} from './healthyRecordingGeneration.mjs';

export function preparePrivateHealthyPlayer({runId, sourceId, gameId}) {
  if (typeof runId !== 'string' || !runId.trim() ||
      typeof sourceId !== 'string' || !/^[a-f0-9]{32}$/.test(sourceId) ||
      typeof gameId !== 'string' || !gameId.trim()) {
    throw Error('private healthy trial identity required');
  }
  const researchConfig = Object.freeze({
    ...createDefaultResearchRunConfig(gameId),
    streamProfileId: 'performance', runId, comparisonCaseId: runId, warmupDurationMs: 0, recordingDurationMs: 8000,
  });
  const waiting = Object.freeze({
    gameId, experience: 'research', researchConfig, waitForHealthyRecorder: true,
  });
  let attempted = false;

  function accept(trial, sessionId, isCurrent) {
    if (attempted) throw Error('private trial already consumed');
    attempted = true;
    if (trial.runId !== runId || trial.sourceId !== sourceId || trial.phase !== 'healthy' ||
        isCurrent(trial.challenge) !== true) throw Error('current approved trial required');
    const lease = bindHealthyPlayerRecorder(new HealthyRecordingGeneration(), trial, {
      sessionId, gameId, isCurrent,
    });
    let settle;
    const finished = new Promise(resolve => { settle = resolve; });
    function invalidate() {
      lease.callbacks.invalidate();
      settle(false);
    }
    const healthyRecorder = Object.freeze({
      ...lease.callbacks, invalidate,
      complete() {
        lease.callbacks.complete();
        settle(true);
      },
    });
    // The host also invalidates on its own deadline. The seal checks the lease
    // again, even after the player signalled completion.
    return {props: Object.freeze({...waiting, healthyRecorder}), finished, seal: lease.seal, invalidate};
  }
  return {waiting, accept};
}

// Only the isolated operator host supplies render and the local writer bridge.
// isIssued checks the runner's independent binding and remaining deadline.
export function mountPrivateHealthyHost({runId, sourceId, gameId, render, isIssued, retain}) {
  const player = preparePrivateHealthyPlayer({runId, sourceId, gameId});
  async function privateHealthyHandler(challenge, sessionId, socketCurrent, signal) {
    const localDeadline = performance.now() + 15000;
    const current = () => !signal.aborted && performance.now() < localDeadline && socketCurrent();
    if (!current() || await isIssued(challenge) !== true || !current()) return null;
    const trial = {runId, sourceId, phase:'healthy', challenge};
    const lease = collectPrivateOriginals(player.accept(trial, sessionId, current), sessionId, current);
    signal.addEventListener('abort', lease.invalidate, {once:true});
    const timeout = setTimeout(lease.invalidate, 15000);
    try {
      render({...lease.props, privateHealthyHandler});
      if (!await lease.finished || !current()) return null;
      const snapshot = lease.seal();
      if (!snapshot) return null;
      const receipt = await retain(snapshot);
      return current() ? receipt : null;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', lease.invalidate);
      lease.invalidate();
    }
  }
  render({...player.waiting, privateHealthyHandler});
}
