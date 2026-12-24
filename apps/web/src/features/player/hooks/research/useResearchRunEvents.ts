import { getAutomaticResearchExport } from "../../../research-mode/run/automaticResearchExport";
import type { HealthyRecorderCallbacks } from "../../research/healthyRecorderCallbacks";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  createResearchRunEvent,
  type ResearchRunEvent,
  type ResearchRunEventName,
} from "../../research/researchRunEvents";

export function useResearchRunEvents({
  healthyRecorder,
  runId,
  sessionIdRef,
}: {
  healthyRecorder?: HealthyRecorderCallbacks;
  runId: string;
  sessionIdRef: RefObject<string>;
}) {
  const sink = useRef<HealthyRecorderCallbacks>(undefined);
  useLayoutEffect(() => {
    sink.current = healthyRecorder;
    return () => { sink.current = undefined; };
  }, [healthyRecorder]);
  const runStartedAtRef = useRef<number | null>(null);
  const [events, setEvents] = useState<ResearchRunEvent[]>([]);

  useEffect(() => {
    if (runStartedAtRef.current === null) {
      runStartedAtRef.current = Date.now();
    }
  }, []);

  const recordEvent = useCallback(
    (name: ResearchRunEventName, details?: Record<string, unknown>, nowMs = Date.now()) => {
      const runStartedAt = runStartedAtRef.current ?? nowMs;
      const event = createResearchRunEvent({
        details, name, nowMs, runId, runStartedAt, sessionId: sessionIdRef.current,
      });
      sink.current?.event?.(event, runStartedAt);
      const destination=getAutomaticResearchExport(runId);
      if (destination && ("reportStage" in destination)) destination.reportStage?.(name,runId,sessionIdRef.current);
      setEvents(currentEvents => [...currentEvents, event]);
    },
    [runId, sessionIdRef],
  );

  const clearEvents = useCallback(() => {
    runStartedAtRef.current = Date.now();
    setEvents([]);
  }, []);

  return {
    clearEvents,
    events,
    recordEvent,
  };
}

