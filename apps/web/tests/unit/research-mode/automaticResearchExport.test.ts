import assert from "node:assert/strict";
import test from "node:test";
import { armAutomaticResearchExport, clearAutomaticResearchExport, getAutomaticResearchExport, saveAutomaticResearchExport, shouldExportCompletedResearchRun, type ResearchOutputDirectory } from "../../../src/features/research-mode/run/automaticResearchExport.ts";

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
