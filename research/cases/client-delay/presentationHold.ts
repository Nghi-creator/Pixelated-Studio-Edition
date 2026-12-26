import protocol from "../../config/protocol.json" with { type: "json" };

// Real decoded-frame presentation delay for separately witnessed engineering cases.
export const CLIENT_PRESENTATION_HOLD_MS = 80;
export const MAX_PRESENTATION_QUEUE = 12;

export type PresentationWitnessRow = { capturedAtMs: number; waitedMs: number };
export type PresentationWitness = { holdMs: number; windowFrames: number[]; shortestWaitMs: number; longestWaitMs: number; failed: boolean };

// Summarize actual draw submissions, not configured delay; no classifier inputs.
export function presentationWitness(rows: readonly PresentationWitnessRow[], startMs: number, holdMs: number, failed: boolean): PresentationWitness {
  const windows = Array<number>(protocol.recordingMs / protocol.windowMs).fill(0);
  let shortest = Infinity, longest = 0;
  for (const row of rows) {
    const elapsed = row.capturedAtMs - startMs;
    if (elapsed < 0 || elapsed >= protocol.recordingMs) continue;
    const index = Math.floor(elapsed / protocol.windowMs);
    windows[index] = (windows[index] ?? 0) + 1;
    shortest = Math.min(shortest, row.waitedMs);
    longest = Math.max(longest, row.waitedMs);
    if (!Number.isFinite(row.waitedMs) || row.waitedMs < holdMs || row.waitedMs > 250) failed = true;
  }
  return { holdMs, windowFrames: windows, shortestWaitMs: Number.isFinite(shortest) ? shortest : 0, longestWaitMs: longest,
    failed: failed || windows.some(count => count < 100) };
}

// Canvas slots are preallocated and reused. All frame copies are genuine decoded
// video frames; playback/transport and WebRTC stats stay on the source video.
export function startPresentationHold(video: HTMLVideoElement, canvas: HTMLCanvasElement, holdMs: number) {
  if (holdMs !== 0 && holdMs !== CLIENT_PRESENTATION_HOLD_MS) throw new Error("Unsupported presentation hold");
  const width = video.videoWidth, height = video.videoHeight;
  if (!width || !height || width * height > 1280 * 720 || !video.requestVideoFrameCallback) throw new Error("Unsupported source video");
  const stream = video.srcObject;
  canvas.width = width; canvas.height = height;
  const target = canvas.getContext("2d", { alpha: false });
  if (!target) throw new Error("Canvas unavailable");
  const pool = Array.from({ length: MAX_PRESENTATION_QUEUE }, () => {
    const pixel = document.createElement("canvas"); pixel.width = width; pixel.height = height;
    const ctx = pixel.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Frame slot unavailable");
    return { pixel, ctx };
  });
  type Pending = { slot: (typeof pool)[number]; queuedAt: number; capturedAtMs: number };
  const queue: Pending[] = [], rows: PresentationWitnessRow[] = [];
  let stopped = false, failed = false, frameId = 0, animationId = 0;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    video.cancelVideoFrameCallback(frameId);
    cancelAnimationFrame(animationId);
    for (const { pixel } of [...pool, ...queue.map(row => row.slot)]) { pixel.width = 0; pixel.height = 0; }
    queue.length = 0;
  };
  const fail = () => { failed = true; stop(); };
  const collect = () => {
    if (stopped) return;
    if (video.srcObject !== stream || video.videoWidth !== width || video.videoHeight !== height || video.paused || rows.length >= 10_000) { fail(); return; }
    const slot = pool.pop();
    if (!slot) { fail(); return; }
    try {
      slot.ctx.drawImage(video, 0, 0);
      queue.push({ slot, queuedAt: performance.now(), capturedAtMs: Date.now() });
      frameId = video.requestVideoFrameCallback(collect);
    } catch { pool.push(slot); fail(); }
  };
  const draw = () => {
    if (stopped) return;
    try {
      // A slot cannot be drawn until its independent hold deadline passes.
      while (queue[0] && performance.now() - queue[0].queuedAt >= holdMs) {
        const frame = queue.shift()!;
        target.drawImage(frame.slot.pixel, 0, 0);
        rows.push({ capturedAtMs: frame.capturedAtMs, waitedMs: performance.now() - frame.queuedAt });
        pool.push(frame.slot);
      }
      animationId = requestAnimationFrame(draw);
    } catch { fail(); }
  };
  frameId = video.requestVideoFrameCallback(collect);
  animationId = requestAnimationFrame(draw);
  return { stop, get ready() { return rows.length > 0 && !failed; },
    witness: (startMs: number) => presentationWitness(rows, startMs, holdMs, failed) };
}
