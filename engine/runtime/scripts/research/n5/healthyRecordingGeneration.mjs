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

  invalidate() {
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
