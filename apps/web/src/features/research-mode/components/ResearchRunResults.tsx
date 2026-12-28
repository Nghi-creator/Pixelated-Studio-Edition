import {
  ArrowLeft,
  Download,
  FileSpreadsheet,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import type { StreamTelemetryCsvSample } from "../../player/telemetry/streamTelemetryExport";
import { recordedMetricGroups } from "./researchRecordedMetrics";
import { ResearchRecordedGraphs } from "./ResearchRecordedGraphs";
import type { EngineResearchTelemetrySample } from "../../player/telemetry/engineResearchTelemetry";
import { ResearchBaselineFields } from "../../player/components/research/ResearchBaselineFields";
import type { ResearchBaselineForm } from "../../player/research/researchBaseline";
import type { ResearchRunConfig } from "../run/researchRunConfig";
import {
  getResearchRecordingDurationMs,
  type ResearchRunControllerState,
} from "../run/researchRunController";

function MetricGrid({ metrics }: { metrics: [string, string][] }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {metrics.map(([label, value]) => (
        <div className="rounded-lg border border-synth-border bg-synth-bg px-3 py-3" key={label}>
          <dt className="text-[11px] font-bold uppercase text-gray-400">{label}</dt>
          <dd className="mt-1 break-words font-semibold text-white">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ResearchRunResults({
  baselineForm,
  canExport,
  config,
  computeSampleCount = 0,
  browserSamples,
  engineSamples,
  csvStatusText,
  csvStatusTitle,
  layoutClassName,
  metadataPreviewJson,
  onBaselineFormChange,
  onExport,
  onExportCsv,
  onReturnToLibrary,
  onRetake,
  state,
}: {
  baselineForm: ResearchBaselineForm;
  canExport: boolean;
  config: ResearchRunConfig;
  computeSampleCount?: number;
  browserSamples: readonly StreamTelemetryCsvSample[];
  engineSamples: readonly EngineResearchTelemetrySample[];
  csvStatusText: string;
  csvStatusTitle?: string;
  layoutClassName: string;
  metadataPreviewJson: string;
  onBaselineFormChange: (form: ResearchBaselineForm) => void;
  onExport: () => void;
  onExportCsv: () => void;
  onReturnToLibrary: () => void;
  onRetake: () => void;
  state: ResearchRunControllerState;
}) {
  const isValid = state.stage === "completed";
  const durationSeconds = getResearchRecordingDurationMs(state) / 1000;
  const { scoring, diagnostics, ice } = recordedMetricGroups(browserSamples, engineSamples);

  return (
    <section
      className={`mt-6 w-full rounded-lg border border-synth-border bg-synth-surface p-5 shadow-panel ${layoutClassName}`}
      data-ignore-game-input
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-synth-secondary">
            Research run result
          </p>
          <h2 className="mt-1 text-2xl font-extrabold text-white">
            {isValid ? "Capture completed" : "Capture not accepted"}
          </h2>
          <p className="mt-1 text-sm text-gray-400">
            {config.phase} · {config.streamProfileId} · {config.runId}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
        <span
          className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold uppercase ${
            isValid
              ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
              : "border-amber-500/50 bg-amber-500/15 text-amber-200"
          }`}
        >
          {state.stage}
        </span>
        <span className="rounded-full border border-synth-secondary/40 bg-synth-secondary/15 px-3 py-1 text-xs font-semibold text-synth-secondary-hover" title={csvStatusTitle}>
          {csvStatusText}
        </span>
        </div>
      </div>

      {state.invalidReason && (
        <div className="mt-4 flex gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
          <TriangleAlert className="h-5 w-5 shrink-0" />
          <p>{state.invalidReason}</p>
        </div>
      )}

      <div className="mt-5">
        <h3 className="mb-3 text-sm font-bold text-white">Capture status</h3>
        <MetricGrid metrics={[
          ["Duration", `${Number(durationSeconds.toFixed(2))}s`],
          ["Browser samples", String(browserSamples.length)],
          ["Compute samples", String(computeSampleCount)],
          ["ICE", ice],
          ["Completion", state.completionKind || state.stage],
        ]} />
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white">Fingerprint metrics ({scoring.reduce((count, group) => count + group.metrics.length, 0)})</h3>
          <p className="mt-1 text-xs text-gray-400">Last recorded observations and counter rates over the last observed interval. Final six-window fingerprints are calculated by the offline analyzer.</p>
        </div>
        {scoring.map(({ label, metrics }) => (
          <section key={label}>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-synth-secondary">{label}</h4>
            <MetricGrid metrics={metrics} />
          </section>
        ))}
      </div>

      <div className="mt-5">
        <ResearchRecordedGraphs samples={browserSamples} />
      </div>

      <details className="mt-5 rounded-lg border border-synth-border bg-synth-bg">
        <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-white">Additional diagnostics ({diagnostics.length})</summary>
        <div className="border-t border-synth-border p-3">
          <MetricGrid metrics={diagnostics} />
        </div>
      </details>

      {config.scenario === "browser_only_baseline" && (
        <ResearchBaselineFields
          form={baselineForm}
          onChange={onBaselineFormChange}
        />
      )}

      <details className="mt-5 rounded-lg border border-synth-border bg-synth-bg">
        <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-white">
          Preview sanitized bundle metadata
        </summary>
        <pre className="max-h-64 overflow-auto border-t border-synth-border px-4 py-3 text-xs text-gray-300">
          {metadataPreviewJson}
        </pre>
      </details>

      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-synth-border bg-synth-bg px-4 py-2.5 font-semibold text-white transition-colors hover:bg-synth-elevated"
          onClick={onReturnToLibrary}
          type="button"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Research Library
        </button>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-synth-border bg-synth-bg px-4 py-2.5 font-semibold text-white transition-colors hover:bg-synth-elevated"
          onClick={onRetake}
          type="button"
        >
          <RotateCcw aria-hidden="true" className="h-4 w-4" />
          Retake phase
        </button>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-synth-border bg-synth-bg px-4 py-2.5 font-semibold text-white transition-colors hover:bg-synth-elevated disabled:cursor-not-allowed disabled:opacity-45"
          disabled={!canExport}
          onClick={onExportCsv}
          title="Download the run CSV files"
          type="button"
        >
          <FileSpreadsheet aria-hidden="true" className="h-4 w-4" />
          Download CSVs
        </button>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-synth-action-hover bg-synth-action px-4 py-2.5 font-bold text-white transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          disabled={!canExport}
          onClick={onExport}
          type="button"
        >
          <Download aria-hidden="true" className="h-4 w-4" />
          Download TAR
        </button>
      </div>
    </section>
  );
}
