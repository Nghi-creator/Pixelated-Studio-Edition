// Retrying a read does not create a new measured sample. A recovered snapshot
// retains its native timestamp and identity; the caller checks continuity.
const RETRY_BUDGET_MS = 250;
const POLL_INTERVAL_MS = 1_000;

export class ResearchTelemetryHttpError extends Error {
  readonly status: number;
  constructor(status: number) { super(`Engine telemetry HTTP ${status}`); this.status = status; }
}

function isTransientReadFailure(error: unknown) {
  return error instanceof TypeError || (error instanceof ResearchTelemetryHttpError &&
    [408, 500, 502, 503, 504].includes(error.status));
}

export async function readResearchTelemetryWithRetry<T>({
  read, allowRetry, stillActive, now = () => performance.now(),
}: {
  read: (timeoutMs: number) => Promise<T>;
  allowRetry: boolean;
  stillActive: () => boolean;
  now?: () => number;
}) {
  const start = now();
  try { return { value: await read(3_000), retried: false }; }
  catch (error) {
    const remaining = POLL_INTERVAL_MS - (now() - start);
    if (!allowRetry || !stillActive() || !isTransientReadFailure(error) || remaining <= 0) throw error;
    const value = await read(Math.min(RETRY_BUDGET_MS, remaining));
    return { value, retried: true };
  }
}

export function isRecoveredSnapshotContinuous({ previousCapturedAt, previousSequence, capturedAt, sequence }: {
  previousCapturedAt: string | null;
  previousSequence: number | undefined;
  capturedAt: string;
  sequence: number | undefined;
}) {
  if (!previousCapturedAt) return true;
  const delta = Date.parse(capturedAt) - Date.parse(previousCapturedAt);
  if (!(delta > 0 && delta <= 1_500)) return false;
  return previousSequence === undefined || sequence === undefined || sequence === previousSequence + 1;
}

// End collection without abandoning an outstanding native snapshot read.
// Final read is only a cache retrieval: caller filters by native capture time.
export async function drainResearchTelemetryRead({
  stopScheduling, pending, stillActive, readFinal,
}: {
  stopScheduling: () => void;
  pending: Promise<void> | null;
  stillActive: () => boolean;
  readFinal: () => Promise<void>;
}) {
  stopScheduling();
  await pending;
  if (stillActive()) await readFinal();
}

export function isInResearchRecording(capturedAtMs: number, startMs: number, endMs: number) {
  return Number.isFinite(capturedAtMs) && startMs <= capturedAtMs && capturedAtMs < endMs;
}
