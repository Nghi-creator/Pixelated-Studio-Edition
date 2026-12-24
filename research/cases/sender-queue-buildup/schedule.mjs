export function scheduleSenderQueue(arrival, epoch, previousServiceEnd, bytes) {
  // Serialized sender with a periodic service interruption. Unlike the
  // variable-path case, packets share one queue and wait behind predecessors.
  const service = bytes * 8 / 40_000;
  let start = Math.max(arrival, previousServiceEnd);
  const phase = (start - epoch) % 400;
  if (phase < 160) start += 160 - phase;
  else if (phase + service >= 400) start += 560 - phase;
  return { due: start + service, serviceEnd: start + service };
}
