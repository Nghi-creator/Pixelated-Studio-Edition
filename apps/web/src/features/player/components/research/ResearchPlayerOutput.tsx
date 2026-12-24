import { useEffect, useRef, useState } from "react";
import { clearAutomaticResearchExport, getAutomaticResearchExport, saveAutomaticResearchExport, shouldExportCompletedResearchRun } from "../../../research-mode/run/automaticResearchExport";
import { ResearchRunHud } from "../../../research-mode/components/ResearchRunHud";
import { ResearchRecordedGraphs } from "../../../research-mode/components/ResearchRecordedGraphs";
import { ResearchRunResults } from "../../../research-mode/components/ResearchRunResults";
import type { PlayerResearchSession } from "../../hooks/research/usePlayerResearchSession";

export function ResearchPlayerOutput({
  layoutClassName,
  onRetake,
  onReturnToLibrary,
  session,
}: {
  layoutClassName: string;
  onRetake: () => void;
  onReturnToLibrary: () => void;
  session: PlayerResearchSession;
}) {
  const {
    baselineForm,
    config,
    controller,
    engineTelemetry,
    exports,
    recording,
    setBaselineForm,
  } = session;
  const showResults =
    controller.state.stage === "completed" ||
    controller.state.stage === "invalid" ||
    controller.state.stage === "cancelled";

  const { canExportBundle, buildBundleArtifact } = exports;
  const directory = getAutomaticResearchExport(config.runId);
  const [saveMessage, setSaveMessage] = useState("");
  const attemptedRun = useRef<string | null>(null);
  useEffect(() => {
    if (!directory || attemptedRun.current === config.runId) return;
    if (controller.state.stage === "cancelled" || controller.state.stage === "invalid") {
      clearAutomaticResearchExport(config.runId);
      return;
    }
    if (!shouldExportCompletedResearchRun(controller.state.stage, controller.state.completionKind, canExportBundle)) return;
    attemptedRun.current = config.runId;
    // Start only after the completed render contains the final recording event and samples.
    void Promise.resolve().then(() => saveAutomaticResearchExport(directory, buildBundleArtifact()))
      .then(({ filename, size }) => setSaveMessage(`Saved ${filename} (${size} bytes).`))
      .catch(() => setSaveMessage("Automatic save failed. The completed capture is still available: use Download TAR."))
      .finally(() => clearAutomaticResearchExport(config.runId));
  }, [config.runId, controller.state.stage, controller.state.completionKind, directory, canExportBundle, buildBundleArtifact]);

  return (
    <>
      {saveMessage && <p role="status" className="rounded-lg border border-synth-border p-3 text-sm text-white">{saveMessage}</p>}
      <div className={`w-full ${layoutClassName}`}>
        <ResearchRunHud
          config={config}
          computeSampleCount={engineTelemetry.validComputeSampleCount}
          onCancel={controller.cancel}
          onStop={controller.stopEarly}
          remainingMs={controller.remainingMs}
          sampleCount={recording.recordedCsvSamples.length}
          state={controller.state}
        />
      </div>

      {!showResults && recording.recordedCsvSamples.length > 0 && (
        <section className={`mt-3 w-full ${layoutClassName}`} data-ignore-game-input>
          <ResearchRecordedGraphs samples={recording.recordedCsvSamples} />
        </section>
      )}

      {showResults && (
        <ResearchRunResults
          canExport={exports.canExportBundle}
          baselineForm={baselineForm}
          config={config}
          computeSampleCount={engineTelemetry.validComputeSampleCount}
          browserSamples={recording.recordedCsvSamples}
          engineSamples={engineTelemetry.recordedEngineSamples}
          csvStatusText={recording.csvStatusText}
          csvStatusTitle={recording.csvStatusTitle}
          layoutClassName={layoutClassName}
          metadataPreviewJson={exports.bundleMetadataJson}
          onBaselineFormChange={setBaselineForm}
          onExport={() => void exports.exportBundle()}
          onExportCsv={() => void exports.exportCsvFiles()}
          onRetake={onRetake}
          onReturnToLibrary={onReturnToLibrary}
          state={controller.state}
        />
      )}
    </>
  );
}
