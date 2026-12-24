import type { HealthyRecorderCallbacks } from "../../research/healthyRecorderCallbacks";
import { useCallback, useEffect, useRef, useState } from "react";
import { isInResearchRecording } from "../../telemetry/researchTelemetryPoll";
import type { WebRTCTelemetry } from "../../../../lib/webrtc/telemetry/webrtcTelemetry";
import {
  createTelemetryCsvSample,
  type StreamTelemetryCsvSample,
} from "../../telemetry/streamTelemetryExport";

const LONG_TELEMETRY_RECORDING_ROWS = 10_000;
const MAX_TELEMETRY_RECORDING_ROWS = 100_000;

class TelemetryRecordingBuffer {
  private values: StreamTelemetryCsvSample[] = [];

  append(sample: StreamTelemetryCsvSample) {
    this.values.push(sample);
  }

  clear() {
    this.values = [];
  }

  get samples() {
    return this.values;
  }
}

export function useStreamTelemetryRecording({
  healthyRecorder,
  gameId,
  playerMode,
  sessionId,
  status,
  telemetry,
}: {
  healthyRecorder?: HealthyRecorderCallbacks;
  gameId: string | undefined;
  playerMode: "guest" | "host";
  sessionId: string;
  status: string;
  telemetry: WebRTCTelemetry;
}) {
  const startedRecorder = useRef<HealthyRecorderCallbacks>(undefined);
  const [activeRecorder, setActiveRecorder] = useState<HealthyRecorderCallbacks>();
  const [isRecordingCsv, setIsRecordingCsv] = useState(false);
  const [recordingBuffer] = useState(() => new TelemetryRecordingBuffer());
  const [recordedCsvRevision, setRecordedCsvRevision] = useState(0);
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(
    null,
  );
  const recordedRowCountRef = useRef(0);
  const recordingEndRef = useRef<number | null>(null);
  const lastPublicationRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isRecordingCsv || recordingStartedAt === null) return;
    // A connection-state event is not a fresh getStats observation.
    const updatedAt = recordingEndRef.current !== null ? telemetry.lastStatsSampleAt ?? null : telemetry.lastUpdatedAt;
    if (updatedAt === null) return;

    const sampleTimer = window.setTimeout(() => {
      if (recordedRowCountRef.current >= MAX_TELEMETRY_RECORDING_ROWS) return;
      const bounded = recordingEndRef.current !== null;
      if (bounded && (!isInResearchRecording(updatedAt, recordingStartedAt, recordingEndRef.current!) ||
          updatedAt === lastPublicationRef.current)) return;
      lastPublicationRef.current = updatedAt;
      const sample = createTelemetryCsvSample({
        gameId,
        playerMode,
        recordingStartedAt,
        ...(bounded ? { capturedAtMs: updatedAt } : {}),
        sessionId,
        status,
        telemetry: {
          availableIncomingBitrateKbps:
            telemetry.availableIncomingBitrateKbps,
          bitrateKbps: telemetry.bitrateKbps,
          connectionState: telemetry.connectionState,
          decodeTimeMeanMs: telemetry.decodeTimeMeanMs,
          fps: telemetry.fps,
          framesDecoded: telemetry.framesDecoded,
          framesDropped: telemetry.framesDropped,
          freezeCount: telemetry.freezeCount,
          freezeDurationTotalMs: telemetry.freezeDurationTotalMs,
          iceConnectionState: telemetry.iceConnectionState,
          jitterBufferDelayMeanMs: telemetry.jitterBufferDelayMeanMs,
          jitterMs: telemetry.jitterMs,
          keyFramesDecoded: telemetry.keyFramesDecoded,
          lastEngineError: telemetry.lastEngineError,
          lastUpdatedAt: telemetry.lastUpdatedAt,
          packetsLost: telemetry.packetsLost,
          packetsReceived: telemetry.packetsReceived,
          packetLossStreamId: telemetry.packetLossStreamId,
          roundTripTimeMs: telemetry.roundTripTimeMs,
        },
      });
      recordingBuffer.append(sample);
      // The ordinary CSV may begin with the last cached telemetry. Only a
      // publication from this recording may enter the challenge-bound copy.
      if (updatedAt >= recordingStartedAt) activeRecorder?.browser(sample, recordingStartedAt);
      recordedRowCountRef.current += 1;
      setRecordedCsvRevision((revision) => revision + 1);
      if (recordedRowCountRef.current >= MAX_TELEMETRY_RECORDING_ROWS) {
        setIsRecordingCsv(false);
        setRecordingStartedAt(null);
      }
    }, 0);

    return () => window.clearTimeout(sampleTimer);
  }, [
    activeRecorder,
    telemetry.availableIncomingBitrateKbps,
    telemetry.bitrateKbps,
    telemetry.connectionState,
    telemetry.decodeTimeMeanMs,
    telemetry.fps,
    telemetry.framesDecoded,
    telemetry.framesDropped,
    telemetry.freezeCount,
    telemetry.freezeDurationTotalMs,
    telemetry.iceConnectionState,
    telemetry.jitterBufferDelayMeanMs,
    telemetry.jitterMs,
    telemetry.keyFramesDecoded,
    telemetry.lastEngineError,
    telemetry.lastUpdatedAt,
    telemetry.lastStatsSampleAt,
    telemetry.packetsLost,
    telemetry.packetsReceived,
    telemetry.packetLossStreamId,
    telemetry.roundTripTimeMs,
    gameId,
    isRecordingCsv,
    playerMode,
    recordingBuffer,
    recordingStartedAt,
    sessionId,
    status,
  ]);

  const startCsvRecording = useCallback((startedAt = Date.now(), durationMs?: number) => {
    startedRecorder.current?.invalidate();
    startedRecorder.current = healthyRecorder;
    setActiveRecorder(healthyRecorder);
    recordingBuffer.clear();
    recordedRowCountRef.current = 0;
    setRecordedCsvRevision((revision) => revision + 1);
    recordingEndRef.current = durationMs === undefined ? null : startedAt + durationMs;
    lastPublicationRef.current = null;
    setRecordingStartedAt(startedAt);
    setIsRecordingCsv(true);
  }, [healthyRecorder, recordingBuffer]);

  const stopCsvRecording = useCallback(() => {
    setIsRecordingCsv(false);
    setRecordingStartedAt(null);
  }, []);

  const toggleCsvRecording = useCallback(() => {
    if (isRecordingCsv) {
      stopCsvRecording();
      return;
    }
    startCsvRecording();
  }, [isRecordingCsv, startCsvRecording, stopCsvRecording]);

  const clearTelemetryCsv = useCallback(() => {
    startedRecorder.current?.invalidate();
    startedRecorder.current = undefined;
    setActiveRecorder(undefined);
    setIsRecordingCsv(false);
    recordingBuffer.clear();
    recordedRowCountRef.current = 0;
    setRecordedCsvRevision((revision) => revision + 1);
    setRecordingStartedAt(null);
  }, [recordingBuffer]);
  const getRecordedCsvSamples = useCallback(
    () => recordingBuffer.samples,
    [recordingBuffer],
  );

  const recordedCsvSamples = recordingBuffer.samples;
  const recordedCsvRowLabel = `${recordedCsvSamples.length} row${
    recordedCsvSamples.length === 1 ? "" : "s"
  }`;
  const csvStatusText =
    recordedCsvSamples.length >= MAX_TELEMETRY_RECORDING_ROWS
      ? `CSV limit reached - ${recordedCsvRowLabel}`
      : recordedCsvSamples.length >= LONG_TELEMETRY_RECORDING_ROWS
      ? `Long CSV recording - ${recordedCsvRowLabel}`
      : isRecordingCsv
        ? `CSV recording - ${recordedCsvRowLabel}`
        : `CSV ready - ${recordedCsvRowLabel}`;
  const csvStatusTitle =
    recordedCsvSamples.length >= MAX_TELEMETRY_RECORDING_ROWS
      ? "Recording stopped at the 100,000-row browser safety limit. Export or clear it before starting another recording."
      : recordedCsvSamples.length >= LONG_TELEMETRY_RECORDING_ROWS
      ? "Long recording: CSV keeps the full dataset until you export or clear it."
      : undefined;

  return {
    activeRecorder,
    recordingStartedAt,
    clearTelemetryCsv,
    csvStatusText,
    csvStatusTitle,
    isRecordingCsv,
    getRecordedCsvSamples,
    recordedCsvSamples,
    recordedCsvRevision,
    startCsvRecording,
    stopCsvRecording,
    toggleCsvRecording,
  };
}
