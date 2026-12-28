import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { acquire, inspectTar, nativeArchiveSha256, parseRunOptions, validateExport } from "./passiveRun.mjs";
import { createResearchRunBundleTar } from "../../../apps/web/src/features/player/research/researchRunBundle.ts";

const args = ["--url", "http://127.0.0.1:5173", "--game", "game", "--profile", "balanced",
  "--output", "local/test-never-acquired"];
const expected = { attemptId: "test-attempt", runId: "test-run", game: "game", profile: "balanced" };
const ts = new Date(0).toISOString();
function fixture() {
  return {
    expected,
    manifest: { bundleType: "pixelated_research_run", schemaVersion: 2,
      runId: expected.runId, comparisonCaseId: expected.attemptId, phase: "healthy",
      privacy: { sanitized: true }, telemetrySources: {
        browser_webrtc: "supported", engine_runtime: "supported", encoder_pipeline: "supported",
      } },
    metadata: { runId: expected.runId, sessionId: "test-session", game: { id: expected.game },
      streamProfile: { id: expected.profile }, playerMode: "host", scenario: "localhost",
      runConfiguration: { warmupDurationMs: 15000, recordingDurationMs: 60000,
        interventionLabel: "none", phase: "healthy", streamProfileId: expected.profile } },
    summary: { runId: expected.runId, sessionId: "test-session",
      recording: { durationMs: 60000, sampleCount: 60 } },
    events: ["captured_at,elapsed_ms,run_id,session_id,event,details_json",
      `${ts},1000,test-run,test-session,first_non_black_frame,`,
      `${ts},1001,test-run,test-session,research_warmup_started,`,
      `${ts},16001,test-run,test-session,research_recording_started,`,
      `${ts},76001,test-run,test-session,research_recording_completed,`,
    ].join("\n"),
  };
}
test("default plan is headless; requires explicit execute and never creates an output", async () => {
  const options = parseRunOptions(args);
  const receipt = await acquire(options, "test-attempt");
  assert.equal(receipt.execute, false);
  assert.equal(receipt.browser, "headless");
  assert.equal(receipt.warmupMs, 15000);
  assert.equal(receipt.recordingMs, 60000);
  assert.equal(receipt.scientificAcceptance, "not_assessed");
  await assert.rejects(fs.stat(options.output), { code: "ENOENT" });
  assert.equal(parseRunOptions([...args, "--headed", "--execute"]).headed, true);
  assert.equal(parseRunOptions([...args, "--channel", "chrome"]).channel, "chrome");
});
test("reject unsafe or incomplete arguments", () => {
  for (const newArgs of [[], [...args, "--condition", "fixed_relay_delay"],
    ["--url", "http://user:pw@localhost", ...args.slice(2)],
    ["--url", "http://localhost/private", ...args.slice(2)],
    [...args.slice(0, 3), "../game", ...args.slice(4)],
    [...args.slice(0, 5), "unknown", ...args.slice(6)]]) {
    assert.throws(() => parseRunOptions(newArgs));
  }
});
test("pairing preparation is explicit and cannot launch acquisition", async () => {
  const options = parseRunOptions(["--prepare-session", "--url", "http://localhost:5173", "--game", "game", "--storage-state", "/private/tmp/private-state.json"]);
  assert.equal(options.prepareSession, true);
  assert.equal(options.execute, false);
  await assert.rejects(acquire(options), /Session preparation is not an acquisition/);
  assert.throws(() => parseRunOptions([...args, "--prepare-session", "--storage-state", "/private/tmp/private-state.json"]));
});
test("validate native metadata, timing, identities and all three telemetry sources", () => {
  const f = fixture();
  assert.equal(validateExport(f).durationMs, 60000);
  for (const mutate of [
    f => { f.metadata.runId = "wrong"; },
    f => { f.manifest.comparisonCaseId = "wrong"; },
    f => { f.manifest.telemetrySources.encoder_pipeline = "unavailable"; },
    f => { f.metadata.runConfiguration.interventionLabel = "other"; },
    f => { f.metadata.scenario = "browser_only_baseline"; },
    f => { f.events = f.events.replace("76001", "46001"); },
    f => { f.events += `\n${ts},40000,test-run,test-session,connection_disconnected,`; },
    f => { f.events = f.events.replace("first_non_black_frame", "other"); },
  ]) {
    const bad = fixture();
    mutate(bad);
    assert.throws(() => validateExport(bad));
  }
});
test("native TAR writer output can be inspected without extracting files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pixelated-acquisition-test-"));
  try {
    const f = fixture();
    const files = [
      ["bundle-manifest.json", JSON.stringify(f.manifest)],
      ["run-metadata.json", JSON.stringify(f.metadata)],
      ["summary.json", JSON.stringify(f.summary)],
      ["stream-events.csv", f.events],
      ["stream-telemetry.csv", "header\nfixture\n"],
      ["engine-telemetry.csv", "header\nfixture\n"],
    ].map(([name, data]) => ({ name, data }));
    const filename = path.join(dir, "fixture.tar");
    const bytes = createResearchRunBundleTar(files);
    await fs.writeFile(filename, bytes);
    assert.equal((await inspectTar(filename, expected)).sha256, createHash("sha256").update(bytes).digest("hex"));
    await fs.writeFile(filename, "");
    await assert.rejects(inspectTar(filename, expected), /Invalid TAR size/);
    await assert.rejects(inspectTar(dir, expected), /Invalid TAR size/);
    await fs.writeFile(filename, createResearchRunBundleTar(files.filter(x => x.name !== "engine-telemetry.csv")));
    await assert.rejects(inspectTar(filename, expected), /Missing native TAR member/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
test("execute refuses an existing destination before starting browser", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pixelated-acquisition-existing-"));
  try {
    await assert.rejects(acquire({ ...parseRunOptions(args), output: dir, execute: true }), { code: "EEXIST" });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});


test("independent acquisition uses generated run ID without legacy manual labels", () => {
  const f = fixture();
  f.manifest.comparisonCaseId = f.expected.runId;
  delete f.metadata.runConfiguration.interventionLabel;
  assert.equal(validateExport(f).runId, f.expected.runId);
});

test("archive hashing verifies the opened descriptor still identifies the named file", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pixelated-acquisition-custody-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "archive.tar");
  const contents = Buffer.from("synthetic archive bytes");
  await fs.writeFile(filename, contents);
  const expectedHash = createHash("sha256").update(contents).digest("hex");
  assert.equal(await nativeArchiveSha256(filename), expectedHash);
  const lstat = fs.lstat.bind(fs);
  let replaced = false;
  t.mock.method(fs, "lstat", async (name, ...args) => {
    if (name === filename && !replaced) {
      replaced = true;
      await fs.rename(filename, path.join(dir, "original.tar"));
      // Identical bytes do not prove that the path still names the opened file.
      await fs.writeFile(filename, contents);
    }
    return lstat(name, ...args);
  });
  await assert.rejects(nativeArchiveSha256(filename), /TAR changed before snapshot read/);
  assert.equal(replaced, true);
  assert.deepEqual(await fs.readFile(filename), contents);
});

test("native archive hashing refuses symlinks and nonregular files", { skip: process.platform === "win32" }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pixelated-acquisition-file-type-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "archive.tar");
  const link = path.join(dir, "link.tar");
  const fifo = path.join(dir, "fifo.tar");
  await fs.writeFile(filename, "fixture");
  await fs.symlink(filename, link);
  await assert.rejects(nativeArchiveSha256(link));
  await assert.rejects(nativeArchiveSha256(dir), /Invalid TAR size/);
  // The receiver must reject a FIFO without waiting for a writer.
  const { execFileSync } = await import("node:child_process");
  execFileSync("mkfifo", [fifo]);
  await assert.rejects(nativeArchiveSha256(fifo), /Invalid TAR size/);
});
