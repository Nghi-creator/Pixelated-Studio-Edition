import { ResearchRunResults } from "../../../src/features/research-mode/components/ResearchRunResults";
import { createDefaultResearchRunConfig } from "../../../src/features/research-mode/run/researchRunConfig";
import { createEmptyResearchBaselineForm } from "../../../src/features/player/research/researchBaseline";
import { createTelemetryCsvSample } from "../../../src/features/player/telemetry/streamTelemetryExport";
import { INITIAL_WEBRTC_TELEMETRY } from "../../../src/lib/webrtc/telemetry/webrtcTelemetry";

export function ResearchResultHarness() {
  const samples = [0, 1000].map((elapsed, index) => createTelemetryCsvSample({
    gameId: "fixture-game",
    playerMode: "host",
    recordingStartedAt: 1_000_000,
    capturedAtMs: 1_000_000 + elapsed,
    sessionId: "fixture-session",
    status: "playing",
    telemetry: { ...INITIAL_WEBRTC_TELEMETRY, connectionState: "connected", iceConnectionState: "connected", fps: 60, bitrateKbps: 1000, packetsLost: index },
  }));
  return (
    <section aria-label="Research result harness">
      <ResearchRunResults
        baselineForm={createEmptyResearchBaselineForm()}
        canExport
        config={createDefaultResearchRunConfig("fixture-game")}
        browserSamples={samples}
        engineSamples={[]}
        csvStatusText="CSV ready - 2 rows"
        layoutClassName="max-w-5xl"
        metadataPreviewJson="{}"
        onBaselineFormChange={() => {}}
        onExport={() => {}}
        onExportCsv={() => {}}
        onRetake={() => {}}
        onReturnToLibrary={() => {}}
        state={{ stage: "invalid", invalidReason: "Fixture missing compute telemetry", endedAtMs: 1000, recordingStartedAtMs: 0, sampleCount: 2, stageStartedAtMs: 1000, completionKind: null }}
      />
    </section>
  );
}
