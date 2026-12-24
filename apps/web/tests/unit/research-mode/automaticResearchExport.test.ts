import assert from "node:assert/strict";
import test from "node:test";
import { advanceAutomaticResearchSequence, automaticResearchProgress, beginAutomaticResearchPlan, beginAutomaticResearchSequence, cancelAutomaticResearchSequence, armAutomaticResearchExport, clearAutomaticResearchExport, getAutomaticResearchExport, saveAutomaticResearchExport, shouldExportCompletedResearchRun, type ResearchOutputDirectory } from "../../../src/features/research-mode/run/automaticResearchExport.ts";

import { createDefaultResearchRunConfig } from "../../../src/features/research-mode/run/researchRunConfig.ts";

const artifact = { filename: "pilot-test.tar", blob: new Blob(["native tar test"]) };
function directoryFixture() {
  let data: Blob | null = null;
  let closes = 0;
  let aborted = false;
  const directory = {
    name: "engineering",
    async getFileHandle(_name: string, options?: { create?: boolean }) {
      if (!options?.create && !data) throw new DOMException("not found", "NotFoundError");
      return {
        async createWritable() { return {
          async write(blob: Blob) { data = blob; },
          async close() { closes++; },
          async abort() { aborted = true; },
        }; },
        async getFile() { return data!; },
      };
    },
  } as unknown as ResearchOutputDirectory;
  return { directory, getData: () => data, closes: () => closes, aborted: () => aborted };
}
test("only an automatically completed, exportable run is eligible", () => {
  assert.equal(shouldExportCompletedResearchRun("completed", "automatic", true), true);
  for (const state of ["preparing", "connecting", "warming_up", "recording", "cancelled", "invalid"]) {
    assert.equal(shouldExportCompletedResearchRun(state, "automatic", true), false);
  }
  assert.equal(shouldExportCompletedResearchRun("completed", "manual", true), false);
  assert.equal(shouldExportCompletedResearchRun("completed", "automatic", false), false);
});
test("directory permission is held for exactly one run and cleared on completion", () => {
  const { directory } = directoryFixture();
  armAutomaticResearchExport("pilot", directory);
  assert.equal(getAutomaticResearchExport("different"), null);
  assert.equal(getAutomaticResearchExport("pilot"), directory);
  clearAutomaticResearchExport("different");
  assert.equal(getAutomaticResearchExport("pilot"), directory);
  clearAutomaticResearchExport("pilot");
  assert.equal(getAutomaticResearchExport("pilot"), null);
});
test("writes and closes the native artifact, verifies bytes, and refuses overwrite", async () => {
  const fixture = directoryFixture();
  const result = await saveAutomaticResearchExport(fixture.directory, artifact);
  assert.equal(result.filename, artifact.filename);
  assert.equal(result.size, artifact.blob.size);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal(await fixture.getData()!.text(), "native tar test");
  assert.equal(fixture.closes(), 1);
  await assert.rejects(saveAutomaticResearchExport(fixture.directory, artifact), /already exists/);
  assert.equal(fixture.closes(), 1);
  await assert.rejects(saveAutomaticResearchExport(fixture.directory, { ...artifact, filename: "../bad.tar" }), /Invalid/);
});


test("bounded native sequence uses fresh run IDs, fixed duration and one authorized directory", () => {
  const { directory } = directoryFixture();
  const base = createDefaultResearchRunConfig("game");
  const first = beginAutomaticResearchSequence(base, 2, directory);
  try {
    assert.notEqual(first.runId, base.runId);
    assert.equal(first.audioMuted, true);
    assert.equal(first.warmupDurationMs, 15000);
    assert.equal(first.recordingDurationMs, 60000);
    assert.deepEqual(automaticResearchProgress(first.runId), { current: 1, total: 2 });
    assert.equal(getAutomaticResearchExport(first.runId), directory);
    assert.equal(advanceAutomaticResearchSequence("foreign", true), null);
    const second = advanceAutomaticResearchSequence(first.runId, true);
    assert.ok(second);
    assert.notEqual(first.runId, second.runId);
    assert.equal(getAutomaticResearchExport(first.runId), null);
    assert.equal(getAutomaticResearchExport(second.runId), directory);
    assert.deepEqual(automaticResearchProgress(second.runId), { current: 2, total: 2 });
    assert.equal(advanceAutomaticResearchSequence(second.runId, true), null);
    assert.equal(getAutomaticResearchExport(second.runId), null);
  } finally { cancelAutomaticResearchSequence(first.runId); }
});

test("failed release or cancelled capture stops sequence without another run", () => {
  const { directory } = directoryFixture();
  const base = createDefaultResearchRunConfig("game");
  const first = beginAutomaticResearchSequence(base, 3, directory);
  assert.equal(advanceAutomaticResearchSequence(first.runId, false), null);
  assert.equal(automaticResearchProgress(first.runId), null);
  const next = beginAutomaticResearchSequence(base, 2, directory);
  cancelAutomaticResearchSequence(next.runId);
  assert.equal(advanceAutomaticResearchSequence(next.runId, true), null);
  assert.throws(() => beginAutomaticResearchSequence(base, 0, directory), /1–8/);
  assert.throws(() => beginAutomaticResearchSequence(base, 9, directory), /1–8/);
});

test("mixed plan selects the correct independent actuator in order", () => {
  const {directory}=directoryFixture();
  const first=beginAutomaticResearchPlan(createDefaultResearchRunConfig("game"),[
    {condition:"normal_playback",repetition:1,phase:"healthy",presentationHoldMs:0},
    {condition:"client_delay_before_draw",repetition:1,phase:"degraded",presentationHoldMs:80},
  ],directory);
  assert.equal(first.phase,"healthy");assert.equal(first.nativePresentationHoldMs,0);
  const second=advanceAutomaticResearchSequence(first.runId,true);
  assert.ok(second);assert.equal(second.phase,"degraded");assert.equal(second.nativePresentationHoldMs,80);
  assert.notEqual(first.runId,second.runId);assert.equal(advanceAutomaticResearchSequence(second.runId,true),null);
  assert.throws(()=>beginAutomaticResearchPlan(createDefaultResearchRunConfig("game"),[
    {condition:"fixed_relay_delay",repetition:1,phase:"degraded",presentationHoldMs:80},
  ],directory),/unsupported/);
});
