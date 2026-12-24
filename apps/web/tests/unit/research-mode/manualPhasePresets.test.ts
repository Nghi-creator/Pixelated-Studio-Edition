import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultResearchRunConfig,
  freshIndependentResearchRun,
  isResearchRunConfig,
} from "../../../src/features/research-mode/run/researchRunConfig.ts";
import {
  PHASE_OPTIONS,
  researchRunConfigForPhase,
} from "../../../src/features/research-mode/run/manualPhasePresets.ts";
import { readActiveResearchRun } from "../../../src/features/research-mode/run/researchRunConfigStorage.ts";

test("explicit manual presets leave run identity and recording settings intact", () => {
  const config = Object.freeze({
    ...createDefaultResearchRunConfig("offline"),
    comparisonCaseId: "manual-case",
    streamProfileId: "quality" as const,
    interventionLabel: "operator choice",
  });
  assert.deepEqual(PHASE_OPTIONS.map(option => option.value), ["healthy", "degraded", "relief", "custom"]);
  for (const [phase, interventionLabel, streamProfileId] of [
    ["healthy", "none", "balanced"],
    ["degraded", "bounded_cpu_pressure", "balanced"],
    ["relief", "stream_profile_relief", "performance"],
    ["custom", config.interventionLabel, config.streamProfileId],
  ] as const) {
    assert.deepEqual(researchRunConfigForPhase(config, phase), {
      ...config, phase, interventionLabel, streamProfileId,
    });
    const stored = { ...config, phase };
    assert.deepEqual(readActiveResearchRun({
      getItem: () => JSON.stringify(stored),
      setItem: () => assert.fail("unexpected storage write"),
      removeItem: () => assert.fail("unexpected storage removal"),
    }), stored);
  }
  assert.equal(isResearchRunConfig({ ...config, phase: "unknown" }), false);
});


test("fresh independent runs omit legacy inputs and generate a new run identity", () => {
  const old = { ...createDefaultResearchRunConfig("game"), runId: "old-run", comparisonCaseId: "legacy-case", interventionLabel: "none", coldStart: true };
  const next = freshIndependentResearchRun(old);
  assert.notEqual(next.runId, old.runId);
  assert.equal(isResearchRunConfig(next), true);
  for (const field of ["comparisonCaseId", "interventionLabel", "coldStart"]) {
    assert.equal(Object.hasOwn(next, field), false);
    assert.equal(Object.hasOwn(researchRunConfigForPhase(next,"healthy"), field), false);
  }
  assert.equal(old.comparisonCaseId, "legacy-case");
});
