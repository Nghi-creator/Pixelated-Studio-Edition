import protocol from "../../../../../../research/config/protocol.json" with { type: "json" };
import type { StreamTelemetryCsvSample } from "../../player/telemetry/streamTelemetryExport";
import type { EngineResearchTelemetrySample } from "../../player/telemetry/engineResearchTelemetry";

type Observation = { elapsedMs: number };
type Value = number | null | undefined;
type Metric = [label: string, value: string];

export function formatRecordedMetric(value: Value, suffix = "") {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? `${Number(value.toFixed(2))}${suffix}`
    : "Unavailable";
}

// Counter values are cumulative. Only use two adjacent genuine observations
// from the same stream; never invent a value for a missing/reset counter.
export function recordedCounterRate<T extends Observation>(
  samples: readonly T[],
  read: (sample: T) => Value,
  valid: (sample: T) => boolean,
  multiplier = 1,
): number | null {
  const previous = samples.at(-2);
  const current = samples.at(-1);
  if (!previous || !current || !valid(previous) || !valid(current)) return null;
  const deltaMs = current.elapsedMs - previous.elapsedMs;
  const before = read(previous);
  const after = read(current);
  if (
    !Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > protocol.maximumSampleGapMs ||
    typeof before !== "number" || typeof after !== "number" ||
    !Number.isFinite(before) || !Number.isFinite(after) || before < 0 || after < before
  ) return null;
  return (after - before) * 1000 * multiplier / deltaMs;
}

export function validBrowserSample(sample: StreamTelemetryCsvSample) {
  return sample.status === "playing" &&
    (sample.iceConnectionState === "connected" || sample.iceConnectionState === "completed") &&
    sample.connectionState === "connected";
}

export function recordedMetricGroups(
  browser: readonly StreamTelemetryCsvSample[],
  compute: readonly EngineResearchTelemetrySample[],
) {
  const host = compute.filter((sample) => sample.source === "engine_runtime");
  const encoder = compute.filter((sample) => sample.source === "encoder_pipeline");
  const lastBrowser = browser.at(-1);
  const lastHost = host.at(-1);
  const lastEncoder = encoder.at(-1);
  const b = lastBrowser && validBrowserSample(lastBrowser) ? lastBrowser : null;
  const h = lastHost?.available ? lastHost : null;
  const e = lastEncoder?.available ? lastEncoder : null;
  const f = formatRecordedMetric;
  const browserRate = (read: (sample: StreamTelemetryCsvSample) => Value, multiplier = 1) =>
    recordedCounterRate(browser, read, validBrowserSample, multiplier);
  const encoderRate = (read: (sample: EngineResearchTelemetrySample) => Value) =>
    recordedCounterRate(encoder, read, (sample) => sample.available);
  const scoring: { label: string; metrics: Metric[] }[] = [
    { label: "Host", metrics: [
      ["Game CPU", f(h?.emulatorCpuPercent, "%")],
      ["Game memory", f(h?.emulatorRssMb, " MiB")],
      ["Camera/GStreamer CPU", f(h?.cameraCpuPercent, "%")],
      ["Node CPU", f(h?.nodeCpuPercent, "%")],
    ] },
    { label: "Encoder", metrics: [
      ["Encoder queue", f(e?.queueLevelBuffers, " buffers")],
      ["Encoder drops", f(encoderRate((s) => s.framesDroppedTotal), " frames/s")],
    ] },
    { label: "Network", metrics: [
      ["RTT", f(b?.roundTripTimeMs, " ms")],
      ["Jitter", f(b?.jitterMs, " ms")],
      ["Packet loss", f(browserRate((s) => s.packetsLostTotal), " packets/s")],
    ] },
    { label: "Client", metrics: [
      ["Mean decode time", f(b?.decodeTimeMeanMs, " ms")],
      ["Mean jitter buffer delay", f(b?.jitterBufferDelayMeanMs, " ms")],
      ["Client dropped frames", f(browserRate((s) => s.framesDropped), " frames/s")],
      ["Received bitrate", f(b?.bitrateKbps, " kbps")],
    ] },
  ];
  const diagnostics: Metric[] = [
    ["Received FPS", f(b?.fps, " fps")],
    ["Available incoming bitrate", f(b?.availableIncomingBitrateKbps, " kbps")],
    ["Decoded frames", f(browserRate((s) => s.framesDecoded), " frames/s")],
    ["Freeze count", f(browserRate((s) => s.freezeCount, 60), " freezes/min")],
    ["Freeze duration", f(browserRate((s) => s.freezeDurationTotalMs), " ms/s")],
    ["Encoder input", f(encoderRate((s) => s.framesInTotal), " frames/s")],
    ["Encoder output", f(encoderRate((s) => s.framesOutTotal), " frames/s")],
    ["Camera memory", f(h?.cameraRssMb, " MiB")],
    ["Node memory", f(h?.nodeRssMb, " MiB")],
  ];
  return { scoring, diagnostics, ice: lastBrowser?.iceConnectionState ?? "Unavailable" };
}

// Validate the original samples, never the rounded values in the preview.
// Window aggregation and counter arithmetic stay with the analyzer.
export function missingScoringInput(
  browser: readonly StreamTelemetryCsvSample[],
  compute: readonly Pick<EngineResearchTelemetrySample,
    "source" | "emulatorCpuPercent" | "emulatorRssMb" | "cameraCpuPercent" | "nodeCpuPercent" | "queueLevelBuffers" | "framesDroppedTotal">[],
): string | null {
  function check(rows: readonly object[], source: string) {
    const keys = protocol.scoringInputs.filter(input => input.source === source)
      .map(input => input.sampleField);
    for (const row of rows) {
      for (const key of keys) {
        const value = Object.getOwnPropertyDescriptor(row, key)?.value;
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
          return `Missing or invalid scoring input: ${key}`;
        }
      }
    }
    return null;
  }
  return check(browser, "browser_webrtc") ??
    check(compute.filter(row => row.source === "engine_runtime"), "engine_runtime") ??
    check(compute.filter(row => row.source === "encoder_pipeline"), "encoder_pipeline");
}
