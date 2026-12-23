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
    enabled: experience === "research",
    gameId: gameId || "",
    isRecording: recording.isRecordingCsv,
    runId: researchState.runId,
    sessionId,
  });
  const { getSnapshot: getEngineTelemetrySnapshot } = engineTelemetry;
  const getCompletionSnapshot = useCallback(() => {
    const computeSnapshot = getEngineTelemetrySnapshot();
    return {
      hasUnavailableComputeSamples:
        computeSnapshot.hasUnavailableComputeSamples,
      sampleCount: getRecordedCsvSamples().length,
      validComputeSampleCount: computeSnapshot.validComputeSampleCount,
    };
  }, [getEngineTelemetrySnapshot, getRecordedCsvSamples]);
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
    onStartRecording: recording.startCsvRecording,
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
    setBaselineForm: researchState.setBaselineForm,
  };
}

export type PlayerResearchSession = ReturnType<
  typeof usePlayerResearchSession
>;
