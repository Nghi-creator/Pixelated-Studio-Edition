import assert from "node:assert/strict";
import test from "node:test";
import { isRecoveredSnapshotContinuous, readResearchTelemetryWithRetry, ResearchTelemetryHttpError } from "../../../src/features/player/telemetry/researchTelemetryPoll.ts";
test("transient read failure retries only once within the original poll interval", async () => {
  let calls = 0;
  const response = { sampleSequence: 3911 };
  const result = await readResearchTelemetryWithRetry({ allowRetry: true, stillActive: () => true, now: () => 0,
    read: async timeout => { calls++; if (calls === 1) { assert.equal(timeout, 3000); throw new TypeError("network failure"); } assert.equal(timeout, 250); return response; } });
  assert.deepEqual(result, { value: response, retried: true });
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(readResearchTelemetryWithRetry({ allowRetry: true, stillActive: () => true, now: () => 0,
    read: async () => { calls++; throw new ResearchTelemetryHttpError(503); } }), /503/);
  assert.equal(calls, 2);
});
test("authentication errors, invalid responses, elapsed polls and custody paths are not retried", async () => {
  for (const [error, allowRetry, active, expired] of [
    [new ResearchTelemetryHttpError(401), true, true, false], [new ResearchTelemetryHttpError(403), true, true, false],
    [new ResearchTelemetryHttpError(429), true, true, false], [new Error("invalid data"), true, true, false],
    [new TypeError("network"), false, true, false], [new TypeError("network"), true, false, false],
    [new TypeError("network"), true, true, true],
  ] as const) {
    let calls = 0; let ticks = 0;
    await assert.rejects(readResearchTelemetryWithRetry({ allowRetry, stillActive: () => active,
      now: () => expired && ticks++ ? 1_001 : 0, read: async () => { calls++; throw error; } }));
    assert.equal(calls, 1);
  }
});
test("retry cannot hide a genuinely missing native sample sequence", () => {
  const previousCapturedAt = "2026-12-23T16:40:41.000Z";
  const capturedAt = "2026-12-23T16:40:42.000Z";
  assert.equal(isRecoveredSnapshotContinuous({ previousCapturedAt, previousSequence: 3910, capturedAt, sequence: 3911 }), true);
  for (const sequence of [3910, 3912]) assert.equal(isRecoveredSnapshotContinuous({ previousCapturedAt, previousSequence: 3910, capturedAt, sequence }), false);
  assert.equal(isRecoveredSnapshotContinuous({ previousCapturedAt, previousSequence: undefined, capturedAt: "2026-12-23T16:40:43.000Z", sequence: undefined }), false);
});
