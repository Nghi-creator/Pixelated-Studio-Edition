// A private capture observes the receiver, which may be a spectator even when
// the independent launcher owns the session. Preserve the role actually used.
export function bindPrivateCapturePlayerMode(metadata, samples) {
  const mode = samples[0]?.playerMode;
  if (!['host', 'guest'].includes(mode) || samples.some(sample => sample.playerMode !== mode)) {
    throw Error('private browser role is missing or changed during capture');
  }
  return {...metadata, playerMode:mode};
}
