import type { ResearchRunEvent } from "./researchRunEvents";
import type { EngineResearchTelemetrySample } from "../telemetry/engineResearchTelemetry";
import type { StreamTelemetryCsvSample } from "../telemetry/streamTelemetryExport";

// A private acquisition owner supplies a fresh capability for one accepted trial.
export interface HealthyRecorderCallbacks {
  readonly runId: string;
  readonly sessionId: string;
  readonly gameId: string;
  beginPoll?(recordingStartedAt: number): (original: unknown) => void;
  event?(event: ResearchRunEvent, runStartedAt: number): void;
  browser(row: StreamTelemetryCsvSample, recordingStartedAt: number): void;
  engine(rows: EngineResearchTelemetrySample[]): void;
  complete(): void;
  invalidate(): void;
}
