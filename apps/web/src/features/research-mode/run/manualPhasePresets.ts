/** Only explicit choices in the setup form apply these presets. */
import {
  RESEARCH_RUN_PHASES,
  type ResearchRunConfig,
  type ResearchRunPhase,
} from "./researchRunConfig.ts";

type Preset = Pick<ResearchRunConfig, "streamProfileId" | "interventionLabel">;

const presets: Record<ResearchRunPhase, Preset | null> = {
  healthy: { interventionLabel: "none", streamProfileId: "balanced" },
  degraded: { interventionLabel: "bounded_cpu_pressure", streamProfileId: "balanced" },
  relief: { interventionLabel: "stream_profile_relief", streamProfileId: "performance" },
  custom: null,
};

export const PHASE_OPTIONS = RESEARCH_RUN_PHASES.map(value => ({
  label: value.charAt(0).toUpperCase() + value.slice(1),
  value,
}));

export function researchRunConfigForPhase(
  config: ResearchRunConfig,
  phase: ResearchRunPhase,
): ResearchRunConfig {
  const next = { ...config, ...presets[phase], phase };
  if (config.interventionLabel === undefined) delete next.interventionLabel;
  return next;
}
