import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultResearchRunConfig } from "../../../src/features/research-mode/run/researchRunConfig.ts";
import {
  createResearchRunControllerState,
  getResearchCompletionInvalidReason,
  getResearchRecordingDurationMs,
  getResearchRunRemainingMs,
  researchVisibilityInvalidReason,
  researchRunControllerReducer,
} from "../../../src/features/research-mode/run/researchRunController.ts";

test("research run controller accepts only ordered transitions", () => {
    let state = createResearchRunControllerState(0);
  assert.equal(
    researchRunControllerReducer(state, { nowMs: 1, type: "start_warmup" }),
    state,
  );

    state = researchRunControllerReducer(state, { nowMs: 1, type: "connect" });
    state = researchRunControllerReducer(state, {
      nowMs: 2,
      type: "connection_ready",
    });
    state = researchRunControllerReducer(state, {
      nowMs: 3,
      type: "start_warmup",
    });
    state = researchRunControllerReducer(state, {
      nowMs: 13,
      type: "start_recording",
    });
    state = researchRunControllerReducer(state, {
      completionKind: "automatic",
      nowMs: 73,
      sampleCount: 60,
      type: "finish_recording",
    });

  assert.deepEqual(
    {
      completionKind: state.completionKind,
      endedAtMs: state.endedAtMs,
      recordingStartedAtMs: state.recordingStartedAtMs,
      sampleCount: state.sampleCount,
      stage: state.stage,
    },
    {
      completionKind: "automatic",
      endedAtMs: 73,
      recordingStartedAtMs: 13,
      sampleCount: 60,
      stage: "completed",
    },
  );
  assert.equal(getResearchRecordingDurationMs(state), 60);
});

test("research run controller rejects capture without an observation span", () => {
    let state = createResearchRunControllerState(0);
    state = researchRunControllerReducer(state, { nowMs: 1, type: "connect" });
    state = researchRunControllerReducer(state, {
      nowMs: 2,
      type: "connection_ready",
    });
    state = researchRunControllerReducer(state, {
      nowMs: 3,
      type: "start_warmup",
    });
    state = researchRunControllerReducer(state, {
      nowMs: 4,
      type: "start_recording",
    });
    state = researchRunControllerReducer(state, {
      completionKind: "manual",
      nowMs: 5,
      sampleCount: 1,
      type: "finish_recording",
    });

  assert.equal(state.stage, "invalid");
  assert.match(state.invalidReason || "", /without enough browser telemetry samples/);
});

test("research run completion rejects missing and partial compute telemetry", () => {
  assert.match(
    getResearchCompletionInvalidReason({
      hasUnavailableComputeSamples: false,
      requiresComputeTelemetry: true,
      sampleCount: 2,
      validComputeSampleCount: 0,
    }) || "",
    /without required engine and encoder telemetry/,
  );
  assert.match(
    getResearchCompletionInvalidReason({
      hasUnavailableComputeSamples: true,
      requiresComputeTelemetry: true,
      sampleCount: 2,
      validComputeSampleCount: 1,
    }) || "",
    /contains unavailable engine or encoder telemetry samples/,
  );
  assert.equal(
    getResearchCompletionInvalidReason({
      hasUnavailableComputeSamples: false,
      requiresComputeTelemetry: true,
      sampleCount: 2,
      validComputeSampleCount: 1,
    }),
    null,
  );
  assert.match(
    getResearchCompletionInvalidReason({
      hasUnavailableComputeSamples: false,
      requiresComputeTelemetry: false,
      sampleCount: Number.NaN,
      validComputeSampleCount: 0,
    }) || "",
    /without enough browser telemetry samples/,
  );
});

test("research run controller countdown and terminal state", () => {
    const config = {
      ...createDefaultResearchRunConfig("game-1"),
      comparisonCaseId: "comparison-1",
      warmupDurationMs: 10_000,
    };
    let state = createResearchRunControllerState(0);
    state = researchRunControllerReducer(state, { nowMs: 1, type: "connect" });
    state = researchRunControllerReducer(state, {
      nowMs: 2,
      type: "connection_ready",
    });
    state = researchRunControllerReducer(state, {
      nowMs: 100,
      type: "start_warmup",
    });
  assert.equal(getResearchRunRemainingMs(state, config, 4_100), 6_000);

    state = researchRunControllerReducer(state, {
      nowMs: 5_000,
      reason: "connection lost",
      sampleCount: 4,
      type: "invalidate",
    });
  assert.equal(state.stage, "invalid");
  assert.equal(state.sampleCount, 4);
  assert.equal(
    researchRunControllerReducer(state, {
      nowMs: 6_000,
      sampleCount: 5,
      type: "cancel",
    }),
    state,
  );
});

 test("formal recordings reject a hidden player without changing visible or manual capture rules", () => {
  assert.match(researchVisibilityInvalidReason("recording","hidden",true) || "", /hidden during the controlled run/);
  assert.match(researchVisibilityInvalidReason("warming_up","hidden",true) || "", /hidden during the controlled run/);
  assert.equal(researchVisibilityInvalidReason("recording","visible",true),null);
  assert.equal(researchVisibilityInvalidReason("recording","hidden",false),null);
  assert.equal(researchVisibilityInvalidReason("completed","hidden",true),null);
});
