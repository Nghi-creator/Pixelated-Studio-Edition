import {hasExactlyPairedEngineTelemetrySamples} from "../../../../../apps/web/src/features/player/telemetry/engineResearchTelemetry.ts";
import {receiverChallenge} from '../../../src/signaling/receiverObservations.ts';

// Caller supplies an already accepted trial. Callbacks capture the returned token
// when scheduled. The owner invalidates it on timeout, disconnect or replacement.
export class HealthyRecordingGeneration {
  #current = null;

  begin({runId, sourceId, phase, challenge}) {
    this.invalidate();
    const accepted = receiverChallenge(challenge);
    if (phase !== 'healthy' || typeof runId !== 'string' || !runId.trim() ||
        typeof sourceId !== 'string' || !/^[a-f0-9]{32}$/.test(sourceId) || !accepted) {
      throw Error('accepted healthy trial required');
    }
    const token = Symbol();
    const trial = Object.freeze({runId, sourceId, phase, challenge: Object.freeze(accepted)});
    this.#current = {token, trial, browser: [], engine: []};
    return token;
  }

  invalidate(token) {
    if (token !== undefined && this.#current?.token !== token) return;
    this.#current = null;
  }

  append(token, source, row) {
    const current = this.#current;
    if (!current || token !== current.token) return false;
    // Player CSV rows are flat scalar records. Engine rows from one poll can
    // share an elapsed time. Ordering is checked only within each source.
    const browser = source === 'browser';
    if ((!browser && source !== 'engine') || !row || Object.getPrototypeOf(row) !== Object.prototype ||
        !Object.values(row).every(v => v === null || ['string', 'boolean'].includes(typeof v) ||
          Number.isFinite(v)) || !Number.isSafeInteger(row.elapsedMs) || row.elapsedMs < 0 ||
        (!browser && row.runId !== current.trial.runId)) {
      this.invalidate();
      return false;
    }
    const rows = current[source];
    const last = rows.at(-1);
    if (last && (row.elapsedMs < last.elapsedMs || (browser && row.elapsedMs === last.elapsedMs))) {
      this.invalidate();
      return false;
    }
    rows.push(Object.freeze({...row}));
    return true;
  }

  seal(token) {
    const current = this.#current;
    if (!current || token !== current.token) return null;
    this.invalidate();
    if (current.browser.length < 2 || !current.engine.length) return null;
    return Object.freeze({trial: current.trial, browser: Object.freeze(current.browser),
      engine: Object.freeze(current.engine)});
  }
}

// Kept outside the normal player bootstrap. The owner closes over the accepted
// generation and checks the lease on delivery and again before consuming rows.
export function bindHealthyPlayerRecorder(owner, trial, {sessionId, gameId, isCurrent}) {
  if (typeof sessionId !== 'string' || !sessionId.trim() ||
      typeof gameId !== 'string' || !gameId.trim() || typeof isCurrent !== 'function') {
    throw Error('player identity and generation check required');
  }
  const token = owner.begin(trial);
  const binding = Object.freeze({...trial.challenge});
  const {runId} = trial;
  function invalidate() {
    owner.invalidate(token);
  }
  function current() {
    if (isCurrent(binding) === true) return true;
    invalidate();
    return false;
  }
  function matches(row) {
    return row?.sessionId === sessionId && row.gameId === gameId;
  }
  let completed = false;
  const callbacks = Object.freeze({
    runId, sessionId, gameId, invalidate,
    complete() { completed = current(); },
    browser(row) {
      if (completed || !current()) return;
      if (!matches(row)) return invalidate();
      owner.append(token, 'browser', row);
    },
    engine(rows) {
      if (completed || !current()) return;
      if (!Array.isArray(rows) || rows.length !== 2 ||
          !Array.from(rows).every(row => matches(row) && row.runId === runId &&
            row.available === true && ['engine_runtime', 'encoder_pipeline'].includes(row.source)) ||
          !hasExactlyPairedEngineTelemetrySamples(rows)) {
        invalidate();
        return;
      }
      for (const row of rows) owner.append(token, 'engine', row);
    },
  });
  return {callbacks, seal() {
    if (completed && current()) return owner.seal(token);
    invalidate();
    return null;
  }};
}
