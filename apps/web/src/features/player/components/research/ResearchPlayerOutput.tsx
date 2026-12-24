import { useEffect, useRef, useState } from "react";
import { advanceAutomaticResearchSequence, automaticResearchProgress, cancelAutomaticResearchSequence, clearAutomaticResearchExport, getAutomaticResearchExport, saveAutomaticResearchExport, shouldExportCompletedResearchRun } from "../../../research-mode/run/automaticResearchExport";
import { waitForResearchSessionRelease } from "../../../research-mode/run/researchAutomationRelease";
import type { ResearchRunConfig } from "../../../research-mode/run/researchRunConfig";
import { ResearchRunHud } from "../../../research-mode/components/ResearchRunHud";
import { ResearchRecordedGraphs } from "../../../research-mode/components/ResearchRecordedGraphs";
import { ResearchRunResults } from "../../../research-mode/components/ResearchRunResults";
import type { PlayerResearchSession } from "../../hooks/research/usePlayerResearchSession";

export function ResearchPlayerOutput({
  layoutClassName,
  onRetake,
  onReturnToLibrary,
  session,
  sessionId,
  onStopPlayback,
  onRequestStopPlayback,
  onAdvance,
}: {
  layoutClassName: string;
  onRetake: () => void;
  onReturnToLibrary: () => void;
  session: PlayerResearchSession;
  sessionId: string;
  onStopPlayback: () => void;
  onRequestStopPlayback: (sessionId: string) => boolean;
  onAdvance: (config: ResearchRunConfig) => boolean;
}) {
  const {
    baselineForm,
    config,
    controller,
    engineTelemetry,
    exports,
    recording,
    presentationWitness,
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
  const sequenceProgress = automaticResearchProgress(config.runId);
  useEffect(() => {
    if (!directory || attemptedRun.current === config.runId) return;
    if (controller.state.stage === "invalid" && canExportBundle) {
      attemptedRun.current = config.runId;
      const reason = controller.state.invalidReason || "Capture rejected";
      // Preserve the original bytes strictly as rejected evidence. Never
      // advance the batch or report it as a successful capture.
      void Promise.resolve().then(() => saveAutomaticResearchExport(directory, buildBundleArtifact(), config.runId, reason))
        .then(({ filename }) => setSaveMessage(`Invalid diagnostic saved. Sequence stopped.\n${filename}`))
        .catch(() => setSaveMessage("Capture rejected. Diagnostic save failed; Download TAR remains available."))
        .finally(async () => {
          cancelAutomaticResearchSequence(config.runId);
          try {
            onRequestStopPlayback(sessionId);
            await waitForResearchSessionRelease(sessionId);
          } finally { onStopPlayback(); }
        });
      return;
    }
    if (controller.state.stage === "cancelled" || controller.state.stage === "invalid" ||
        (controller.state.stage === "completed" && controller.state.completionKind === "manual")) {
      cancelAutomaticResearchSequence(config.runId);
      return;
    }
    if (!shouldExportCompletedResearchRun(controller.state.stage, controller.state.completionKind, canExportBundle)) return;
    attemptedRun.current = config.runId;
    // Start only after the completed render contains the final recording event and samples.
    void Promise.resolve().then(() => saveAutomaticResearchExport(directory, buildBundleArtifact(), config.runId, undefined, presentationWitness.current))
      .then(async ({ filename, size }) => {
        setSaveMessage(`Saved ${filename} (${size} bytes).`);
        const progress = automaticResearchProgress(config.runId);
        if (!progress) { clearAutomaticResearchExport(config.runId); return; }
        let released = false;
        try {
          onRequestStopPlayback(sessionId);
          released = await waitForResearchSessionRelease(sessionId);
        } finally { onStopPlayback(); }
        if ("saveArtifact" in directory) await directory.confirmRelease?.(config.runId, released);
        const next = advanceAutomaticResearchSequence(config.runId, released);
        if (!released) {
          setSaveMessage(`Saved ${filename}. Sequence stopped: engine release could not be verified.`);
          return;
        }
        if (next && !onAdvance(next)) {
          cancelAutomaticResearchSequence(next.runId);
          setSaveMessage(`Saved ${filename}. Sequence stopped: next run could not start.`);
        } else if (!next) {
          setSaveMessage(`Saved ${filename}. Completed ${progress.current} / ${progress.total} automatic runs; previous engine session released.`);
        }
      })
      .catch(() => {
        cancelAutomaticResearchSequence(config.runId);
        setSaveMessage("Automatic save failed. The completed capture is still available: use Download TAR.");
      });
  }, [config.runId, controller.state.stage, controller.state.completionKind, controller.state.invalidReason, directory, canExportBundle, buildBundleArtifact, sessionId, onStopPlayback, onRequestStopPlayback, onAdvance, presentationWitness]);

  return (
    <>
      {sequenceProgress && <p className="mt-3 text-sm font-semibold text-synth-secondary" role="status">Automatic normal run {sequenceProgress.current} / {sequenceProgress.total}</p>}
      {saveMessage && <p role="status" className={`mt-3 w-full min-w-0 whitespace-pre-line [overflow-wrap:anywhere] rounded-lg border border-synth-border p-3 text-sm text-white ${layoutClassName}`}>{saveMessage}</p>}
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
