import type { HealthyRecorderCallbacks } from "../../research/healthyRecorderCallbacks";
import { useCallback, useEffect, useRef, useState } from "react";
import { engineAuthHeaders } from "../../../../lib/engine/engineAuth";
import { engineEndpoint } from "../../../../lib/engine/engineConfig";
import { engineFetch } from "../../../../lib/engine/engineRequest";
import {
  createEngineResearchTelemetrySamples,
  createUnavailableEngineTelemetrySamples,
  elapsedMsFromCapturedAt,
  EngineResearchTelemetryBuffer,
  parseEngineResearchTelemetryResponse,
  type EngineResearchTelemetrySample,
} from "../../telemetry/engineResearchTelemetry";

import { drainResearchTelemetryRead, isInResearchRecording, isRecoveredSnapshotContinuous, readResearchTelemetryWithRetry, ResearchTelemetryHttpError } from "../../telemetry/researchTelemetryPoll";

const POLL_INTERVAL_MS = 1_000;

export function useEngineResearchTelemetryRecording({
  healthyRecorder,
  enabled,
  gameId,
  isRecording,
  sharedStartMs,
  durationMs,
  runId,
  sessionId,
}: {
  healthyRecorder?: HealthyRecorderCallbacks;
  enabled: boolean;
  gameId: string;
  isRecording: boolean;
  sharedStartMs?: number | null;
  durationMs?: number;
  runId: string;
  sessionId: string;
}) {
  const recordingStartedAtRef = useRef<number | null>(null);
  const drainRef = useRef<(() => Promise<void>) | null>(null);
  const [buffer] = useState(() => new EngineResearchTelemetryBuffer());
  const [snapshot, setSnapshot] = useState(() => buffer.snapshot);

  useEffect(() => {
    if (!enabled || !isRecording) {
      recordingStartedAtRef.current = null;
      return;
    }
    recordingStartedAtRef.current = sharedStartMs ?? Date.now();
    buffer.clear();
    const resetId = window.setTimeout(() => {
      setSnapshot(buffer.snapshot);
    }, 0);
    return () => window.clearTimeout(resetId);
  }, [buffer, enabled, isRecording, sharedStartMs]);

  useEffect(() => {
    if (!enabled || !isRecording || !sessionId) return;
    let active = true;
    let pollInFlight = false;
    let pending: Promise<void> | null = null;
    const endMs = sharedStartMs != null && durationMs != null ? sharedStartMs + durationMs : null;
    let lastCapturedAt: string | null = null;
    let lastSampleSequence: number | undefined;

    const append = (samples: EngineResearchTelemetrySample[]) => {
      if (!active) return;
      if (buffer.append(samples)) {
        healthyRecorder?.engine(samples);
        setSnapshot(buffer.snapshot);
      } else {
        healthyRecorder?.invalidate();
      }
    };
    const poll = async () => {
      const recordingStartedAt = recordingStartedAtRef.current;
      if (pollInFlight || recordingStartedAt === null) return;
      pollInFlight = true;
      const finishOriginal = healthyRecorder?.beginPoll?.(recordingStartedAt);
      try {
        const { value: original, retried } = await readResearchTelemetryWithRetry({
          // Preserve the single-original-response custody contract for the old bound recorder.
          allowRetry: !healthyRecorder,
          stillActive: () => active && recordingStartedAtRef.current === recordingStartedAt,
          read: async (timeoutMs) => {
            const response = await engineFetch(
              engineEndpoint(`/research/telemetry?sessionId=${encodeURIComponent(sessionId)}`),
              { headers: engineAuthHeaders() }, timeoutMs,
            );
            if (!response.ok) throw new ResearchTelemetryHttpError(response.status);
            return await response.json() as unknown;
          },
        });
        if (!active) {
          if (finishOriginal) healthyRecorder?.invalidate();
          return;
        }
        finishOriginal?.(original);
        const parsed = parseEngineResearchTelemetryResponse(original, sessionId);
        if (!parsed) throw new Error("Engine telemetry response was invalid");
        if (endMs !== null && !isInResearchRecording(Date.parse(parsed.capturedAt), recordingStartedAt, endMs)) return;
        // A retry is accepted only when it actually recovers the missing snapshot.
        // Never turn a duplicate, skipped sequence, or pre-recording snapshot into success.
        if (retried && (Date.parse(parsed.capturedAt) < recordingStartedAt ||
          parsed.capturedAt === lastCapturedAt ||
          !isRecoveredSnapshotContinuous({ previousCapturedAt: lastCapturedAt,
            previousSequence: lastSampleSequence, capturedAt: parsed.capturedAt,
            sequence: parsed.sampleSequence }))) {
          throw new Error("The missing engine telemetry snapshot could not be recovered");
        }
        // Fixed-cadence snapshots can predate capture or repeat across polls.
        if (Date.parse(parsed.capturedAt) < recordingStartedAt ||
            parsed.capturedAt === lastCapturedAt) return;
        lastCapturedAt = parsed.capturedAt;
        lastSampleSequence = parsed.sampleSequence;
        const elapsedMs = elapsedMsFromCapturedAt(
          parsed.capturedAt,
          recordingStartedAt,
        );
        if (elapsedMs === null) {
          throw new Error("Engine telemetry timestamp predates the recording");
        }
        append(
          createEngineResearchTelemetrySamples({
            elapsedMs,
            gameId,
            response: parsed,
            runId,
          }),
        );
      } catch (error) {
        if (finishOriginal) healthyRecorder?.invalidate();
        const capturedAtMs = Date.now();
        if (endMs !== null && capturedAtMs >= endMs) return;
        append(
          createUnavailableEngineTelemetrySamples({
            capturedAt: new Date(capturedAtMs).toISOString(),
            elapsedMs: Math.max(
              0,
              capturedAtMs - recordingStartedAt,
            ),
            error: error instanceof Error ? error.message : "Engine telemetry failed",
            gameId,
            runId,
            sessionId,
          }),
        );
      } finally {
        pollInFlight = false;
      }
    };

    const launchPoll = () => {
      if (pending || !active) return;
      pending = poll().finally(() => { pending = null; });
    };
    // The native engine samples once per second. Read its cache more often so
    // clock drift cannot skip a native snapshot; duplicates never become rows.
    launchPoll();
    const intervalId = window.setInterval(() => {
      if (endMs === null || Date.now() < endMs) launchPoll();
    }, endMs === null || healthyRecorder ? POLL_INTERVAL_MS : POLL_INTERVAL_MS / 2);
    const drain = () => drainResearchTelemetryRead({
      stopScheduling: () => window.clearInterval(intervalId),
      pending,
      stillActive: () => active && endMs !== null && !healthyRecorder,
      readFinal: poll,
    });
    drainRef.current = drain;
    return () => {
      active = false;
      if (drainRef.current === drain) drainRef.current = null;
      window.clearInterval(intervalId);
    };
  }, [buffer, enabled, gameId, healthyRecorder, isRecording, runId, sessionId, sharedStartMs, durationMs]);

  const getSnapshot = useCallback(() => buffer.snapshot, [buffer]);

  const drainRecording = useCallback(async () => { await drainRef.current?.(); }, []);
  return { ...snapshot, getSnapshot, drainRecording };
}
