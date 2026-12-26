import protocol from "../../../../../../../research/config/protocol.json" with { type: "json" };
import { missingScoringInput } from "../../../research-mode/components/researchRecordedMetrics";
import { getAutomaticResearchExport } from "../../../research-mode/run/automaticResearchExport";
import { packetLossContinuityError } from "../../telemetry/streamTelemetryExport";
import type { PresentationWitness } from "../../../../../../../research/cases/client-delay/presentationHold";
import type { HealthyRecorderCallbacks } from "../../research/healthyRecorderCallbacks";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type {
  StreamProfile,
  StreamProfileId,
} from "../../../../lib/engine/streamProfiles";
import type { WebRTCTelemetry } from "../../../../lib/webrtc/telemetry/webrtcTelemetry";
import type { PlayerExperience } from "../../../research-mode/navigation/researchRoutes";
import {
  createDefaultResearchRunConfig,
  type ResearchRunConfig,
} from "../../../research-mode/run/researchRunConfig";
import { passiveCaptureCoverageError, PASSIVE_CAPTURE_DURATION_MS } from "../../../research-mode/run/passiveCaptureCoverage";
import { useResearchRunController } from "../../../research-mode/run/useResearchRunController";
import { useEngineResearchTelemetryRecording } from "../telemetry/useEngineResearchTelemetryRecording";
import { useStreamTelemetryRecording } from "../telemetry/useStreamTelemetryRecording";
import { useResearchRunExports } from "./useResearchRunExports";
import type { useResearchRunState } from "./useResearchRunState";

type ResearchRunState = ReturnType<typeof useResearchRunState>;

export function usePlayerResearchSession({
  waitForHealthyRecorder = false,
  healthyRecorder,
  experience,
  firstFrameObserved,
  getPresentationWitness,
  gameId,
  gameTitle,
  playerMode,
  researchConfig,
  researchState,
  sessionId,
  shareUrl,
  status,
  streamProfile,
  streamProfileId,
  telemetry,
}: {
  waitForHealthyRecorder?: boolean;
  healthyRecorder?: HealthyRecorderCallbacks;
  experience: PlayerExperience;
  firstFrameObserved: boolean;
  getPresentationWitness?: (startMs: number) => PresentationWitness | undefined;
  gameId: string | undefined;
  gameTitle: string;
  playerMode: "guest" | "host";
  researchConfig: ResearchRunConfig | null;
  researchState: ResearchRunState;
  sessionId: string;
  shareUrl: string;
  status: string;
  streamProfile: StreamProfile;
  streamProfileId: StreamProfileId;
  telemetry: WebRTCTelemetry;
}) {
  const bound =
    healthyRecorder &&
    experience === "research" &&
    researchConfig?.phase === "healthy" &&
    healthyRecorder.runId === researchState.runId &&
    healthyRecorder.gameId === gameId &&
    healthyRecorder.sessionId === sessionId &&
    status === "playing" &&
    telemetry.connectionState === "connected" &&
    telemetry.iceConnectionState === "connected"
      ? healthyRecorder
      : undefined;
  const previousRecorder = useRef<HealthyRecorderCallbacks>(undefined);
  useLayoutEffect(() => {
    if (previousRecorder.current !== bound) previousRecorder.current?.invalidate();
    previousRecorder.current = bound;
    if (!bound) healthyRecorder?.invalidate();
  }, [bound, healthyRecorder]);
  const recording = useStreamTelemetryRecording({
    healthyRecorder: bound,
    gameId,
    playerMode,
    sessionId,
    status,
    telemetry,
  });
  const { activeRecorder } = recording;
  useLayoutEffect(() => () => activeRecorder?.invalidate(), [activeRecorder]);
  const { clearTelemetryCsv, getRecordedCsvSamples } = recording;
  const { clearEvents } = researchState;
  const resetCapture = useCallback(() => {
    clearTelemetryCsv();
    clearEvents();
  }, [clearEvents, clearTelemetryCsv]);
  const [config] = useState(() =>
    researchConfig || createDefaultResearchRunConfig(gameId || ""),
  );
  const engineTelemetry = useEngineResearchTelemetryRecording({
    healthyRecorder: recording.activeRecorder,
    formalPassive: !bound && config.recordingDurationMs === PASSIVE_CAPTURE_DURATION_MS && config.warmupDurationMs === protocol.warmupMs,
    recordEvent: researchState.recordEvent,
    enabled: experience === "research",
    gameId: gameId || "",
    isRecording: recording.isRecordingCsv,
    sharedStartMs: bound ? undefined : recording.recordingStartedAt,
    durationMs: bound ? undefined : config.recordingDurationMs,
    runId: researchState.runId,
    sessionId,
  });
  const { getSnapshot: getEngineTelemetrySnapshot } = engineTelemetry;
  const { startCsvRecording } = recording;
  const startResearchRecording = useCallback((startedAt: number, durationMs: number) => {
    if (bound) startCsvRecording();
    else startCsvRecording(startedAt, durationMs);
  }, [bound, startCsvRecording]);
  const presentationWitness = useRef<PresentationWitness | undefined>(undefined);
  const getCompletionSnapshot = useCallback(() => {
    const computeSnapshot = getEngineTelemetrySnapshot();
    const startMs = recording.recordingStartedAt;
    let coverageFailure: string | null = null;
    if (!bound && startMs !== null && config.recordingDurationMs === PASSIVE_CAPTURE_DURATION_MS &&
        config.warmupDurationMs === protocol.warmupMs) {
      const sources = [
        ["browser", getRecordedCsvSamples().map(sample => Date.parse(sample.capturedAt))] as const,
        ...(config.scenario === "browser_only_baseline" ? [] :
          (["engine_runtime", "encoder_pipeline"] as const).map(source =>
            [source, computeSnapshot.recordedEngineSamples
              .filter(sample => sample.source === source && sample.available)
              .map(sample => Date.parse(sample.capturedAt))] as const)),
      ];
      for (const [source, times] of sources) {
        const reason = passiveCaptureCoverageError(times, startMs);
        if (reason) { coverageFailure = `${source}: ${reason}`; break; }
      }
    }
    if (!coverageFailure && !bound && startMs !== null && config.recordingDurationMs === PASSIVE_CAPTURE_DURATION_MS && config.warmupDurationMs === protocol.warmupMs) {
      coverageFailure = packetLossContinuityError(getRecordedCsvSamples());
      const destination = getAutomaticResearchExport(config.runId);
      if (!coverageFailure && destination && "saveArtifact" in destination) {
        coverageFailure = missingScoringInput(getRecordedCsvSamples(), computeSnapshot.recordedEngineSamples);
      }
    }
    if (getPresentationWitness && startMs !== null) {
      presentationWitness.current = getPresentationWitness(startMs);
      if (!presentationWitness.current || presentationWitness.current.failed) coverageFailure = "Physical presentation-delay witness failed.";
    }
    return {
      coverageFailure,
      hasUnavailableComputeSamples:
        computeSnapshot.hasUnavailableComputeSamples,
      sampleCount: getRecordedCsvSamples().length,
      validComputeSampleCount: computeSnapshot.validComputeSampleCount,
    };
  }, [bound, config, getEngineTelemetrySnapshot, getRecordedCsvSamples, recording.recordingStartedAt, getPresentationWitness]);
  const controller = useResearchRunController({
    config,
    currentProfileId: streamProfileId,
    enabled: experience === "research" && (!waitForHealthyRecorder || Boolean(healthyRecorder)),
    firstFrameObserved,
    getCompletionSnapshot,
    isConnectionReady:
      (!waitForHealthyRecorder || Boolean(bound)) &&
      status === "playing" &&
      telemetry.connectionState === "connected" &&
      telemetry.iceConnectionState === "connected",
    isRecording: recording.isRecordingCsv,
    onResetCapture: resetCapture,
    onStartRecording: startResearchRecording,
    onDrainRecording: bound ? undefined : engineTelemetry.drainRecording,
    onStopRecording: recording.stopCsvRecording,
    recordEvent: researchState.recordEvent,
    requiresComputeTelemetry:
      experience === "research" && config.scenario !== "browser_only_baseline",
    sessionId,
  });
  const stage = controller.state.stage;
  useLayoutEffect(() => {
    if (stage === "completed") recording.activeRecorder?.complete();
    if (stage === "invalid" || stage === "cancelled") recording.activeRecorder?.invalidate();
  }, [stage, recording.activeRecorder]);
  const exports = useResearchRunExports({
    researchConfig: experience === "research" ? config : undefined,
    baselineForm: researchState.baselineForm,
    comparisonCaseId: config.comparisonCaseId,
    events: researchState.events,
    form: researchState.metadataForm,
    gameId,
    gameTitle,
    history: [],
    playerMode,
    phase: config.phase,
    recordedEngineSamples: engineTelemetry.recordedEngineSamples,
    recordedCsvSnapshot: {
      revision: recording.recordedCsvRevision,
      samples: recording.recordedCsvSamples,
    },
    runId: researchState.runId,
    sessionId,
    shareUrl,
    status,
    streamProfile,
  });

  return {
    baselineForm: researchState.baselineForm,
    config,
    controller,
    engineTelemetry,
    exports,
    recording,
    presentationWitness,
    setBaselineForm: researchState.setBaselineForm,
  };
}

export type PlayerResearchSession = ReturnType<
  typeof usePlayerResearchSession
>;
