import type { ResearchRunEventName } from "../../research/researchRunEvents";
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

import { classifyFormalSnapshot, drainResearchTelemetryRead, isInResearchRecording, isRecoverableFormalPollFailure, FORMAL_RESEARCH_POLL_INTERVAL_MS, isRecoveredSnapshotContinuous, readResearchTelemetryWithRetry, readResearchTelemetryBody, ResearchTelemetryHttpError } from "../../telemetry/researchTelemetryPoll";

const POLL_INTERVAL_MS = 1_000;

export function useEngineResearchTelemetryRecording({
  healthyRecorder,
  formalPassive = false,
  recordEvent,
  enabled,
  gameId,
  isRecording,
  sharedStartMs,
  durationMs,
  runId,
  sessionId,
}: {
  healthyRecorder?: HealthyRecorderCallbacks;
  formalPassive?: boolean;
  recordEvent?: (name: ResearchRunEventName, details?: Record<string, unknown>) => void;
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
            const deadlineMs = performance.now() + timeoutMs;
            const response = await engineFetch(
              engineEndpoint(`/research/telemetry?sessionId=${encodeURIComponent(sessionId)}`),
              { headers: engineAuthHeaders() }, timeoutMs,
            );
            if (!response.ok) {
              void response.body?.cancel().catch(() => {});
              throw new ResearchTelemetryHttpError(response.status);
            }
            return await readResearchTelemetryBody(response, deadlineMs);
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
        if (formalPassive && !healthyRecorder) {
          const classification = classifyFormalSnapshot({ previousCapturedAt: lastCapturedAt,
            previousSequence: lastSampleSequence, capturedAt: parsed.capturedAt, sequence: parsed.sampleSequence });
          if (retried) recordEvent?.("research_telemetry_read_retried", { disposition: classification });
          if (classification === "duplicate") return;
          if (classification === "invalid") {
            recordEvent?.("research_telemetry_read_failed", {code:"native_sequence_discontinuous",
              previousSequence:lastSampleSequence, receivedSequence:parsed.sampleSequence,
              previousCapturedAt:lastCapturedAt, receivedCapturedAt:parsed.capturedAt});
            throw new Error("Native engine snapshot sequence is missing or discontinuous");
          }
        }
        if ((!formalPassive || healthyRecorder) && retried && (Date.parse(parsed.capturedAt) < recordingStartedAt ||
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
        // A transient transport failure is not a sampled measurement. Preserve
        // it as an event; native sequence and fixed-window coverage still must pass.
        if (formalPassive && !healthyRecorder) {
          recordEvent?.("research_telemetry_read_failed", {
            code: error instanceof ResearchTelemetryHttpError ? error.status : error instanceof TypeError ? "network" : error instanceof Error && error.name === "EngineRequestTimeoutError" ? "timeout" : "invalid_response",
          });
          if (isRecoverableFormalPollFailure(error)) return;
        }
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
    }, endMs === null || healthyRecorder ? POLL_INTERVAL_MS : formalPassive ? FORMAL_RESEARCH_POLL_INTERVAL_MS : POLL_INTERVAL_MS / 2);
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
  }, [buffer, enabled, gameId, healthyRecorder, isRecording, runId, sessionId, sharedStartMs, durationMs, formalPassive, recordEvent]);

  const getSnapshot = useCallback(() => buffer.snapshot, [buffer]);

  const drainRecording = useCallback(async () => { await drainRef.current?.(); }, []);
  return { ...snapshot, getSnapshot, drainRecording };
}
