import protocol from "../../../../../../research/config/protocol.json" with { type: "json" };
// Formal 75s research protocol: fixed sixty-second measured interval.
export const PASSIVE_CAPTURE_DURATION_MS = protocol.recordingMs;
export const PASSIVE_WINDOW_DURATION_MS = protocol.windowMs;
const MIN_ROWS = protocol.minimumWindowSamples;
const MAX_ROWS = protocol.maximumWindowSamples;
const MIN_RUN_ROWS = protocol.minimumRunSamples;
const MAX_GAP_MS = protocol.maximumSampleGapMs;

/** Validate real timestamps; reject missing rows and clustered samples. */
export function passiveCaptureCoverageError(times: readonly number[], startMs: number) {
  const relative = times.map(time => time - startMs);
  if (relative.some(t => !Number.isFinite(t) || t < 0 || t >= PASSIVE_CAPTURE_DURATION_MS)) {
    return "sample outside the measured interval";
  }
  if (relative.length < MIN_RUN_ROWS) return `only ${relative.length} of ${MIN_RUN_ROWS} required samples`;
  const counts = Array<number>(PASSIVE_CAPTURE_DURATION_MS / PASSIVE_WINDOW_DURATION_MS).fill(0);
  for (const time of relative) {
    const index = Math.floor(time / PASSIVE_WINDOW_DURATION_MS);
    counts[index] = (counts[index] ?? 0) + 1;
  }
  if (counts.some(count => count < MIN_ROWS || count > MAX_ROWS)) {
    return `invalid ten-second window counts: ${counts.join(", ")}`;
  }
  if (relative[0]! > MAX_GAP_MS || PASSIVE_CAPTURE_DURATION_MS - relative.at(-1)! > MAX_GAP_MS ||
      relative.some((time, i) => i > 0 && (time <= relative[i - 1]! || time - relative[i - 1]! > MAX_GAP_MS))) {
    return "missing or unordered sample timestamps";
  }
  return null;
}
