import type { StreamTelemetryCsvSample } from "../../player/telemetry/streamTelemetryExport";
import { StreamTelemetryHistoryChart } from "../../player/components/telemetry/StreamTelemetryHistoryChart";
import { recordedCounterRate, validBrowserSample } from "./researchRecordedMetrics";

export function ResearchRecordedGraphs({ samples }: { samples: readonly StreamTelemetryCsvSample[] }) {
  if (samples.length === 0) return <p className="text-sm text-gray-400">No recorded browser history.</p>;
  const latest = samples.slice(-60);
  const values = (read: (sample: StreamTelemetryCsvSample) => number | null) =>
    latest.map((sample) => validBrowserSample(sample) ? read(sample) : null);
  const loss = latest.map((_, index) =>
    recordedCounterRate(latest.slice(Math.max(0, index - 1), index + 1),
      (sample) => sample.packetsLostTotal, validBrowserSample));
  return (
    <div>
      <h3 className="text-sm font-bold text-white">Recorded stream history</h3>
      <p className="mb-3 mt-1 text-xs text-gray-400">Last {latest.length} browser readings, in capture order. Each line has its own scale.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <StreamTelemetryHistoryChart label="Performance" primaryLabel="FPS" primaryValues={values((s) => s.fps)} secondaryLabel="kbps" secondaryValues={values((s) => s.bitrateKbps)} />
        <StreamTelemetryHistoryChart label="Network" primaryLabel="Jitter (ms)" primaryValues={values((s) => s.jitterMs)} secondaryLabel="Loss/s" secondaryValues={loss} />
      </div>
    </div>
  );
}
