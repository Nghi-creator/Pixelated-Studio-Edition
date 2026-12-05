import type { EngineResearchTelemetrySample } from "../telemetry/engineResearchTelemetry";
import type { StreamTelemetryCsvSample } from "../telemetry/streamTelemetryExport";

// A private acquisition owner supplies a fresh capability for one accepted trial.
export interface HealthyRecorderCallbacks {
  readonly runId: string;
  readonly sessionId: string;
  readonly gameId: string;
  browser(row: StreamTelemetryCsvSample): void;
  engine(rows: EngineResearchTelemetrySample[]): void;
  complete(): void;
  invalidate(): void;
}
