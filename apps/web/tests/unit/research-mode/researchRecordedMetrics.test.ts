import assert from "node:assert/strict";
import test from "node:test";
import { formatRecordedMetric, recordedCounterRate, recordedMetricGroups, validBrowserSample } from "../../../src/features/research-mode/components/researchRecordedMetrics.ts";
import type { StreamTelemetryCsvSample } from "../../../src/features/player/telemetry/streamTelemetryExport.ts";

test("counter previews use real elapsed intervals and reject missing or reset observations", () => {
  const first = { elapsedMs: 100, total: 2, valid: true };
  const second = { elapsedMs: 1100, total: 5, valid: true };
  const pair = [first, second];
  const rate = (samples: typeof pair) => recordedCounterRate(samples, (s) => s.total, (s) => s.valid);
  assert.equal(rate(pair), 3);
  assert.equal(rate([first, { ...second, elapsedMs: 1701 }]), null);
  assert.equal(rate([first, { ...second, total: 1 }]), null);
  assert.equal(rate([first, { ...second, valid: false }]), null);
  assert.equal(rate([first, { ...second, elapsedMs: 100 }]), null);
  assert.equal(rate([first]), null);
  assert.equal(formatRecordedMetric(null), "Unavailable");
  assert.equal(formatRecordedMetric(NaN), "Unavailable");
  assert.equal(formatRecordedMetric(0, " ms"), "0 ms");
});

test("research preview has exactly thirteen scoring metrics and nine diagnostics", () => {
  const result = recordedMetricGroups([], []);
  assert.deepEqual(result.scoring.map((group) => [group.label, group.metrics.length]),
    [["Host", 4], ["Encoder", 2], ["Network", 3], ["Client", 4]]);
  assert.equal(result.diagnostics.length, 9);
  assert.ok(result.scoring[0]?.metrics.some(([name]) => name === "Game memory"));
  assert.ok(!result.diagnostics.some(([name]) => name === "Game memory"));
  assert.ok(result.scoring.flatMap((group) => group.metrics).every(([, value]) => value === "Unavailable"));
});

test("browser samples must be from a connected playing session", () => {
  const playing = { status: "playing", iceConnectionState: "connected", connectionState: "connected" } as StreamTelemetryCsvSample;
  assert.equal(validBrowserSample(playing), true);
  assert.equal(validBrowserSample({ ...playing, status: "idle" }), false);
  assert.equal(validBrowserSample({ ...playing, connectionState: "failed" }), false);
});

test("synthetic native capture rejects a missing input for each scoring metric", async () => {
  const { missingScoringInput } = await import("../../../src/features/research-mode/components/researchRecordedMetrics.ts");
  const browser = {roundTripTimeMs:1,jitterMs:1,packetsLostTotal:0,decodeTimeMeanMs:1,
    jitterBufferDelayMeanMs:1,framesDropped:0,bitrateKbps:1};
  const host = {emulatorCpuPercent:1,emulatorRssMb:148.5,cameraCpuPercent:1,nodeCpuPercent:1};
  const encoder = {queueLevelBuffers:0,framesDroppedTotal:0};
  const check = () => missingScoringInput([browser as StreamTelemetryCsvSample],[
    {source:"engine_runtime",queueLevelBuffers:null,framesDroppedTotal:null,...host},
    {source:"encoder_pipeline",emulatorCpuPercent:null,emulatorRssMb:null,cameraCpuPercent:null,nodeCpuPercent:null,...encoder},
  ]);
  assert.equal(check(),null);
  for (const sample of [browser,host,encoder]) {
    for (const [key,value] of Object.entries(sample)) {
      Object.assign(sample,{[key]:null});
      assert.match(check()!,new RegExp(key));
      Object.assign(sample,{[key]:value});
    }
  }
});
