#!/usr/bin/env node
import protocol from "../../../research/config/protocol.json" with { type: "json" };
// Drive the existing production research player; never implement a second collector.
import { nativeCsvRows, verifyNativeClock, verifyNativeTelemetry } from "../../../research/shared/runtime/verifyNativeTelemetry.mjs";
import assert from "node:assert/strict";
import { scoringInputs } from "../../../research/shared/runtime/scoringInputs.mjs";
import { strictNativeJson } from "../../../research/shared/runtime/strictNativeJson.mjs";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const WARMUP_MS = protocol.warmupMs;
const RECORDING_MS = protocol.recordingMs;
const REQUIRED_FILES = ["bundle-manifest.json", "run-metadata.json",
  "stream-telemetry.csv", "engine-telemetry.csv", "stream-events.csv", "summary.json"];
const PROFILES = { balanced: "Balanced", performance: "Performance", quality: "Quality" };
const ID = /^[A-Za-z0-9_-]{1,100}$/;

export function parseRunOptions(args) {
  const { values } = parseArgs({ args, allowPositionals: false, strict: true, options: {
    url: { type: "string" }, game: { type: "string" }, profile: { type: "string" },
    output: { type: "string" }, "storage-state": { type: "string" }, channel: { type: "string" }, "allow-local-network": { type: "boolean", default: false },
    execute: { type: "boolean", default: false }, "prepare-session": { type: "boolean", default: false }, "pair-local": { type: "boolean", default: false }, headed: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  } });
  if (values.help) return { help: true };
  assert(values.url && values.game, "--url and --game are required");
  assert(!values["pair-local"] || values["prepare-session"], "--pair-local is only for explicit session preparation");
  if (values["prepare-session"]) {
    assert(values["storage-state"] && !values.execute && !values.output && !values.profile,
      "--prepare-session requires --storage-state, not --execute, --output or --profile");
  } else {
    assert(values.profile && values.output, "--profile and --output are required");
  }
  const url = new URL(values.url);
  assert(["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && (url.pathname === "/" || url.pathname === ""),
    "--url must be an HTTP(S) app origin, without credentials, path, query or fragment");
  assert(ID.test(values.game), "--game must be a valid game ID");
  assert(!values.channel || values.channel === "chrome", "--channel must be chrome or omitted");
  if (!values["prepare-session"]) assert(Object.hasOwn(PROFILES, values.profile), "--profile must be balanced, performance or quality");
  return { origin: url.origin, game: values.game, profile: values.profile,
    output: values.output ? path.resolve(values.output) : undefined, execute: values.execute, headed: values.headed,
    prepareSession: values["prepare-session"], pairLocal: values["pair-local"],
    channel: values.channel, allowLocalNetwork: values["allow-local-network"], storageState: values["storage-state"] ? path.resolve(values["storage-state"]) : undefined };
}

function outputPlan(options, attemptId) {
  return { attemptId, condition: "normal_playback", role: "engineering_validation",
    game: options.game, profile: options.profile, browser: options.headed ? "headed" : "headless",
    browserChannel: options.channel || "playwright-bundled-chromium", localNetworkPermission: Boolean(options.allowLocalNetwork),
    warmupMs: WARMUP_MS, recordingMs: RECORDING_MS, output: options.output,
    execute: options.execute, scientificAcceptance: "not_assessed" };
}

// Use the same normalized key exclusions as the v2 analyzer. Never echo
// private keys or values into diagnostics.
const privateFields = new Set(["absolutepath", "enginetoken", "hostname", "peerid",
  "rawpeerid", "shareurl", "username"]);

function verifyPrivacy(record, includeNotes = false) {
  const pending = [record];
  while (pending.length) {
    for (const [key, value] of Object.entries(pending.pop())) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      assert(!privateFields.has(normalized) && !(includeNotes && normalized === "notes"),
        "Private field in native export");
      if (value !== null && typeof value === "object") pending.push(value);
    }
  }
}

// Fail at the native receipt boundary for the same core envelope defects
// rejected by fixed-run ingestion. Older non-native engineering readers are
// unchanged; this is not a substitute for the analyzer's full validation.
function validateStrictEnvelope(manifest, metadata, summary, { requireGameRss = false } = {}) {
  assert(!Object.hasOwn(manifest, "privateHealthyAcquisition"), "Private acquisition is not eligible");
  // validateExport already requires all three named sources to be supported.
  assert.equal(Object.keys(manifest.telemetrySources).length, 3, "Unexpected telemetry source");
  // The sanitized v2 envelope includes all three JSON documents, not
  // just run metadata. Reject the same private keys as the analyzer.
  verifyPrivacy(manifest, true);
  verifyPrivacy(metadata, true);
  verifyPrivacy(summary, true);
  assert.equal(metadata.schemaVersion, 1, "Missing run metadata schema");
  assert.equal(summary.schemaVersion, 2, "Missing summary schema");
  for (const key of ["fps","bitrateKbps"]) {
    const value = metadata.streamProfile[key];
    assert(value === null || (Number.isFinite(value) && value >= 0), "Invalid stream profile metadata");
  }
  assert(Array.isArray(manifest.files), "Missing manifest file declarations");
  const entries = new Map();
  for (const entry of manifest.files) {
    assert(entry && typeof entry.name === "string" && !entries.has(entry.name) &&
      typeof entry.required === "boolean" && typeof entry.mediaType === "string" &&
      entry.mediaType.trim(), "Invalid manifest file declaration");
    entries.set(entry.name, entry);
    if (entry.required) assert(REQUIRED_FILES.includes(entry.name), "Unexpected required bundle member");
  }
  for (const name of REQUIRED_FILES) {
    const entry = entries.get(name);
    assert(entry?.required === true && entry.mediaType === (name.endsWith(".json") ? "application/json" : "text/csv"),
      "Missing required bundle declaration");
  }
  const omitted = manifest.privacy.omittedFields;
  assert(Array.isArray(omitted) && ["absolutePath","engineToken","hostname","rawPeerId","shareUrl","username"].every(key=>omitted.includes(key)),
    "Missing privacy omissions");
  const support = manifest.measurementSupport;
  assert(support && typeof support === "object" && !Array.isArray(support) &&
    Object.values(support).every(state=>["supported","unsupported","unavailable"].includes(state)),
    "Invalid measurement support declarations");
  for (const input of scoringInputs({ requireGameRss })) {
    const key = `${input.source}.${input.sampleField}`;
    // The analyzer permits older absent declarations if all raw samples exist,
    // but an explicit negative declaration invalidates a scoring input.
    assert(!Object.hasOwn(support,key) || support[key] === "supported", "Unavailable scoring declaration: " + key);
  }
  assert(summary.validity?.isValid === true && Array.isArray(summary.validity.reasons) &&
    summary.validity.reasons.length === 0, "Invalid summary validity");
  const counts = summary.validity.sources;
  const sourceNames = ["browserWebrtc","engineRuntime","encoderPipeline"];
  assert(counts && Object.keys(counts).length === sourceNames.length, "Invalid summary source declarations");
  for (const name of sourceNames) {
    const source = counts[name];
    assert(Number.isSafeInteger(source?.sampleCount) && source.sampleCount >= protocol.minimumRunSamples &&
      source.availableSampleCount === source.sampleCount, "Invalid declared source counts");
  }
  return counts;
}

export function validateExport({ manifest, metadata, summary, events, expected }) {
  assert.equal(manifest.bundleType, "pixelated_research_run");
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.runId, expected.runId);
  // New independent runs use runId for the retained v2 manifest field.
  // The old attempt ID remains readable in previously recorded engineering bundles.
  assert(manifest.comparisonCaseId === expected.runId || manifest.comparisonCaseId === expected.attemptId, "Manifest identity mismatch");
  assert.equal(manifest.phase, expected.phase || "healthy");
  assert.equal(manifest.privacy?.sanitized, true);
  assert.equal(metadata.runId, expected.runId);
  assert.equal(metadata.game?.id, expected.game);
  assert.equal(metadata.streamProfile?.id, expected.profile);
  assert.equal(metadata.playerMode, "host");
  assert.equal(metadata.scenario, "localhost");
  assert.equal(metadata.runConfiguration?.warmupDurationMs, WARMUP_MS);
  assert.equal(metadata.runConfiguration?.recordingDurationMs, RECORDING_MS);
  if (metadata.runConfiguration?.interventionLabel !== undefined) {
    assert.equal(metadata.runConfiguration.interventionLabel, "none");
  }
  assert.equal(metadata.runConfiguration?.phase, expected.phase || "healthy");
  assert.equal(metadata.runConfiguration?.streamProfileId, expected.profile);
  assert(typeof metadata.sessionId === "string" && metadata.sessionId.length > 0);
  assert.equal(summary.runId, expected.runId);
  assert.equal(summary.sessionId, metadata.sessionId);
  assert(Number.isFinite(summary.recording?.durationMs) && summary.recording.durationMs >= 58_000 &&
    summary.recording.durationMs <= 62_000, "Native recording duration outside 60s engineering tolerance");
  assert(summary.recording.sampleCount > 0, "No recorded browser samples");
  for (const source of ["browser_webrtc", "engine_runtime", "encoder_pipeline"]) {
    assert.equal(manifest.telemetrySources?.[source], "supported", `Unsupported telemetry source: ${source}`);
  }
  assert.equal(events.split(/\r?\n/, 1)[0], "captured_at,elapsed_ms,run_id,session_id,event,details_json");
  const rawEvents = nativeCsvRows(events, 10000);
  let sourceCounts;
  if (expected.strictNative) {
    sourceCounts = validateStrictEnvelope(manifest, metadata, summary, expected);
    verifyNativeClock(rawEvents, { allowEqual: true, relativeTolerance: 1e-6 });
    assert(rawEvents.every(row => row.run_id === expected.runId), "Foreign event run");
    for (const row of rawEvents) {
      if (!row.details_json.trim()) continue;
      const details = strictNativeJson(row.details_json);
      assert(details && typeof details === "object" && !Array.isArray(details), "Invalid event details");
      verifyPrivacy(details);
    }
  }
  const rows = rawEvents.map(row => ({
    capturedAt: row.captured_at, elapsed: row.elapsed_ms ? Number(row.elapsed_ms) : NaN,
    runId: row.run_id, sessionId: row.session_id, name: row.event, details: row.details_json,
  }));
  const one = name => {
    const matches = rows.filter(row => row.name === name);
    assert.equal(matches.length, 1, `Expected one ${name} event`);
    const row = matches[0];
    assert.equal(row.runId, expected.runId);
    assert.equal(row.sessionId, metadata.sessionId);
    assert(Number.isFinite(row.elapsed) && Number.isFinite(Date.parse(row.capturedAt)));
    return row.elapsed;
  };
  const first = one("first_non_black_frame");
  const warmup = one("research_warmup_started");
  const start = one("research_recording_started");
  const end = one("research_recording_completed");
  assert(first <= warmup && warmup <= start && start <= end, "Event order invalid");
  assert(start - warmup >= (expected.strictNative ? WARMUP_MS : 14_900) && start - warmup <= (expected.strictNative ? 16_500 : 17_000), "Warm-up timing invalid");
  assert(end - start >= (expected.strictNative ? RECORDING_MS : 59_900) && end - start <= RECORDING_MS + protocol.maximumFinalizeDelayMs, "Recording timing invalid");
  if (expected.strictNative) {
    assert(metadata.runConfiguration.audioMuted === true && metadata.runConfiguration.audioVolume === 0,
      "Native playback must be muted");
    const details = name => {
      const raw = rows.find(row => row.name === name).details;
      const value = strictNativeJson(raw);
      // Recording boundary details are deliberately flat.
      assert(value && typeof value === "object" && !Array.isArray(value) &&
        Object.values(value).every(item => item === null || typeof item !== "object"),
        "Ambiguous recording details");
      return value;
    };
    assert.equal(details("research_warmup_started").durationMs, WARMUP_MS);
    assert.equal(details("research_recording_started").durationMs, RECORDING_MS);
    const completion = details("research_recording_completed");
    assert.equal(completion.completionKind, "automatic");
    // Older exports omit counts. Compute counts are poll pairs, not CSV rows.
    if (Object.hasOwn(completion, "sampleCount")) {
      assert.equal(completion.sampleCount, summary.recording.sampleCount, "Completion browser count mismatch");
    }
    if (Object.hasOwn(completion, "computeSampleCount")) {
      assert.equal(completion.computeSampleCount, sourceCounts.engineRuntime.sampleCount, "Completion compute count mismatch");
    }
    assert(!rows.some(row => row.name === "engine_error"), "Engine failure during capture");
    const wall = name => Date.parse(rows.find(row => row.name === name).capturedAt);
    const warmupMs = wall("research_recording_started") - wall("research_warmup_started");
    const recordingMs = wall("research_recording_completed") - wall("research_recording_started");
    assert(warmupMs >= WARMUP_MS && warmupMs <= 16500 && recordingMs >= RECORDING_MS && recordingMs <= RECORDING_MS + protocol.maximumFinalizeDelayMs,
      "Invalid native wall-clock duration");
    // Preliminary setup events may precede the recorded session. Once it
    // starts, the analyzer requires an uninterrupted suffix for that session.
    const firstSessionEvent = rows.findIndex(row => row.sessionId === metadata.sessionId);
    assert(firstSessionEvent >= 0 && rows.slice(firstSessionEvent).every(
      row => row.sessionId === metadata.sessionId
    ), "Event stream switched away from the recorded session");
    assert.equal(summary.eventCount, rows.length - firstSessionEvent, "Summary event count mismatch");
    assert.equal(summary.validity?.isValid,true,"Producer capture invalid");
  }
  assert(!rows.some(row => ["research_run_cancelled", "research_run_invalidated", "connection_failed",
    "connection_disconnected"].includes(row.name)), "Run has invalidation or disconnect evidence");
  return { runId: expected.runId, sessionId: metadata.sessionId, sampleCount: summary.recording.sampleCount,
    ...(expected.strictNative ? {recordingStart:Date.parse(rows.find(row=>row.name==="research_recording_started").capturedAt),
      summaryDurationMs:summary.recording.durationMs,sourceCounts} : {}),
    durationMs: end - start, sourceSupport: manifest.telemetrySources };
}

async function readStableArchive(filename, maximumBytes = 128 * 1024 * 1024) {
  // A receipt identifies bytes in a regular owned archive, never a symlink or
  // a special file. Read from one descriptor, and ensure the pathname still
  // identifies that same file rather than a concurrent replacement.
  // Open first: a pre-open pathname check is inherently racy. The
  // non-follow/nonblocking flags protect this open where supported.
  const handle = await fs.open(filename, fsConstants.O_RDONLY |
    (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const file = await handle.stat();
    assert(file.isFile() && file.size > 0 && file.size <= maximumBytes, "Invalid TAR size");
    const initial = await fs.lstat(filename);
    assert(initial.isFile() && file.dev === initial.dev && file.ino === initial.ino &&
      file.size === initial.size && file.mtimeMs === initial.mtimeMs && file.ctimeMs === initial.ctimeMs,
      "TAR changed before snapshot read");
    const snapshot = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < snapshot.length) {
      const { bytesRead } = await handle.read(snapshot, offset, snapshot.length - offset, offset);
      assert(bytesRead > 0, "TAR changed during snapshot read");
      offset += bytesRead;
    }
    const after = await handle.stat();
    const named = await fs.lstat(filename);
    assert(after.size === file.size && after.mtimeMs === file.mtimeMs && after.ctimeMs === file.ctimeMs &&
      named.isFile() && named.dev === file.dev && named.ino === file.ino &&
      named.size === file.size && named.mtimeMs === file.mtimeMs && named.ctimeMs === file.ctimeMs,
      "TAR changed during snapshot read");
    return snapshot;
  } finally { await handle.close(); }
}

export async function nativeArchiveSha256(filename) {
  return createHash("sha256").update(await readStableArchive(filename)).digest("hex");
}
export async function readNativeReceipt(filename) {
  const bytes = await readStableArchive(filename, 64 * 1024);
  return strictNativeJson(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
}

export async function inspectTar(filename, expected) {
  // All member validation and the final hash consume these exact bytes.
  const snapshot = await readStableArchive(filename);
  // List/read only from stdin; never extract arbitrary paths to disk.
  const tar = (args) => execFileSync("tar", args, { input: snapshot, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const files = tar(["-tf", "-"]).trimEnd().split("\n");
  assert(new Set(files).size === files.length, "Duplicate TAR members");
  assert(files.every(name => /^[A-Za-z0-9_.-]+$/.test(name) && ![".", ".."].includes(name)), "Invalid TAR member path");
  for (const name of REQUIRED_FILES) assert(files.includes(name), `Missing native TAR member: ${name}`);
  const read = name => tar(["-xOf", "-", name]);
  const browser = read("stream-telemetry.csv");
  const engine = read("engine-telemetry.csv");
  assert([browser,engine].every(text => text.trimEnd().includes("\n")), "No telemetry rows");
  const parse = expected.strictNative ? strictNativeJson : JSON.parse;
  const receipt = validateExport({ manifest: parse(read("bundle-manifest.json")),
    metadata: parse(read("run-metadata.json")), summary: parse(read("summary.json")),
    events: read("stream-events.csv"), expected });
  if (expected.strictNative) verifyNativeTelemetry(browser, engine, { ...receipt, game:expected.game }, expected);
  return { ...receipt, sha256: createHash("sha256").update(snapshot).digest("hex") };
}

// One-time, explicit interactive pairing through the normal app. No password or
// token is read from another browser or printed. The private storage-state file
// is user-provided, exclusive, and never part of an exported capture bundle.
export async function prepareSession(options) {
  assert(options.prepareSession && options.storageState, "Explicit prepare-session mode required");
  const { chromium } = await import("playwright");
  let pairToken;
  if (options.pairLocal) {
    assert([protocol.origins.hosted, protocol.origins.localPreview, protocol.origins.localhostAlias].includes(options.origin),
      "Automatic local pairing is restricted to the official app or local development origin");
    pairToken = process.env.PIXELATED_PAIRING_TOKEN;
    delete process.env.PIXELATED_PAIRING_TOKEN;
    assert(pairToken && /^[A-Za-z0-9_-]{16,128}$/.test(pairToken), "Provide the current desktop host-local pairing token through PIXELATED_PAIRING_TOKEN");
  }
  const parent = await fs.stat(path.dirname(options.storageState));
  assert(parent.isDirectory(), "Storage-state parent directory does not exist");
  // Check existing destination before opening a browser; wx below closes race.
  try { await fs.lstat(options.storageState); throw new Error("Storage-state file already exists"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const browser = await chromium.launch({ headless: Boolean(options.pairLocal && !options.headed), ...(options.channel ? { channel: options.channel } : {}) });
  const close = () => { void browser.close().catch(() => {}); };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  try {
    const context = await browser.newContext();
    if (options.allowLocalNetwork) {
      assert([protocol.origins.hosted, protocol.origins.localPreview, protocol.origins.localhostAlias].includes(options.origin), "Local-network access must be scoped to Pixelated");
      await context.grantPermissions(["local-network-access"], { origin: options.origin });
    }
    const page = await context.newPage();
    const setupPath = `/research/games/${options.game}/setup`;
    await page.goto(options.origin + setupPath, { waitUntil: "domcontentloaded" });
    if (pairToken) {
      await page.waitForURL(url => url.origin === options.origin && url.pathname === "/engine", { timeout: 30_000 });
      await page.getByLabel("Engine URL", { exact: true }).fill("http://127.0.0.1:8080");
      await page.getByPlaceholder("Desktop app token", { exact: true }).fill(pairToken);
      pairToken = undefined;
      await page.getByRole("button", { name: "Pair", exact: true }).click();
      // Some deployment versions remain on the pairing page after success.
      // Recognize only the normal connection status, never fabricate local state.
      const setup = page.getByRole("button", { name: "Open research player", exact: true });
      const connected = page.getByText("The desktop engine is connected.", { exact: true });
      try {
        await setup.or(connected).waitFor({ timeout: 25_000 });
      } catch {
        const localFailure = await page.getByText(/Could not reach the local engine|browser could not reach Pixelated Desktop/i).first().isVisible().catch(() => false);
        const rejected = await page.getByText(/token.*rejected|invalid.*token|unauthorized|invalid credential/i).first().isVisible().catch(() => false);
        throw new Error(localFailure ? "Pairing blocked: browser cannot reach the local engine; check browser local-network permission." :
          rejected ? "Pairing blocked: the engine rejected the local token." : "Pairing did not reach the normal connected state; check the visible browser's permission or login prompt.");
      }
      if (!(await setup.isVisible())) {
        const continueButton = page.getByRole("button", { name: "Continue", exact: true });
        if (await continueButton.isVisible()) await continueButton.click();
        else await page.goto(options.origin + setupPath, { waitUntil: "domcontentloaded" });
      }
    }
    // The normal engine guard redirects to /engine when unpaired. User completes
    // that existing workflow, then returns to setup. Don't click Open research player.
    console.log("Complete the standard Pixelated login/pairing in the opened browser, then return to the research setup page. No game will start.");
    await page.getByRole("button", { name: "Open research player", exact: true }).waitFor({ timeout: 300_000 });
    assert.equal(new URL(page.url()).origin, options.origin);
    assert.equal(new URL(page.url()).pathname, setupPath);
    const state = await context.storageState();
    await fs.writeFile(options.storageState, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    return { sessionPrepared: true, browserVersion: browser.version(), captureStarted: false };
  } finally {
    process.removeListener("SIGINT", close);
    process.removeListener("SIGTERM", close);
    await browser.close();
  }
}

export async function acquire(options, attemptId = `automation-${randomUUID()}`) {
  const plan = outputPlan(options, attemptId);
  assert(!options.prepareSession, "Session preparation is not an acquisition");
  if (!options.execute) return plan; // No browser or filesystem writes on dry run.
  await fs.mkdir(options.output, { mode: 0o700 }); // exclusive: never overwrite an attempt
  const write = (filename, value) => fs.writeFile(path.join(options.output, filename),
    JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  let browser, context, page, runId, result, failure, browserVersion, browserClosed = false;
  let interrupted = false;
  const interrupt = () => { interrupted = true; void browser?.close().catch(() => {}); };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  let stage = "prepare";
  try {
    await write("plan.json", { ...plan, output: undefined, execute: undefined });
    if (options.storageState) assert((await fs.stat(options.storageState)).isFile(), "Storage-state file unavailable");
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: !options.headed, ...(options.channel ? { channel: options.channel } : {}) });
    browserVersion = browser.version();
    assert(!interrupted, "Attempt interrupted");
    context = await browser.newContext({ acceptDownloads: true,
      ...(options.storageState ? { storageState: options.storageState } : {}) });
    if (options.allowLocalNetwork) {
      assert([protocol.origins.hosted, protocol.origins.localPreview, protocol.origins.localhostAlias].includes(options.origin), "Local-network access must be scoped to Pixelated");
      await context.grantPermissions(["local-network-access"], { origin: options.origin });
    }
    page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const setupPath = `/research/games/${options.game}/setup`;
    const playerPath = `/research/play/${options.game}`;
    stage = "setup";
    await page.goto(options.origin + setupPath, { waitUntil: "domcontentloaded" });
    const setupButton = page.getByRole("button", { name: "Open research player", exact: true });
    const connected = page.getByText("The desktop engine is connected.", { exact: true });
    const credentialRejected = page.getByText("The saved engine credential expired or was rejected. Pair again from the desktop app.", { exact: true });
    await setupButton.or(connected).or(credentialRejected).waitFor({ timeout: 20_000 });
    assert(!(await credentialRejected.isVisible()), "Saved engine credential is no longer valid; re-pair with the current desktop engine before starting any run");
    if (!(await setupButton.isVisible())) {
      const continueButton = page.getByRole("button", { name: "Continue", exact: true });
      if (await continueButton.isVisible()) await continueButton.click();
      else await page.goto(options.origin + setupPath, { waitUntil: "domcontentloaded" });
      await setupButton.waitFor();
    }
    assert.equal(new URL(page.url()).origin, options.origin, "Unexpected origin; pairing/sign-in must be prepared");
    assert.equal(new URL(page.url()).pathname, setupPath, "Engine pairing/sign-in or setup unavailable");
    const select = async (label, choice) => {
      await page.getByRole("button", { name: label, exact: true }).click();
      await page.getByRole("button", { name: choice }).click();
    };
    stage = "setup-identity";
    stage = "setup-phase";
    await select("Research run phase", /^Healthy$/);
    stage = "setup-profile";
    await select("Research stream profile", new RegExp(`^${PROFILES[options.profile]} ·`));
    stage = "setup-scenario";
    await select("Research scenario", /^Localhost$/);
    stage = "setup-timing";
    await page.getByLabel("Warm-up seconds", { exact: true }).fill("15");
    await page.getByLabel("Recording seconds", { exact: true }).fill("60");
    runId = await page.getByLabel("Run ID", { exact: true }).inputValue();
    assert(ID.test(runId), "Missing generated run ID");
    stage = "playback";
    await page.getByRole("button", { name: "Open research player", exact: true }).click();
    await page.waitForURL(url => url.origin === options.origin && url.pathname === playerPath);
    // The controller waits for real playback and performs its own warm-up and recording.
    const accepted = page.getByRole("heading", { name: "Capture completed", exact: true });
    const rejected = page.getByRole("heading", { name: "Capture not accepted", exact: true });
    const bootFailure = page.getByText("Stream could not start", { exact: true });
    const verification = page.locator('[aria-label="Human verification"]');
    await accepted.or(rejected).or(bootFailure).or(verification).waitFor({ timeout: 150_000 });
    if (await verification.isVisible()) {
      stage = "human-verification-required";
      throw new Error("Pixelated requires its normal human verification or an already signed-in session");
    }
    if (await bootFailure.isVisible()) {
      const runtime = await page.getByText(/could not switch runtimes|runtime.*match|native runtime/i).first().isVisible().catch(() => false);
      const auth = await page.getByText(/human verification|guest session|sign in/i).first().isVisible().catch(() => false);
      stage = runtime ? "runtime-switch-required" : auth ? "play-authentication-required" : "player-boot-error";
      throw new Error("The native player reported a boot problem");
    }
    stage = "export";
    const downloadButton = page.getByRole("button", { name: "Download TAR", exact: true });
    if (await downloadButton.isEnabled()) {
      const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), downloadButton.click()]);
      await download.saveAs(path.join(options.output, "bundle.tar"));
    }
    assert(await accepted.isVisible(), "Native player rejected capture");
    result = await inspectTar(path.join(options.output, "bundle.tar"),
      { attemptId, runId, game: options.game, profile: options.profile });
  } catch (error) {
    // Do not store arbitrary exception text: browser errors can contain session credentials.
    failure = { stage, error: interrupted ? "interrupted" : error instanceof assert.AssertionError ? "validation_failed" :
      error?.name === "TimeoutError" ? "timeout" : "operation_failed" };
  } finally {
    if (page && !page.isClosed()) {
      // Cancel a still-active run before leaving; never click Retake or rerun a failed attempt.
      const cancel = page.getByRole("button", { name: "Cancel research run", exact: true });
      if (await cancel.isVisible().catch(() => false)) await cancel.click({ timeout: 2_000 }).catch(() => {});
      const library = page.getByRole("button", { name: "Research Library", exact: true });
      if (await library.isVisible().catch(() => false)) await library.click({ timeout: 2_000 }).catch(() => {});
    }
    if (browser) {
      try { await browser.close(); browserClosed = true; } catch { browserClosed = false; }
    }
    // Browser closure isn't proof that the engine or fault state was restored.
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (interrupted) failure ??= { stage, error: "interrupted" };
    await write("receipt.json", { attemptId, runId, browserVersion, status: failure ? "failed" : "export_inspected",
      failure, result, browserClosed, engineRestoration: "not_verified", scientificAcceptance: "not_assessed" });
  }
  if (failure || !browserClosed) throw new Error(`Attempt not qualified: ${failure?.stage || "cleanup"}; see receipt.json`);
  return { ...plan, result, engineRestoration: "not_verified" };
}

const help = "Usage: npm run research:acquire -- --url <app-origin> --game <id> --profile <balanced|performance|quality> --output <new-attempt-dir> [--storage-state <private-file>] [--headed] [--channel chrome] [--allow-local-network] [--execute]\nWithout --execute, only prints the engineering plan; no browser or capture. Normal playback only.\nOne-time pairing: npm run research:acquire -- --prepare-session --url <app-origin> --game <id> --storage-state <private-new-file> [--channel chrome] [--pair-local (token via PIXELATED_PAIRING_TOKEN, no command-line token)]. Keep that credential file outside tracked source, do not share, and remove it when finished.";
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseRunOptions(process.argv.slice(2));
    console.log(options.help ? help : JSON.stringify(options.prepareSession ? await prepareSession(options) : await acquire(options), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
