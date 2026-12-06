// Proposed private input format. Each accepted launch owns a separate instance.
// The poll source is decoded JSON before normalization (not HTTP wire bytes).
export const PRIVATE_PHASE = 'pixelated-private-healthy-acquisition-v1';

export function collectPrivateOriginals(lease, sessionId, isCurrent) {
  const polls = [], events = [];
  let pending = 0, started = false, ended = false, invalid = false;
  const origins = {};
  function origin(source, value) {
    if (!Number.isSafeInteger(value) || (origins[source] !== undefined && origins[source] !== value)) {
      invalidate();
    } else origins[source] = value;
  }
  function invalidate() {
    invalid = true;
    lease.invalidate();
  }
  function event(value, runStartedAt) {
    if (invalid || !isCurrent() || value.sessionId !== sessionId || value.runId !== lease.props.healthyRecorder.runId) {
      invalidate();
      return;
    }
    if (ended) return;
    if (value.name === 'research_recording_started') {
      if (started) return invalidate();
      started = true;
    }
    if (!started) return;
    origin('eventRunStartedAtMs', runStartedAt);
    events.push(structuredClone(value));
    if (value.name === 'research_recording_completed') ended = true;
  }
  function beginPoll(recordingStartedAt) {
    if (!started || ended || !isCurrent() || pending) invalidate();
    origin('engineRecordingStartedAtMs', recordingStartedAt);
    pending++;
    let delivered = false;
    return original => {
      if (delivered || invalid || !isCurrent() || ended || original?.sessionId !== sessionId) return invalidate();
      delivered = true;
      pending--;
      polls.push(structuredClone(original));
    };
  }
  const healthyRecorder = Object.freeze({...lease.props.healthyRecorder, event, beginPoll, invalidate,
    browser(row, recordingStartedAt) {
      origin('browserRecordingStartedAtMs', recordingStartedAt);
      lease.props.healthyRecorder.browser(row);
    }});
  return {...lease, invalidate, props:{...lease.props, healthyRecorder}, seal() {
    const frozen = lease.seal();
    if (!frozen || invalid || !isCurrent() || pending || !ended || !polls.length) return null;
    return {...frozen, acquisition:{version:PRIVATE_PHASE, trial:frozen.trial, sessionId, origins,
      browser:frozen.browser, engine:frozen.engine, originalPolls:polls, events}};
  }};
}
