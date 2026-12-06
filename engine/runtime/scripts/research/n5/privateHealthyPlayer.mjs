// Construct inside the private operator host. Re-render the same player after
// acceptance so negotiation and capture use the same peer.
import {createDefaultResearchRunConfig} from '../../../../../apps/web/src/features/research-mode/researchRunConfig.ts';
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
