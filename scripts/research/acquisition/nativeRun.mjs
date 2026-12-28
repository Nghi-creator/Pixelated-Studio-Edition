#!/usr/bin/env node
import protocol from "../../../research/config/protocol.json" with { type: "json" };
// Launch native Pixelated automation in the user's ordinary signed-in browser.
// No DevTools, stored credentials, browser-global settings, or synthetic data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { launchNativeRelay } from "../../../research/shared/relay/nativeRelaySidecar.mjs";
import { verifyRelaySelection, verifyRelayWindows } from "../../../research/shared/relay/nativeRelay.mjs";
import { verifyHostPublicationWindows } from "../../../research/cases/host-frame-production/verifyPublication.mjs";
import { verifyCaptureDelayWindows } from "../../../research/cases/capture-pre-encode/verifyDelay.mjs";
export { verifyHostPublicationWindows, verifyCaptureDelayWindows };
import { requireResearchSampler, dockerExecutable, hostEngineStatus, requireIdleEngine } from "../../../research/shared/runtime/engineStatus.mjs";
import { hostCondition, hostImage, verifyHostRuntime } from "../../../research/cases/host-frame-production/runtime.mjs";
import { captureCondition, captureImage, verifyCaptureRuntime } from "../../../research/cases/capture-pre-encode/runtime.mjs";
import { qualificationCases, caseAdapters } from "../../../research/cases/registry.mjs";
import { launchResearchChrome, defaultResearchChromeProfile } from "../../../research/shared/browser/researchChrome.mjs";
import { inspectTar, nativeArchiveSha256 } from "./passiveRun.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const defaultCatalog = path.resolve(repo, "../latency_fingerprinting/src/latency_fingerprinting/config/conditions.json");
const requiredArchiveMembers = new Set(["bundle-manifest.json","run-metadata.json","stream-telemetry.csv","engine-telemetry.csv","stream-events.csv","summary.json"]);
const permittedArchiveMembers = new Set([...requiredArchiveMembers,"browser-baseline.json","performance-network.png"]);

// The native browser emits a flat, uncompressed USTAR archive; reject arbitrary
// uploads, links, extensions, path components, truncation and trailing payloads.
// This does not interpret telemetry values or modify the original archive bytes.
function validateNativeArchive(data) {
  const seen = new Set();
  const metadata = {};
  let offset = 0;
  const octal = (field) => {
    const value = field.toString("ascii").replace(/\0.*$/, "").trim();
    assert(/^[0-7]+$/.test(value), "Invalid TAR numeric field");
    return Number.parseInt(value, 8);
  };
  assert(data.length >= 1024 && data.length % 512 === 0, "Invalid native archive size");
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) {
      assert(data.length - offset >= 1024 && data.subarray(offset).every(byte => byte === 0), "Invalid TAR terminator");
      assert([...requiredArchiveMembers].every(name => seen.has(name)), "Missing native archive member");
      return metadata;
    }
    const name = header.subarray(0, 100).toString("utf8").split("\0")[0];
    assert(permittedArchiveMembers.has(name) && !seen.has(name), "Unexpected native archive member");
    assert(header[156] === 48 && header.subarray(157, 257).every(byte => byte === 0) &&
      header.subarray(257, 263).toString("ascii") === "ustar\0" &&
      header.subarray(345, 500).every(byte => byte === 0), "Invalid native archive entry");
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    assert(checksum === octal(header.subarray(148, 156)), "Invalid native archive checksum");
    const size = octal(header.subarray(124, 136));
    assert(Number.isSafeInteger(size) && size >= 0 && size <= data.length - offset - 512, "Invalid native archive member size");
    const contents = data.subarray(offset + 512, offset + 512 + size);
    if (name.endsWith(".json")) {
      const parsed = JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(contents));
      assert(parsed && typeof parsed === "object" && !Array.isArray(parsed), "Invalid native JSON member");
      if (name === "bundle-manifest.json") metadata.manifest = parsed;
      if (name === "summary.json") metadata.summary = parsed;
    } else if (name.endsWith(".csv")) new TextDecoder("utf-8", {fatal:true}).decode(contents);
    else assert(contents.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])), "Invalid native PNG member");
    seen.add(name);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("Missing native archive terminator");
}

function selectorOptions() {
  const options={encoding:"utf8",timeout:5000};
  const unavailable = reason => qualificationCases.map(condition=>({condition,available:false,reason}));
  try {
    const state=hostEngineStatus();
    if (state.activeSessionId||state.retroarchRunning||state.cameraRunning) return unavailable("The engine must be idle.");
    const actual=execFileSync(dockerExecutable(),["inspect","--format","{{.Image}}","pixelated-node"],options).trim();
    const matches = tag => {
      try {return execFileSync(dockerExecutable(),["image","inspect","--format","{{.Id}}",tag],{...options,stdio:["ignore","pipe","ignore"]}).trim()===actual;}
      catch {return false;}
    };
    if (matches(hostImage)) {
      try {verifyHostRuntime();return qualificationCases.map(condition=>({condition,available:condition===hostCondition,reason:condition===hostCondition?"Isolated host actuator ready.":"Switch to the corresponding research engine first."}));}
      catch {return qualificationCases.map(condition=>({condition,available:false,reason:condition===hostCondition?"Restart the host research engine for a fresh trial.":"Switch to the corresponding engine first."}));}
    }
    if (matches(captureImage)) {
      try {verifyCaptureRuntime();return qualificationCases.map(condition=>({condition,available:condition===captureCondition,reason:condition===captureCondition?"Isolated capture actuator ready.":"Switch to the corresponding research engine first."}));}
      catch {return qualificationCases.map(condition=>({condition,available:false,reason:condition===captureCondition?"Restart the pre-encode research engine for a fresh trial.":"Switch to the corresponding engine first."}));}
    }
    // Do not accept an arbitrary engine or an unverified actuator image.
    if (!matches("pixelated-engine:latest")&&!matches("pixelated-engine:research-cadence-20261224")) return unavailable("An approved baseline engine is required.");
    return qualificationCases.map(condition=>({condition,available:condition!==hostCondition&&condition!==captureCondition,reason:condition===hostCondition?"Start the isolated host-production research image.":condition===captureCondition?"Start the isolated pre-encode research image.":"Baseline engine ready."}));
  } catch {return unavailable("Start and pair the local Pixelated engine.");}
}

const origins = new Set([protocol.origins.hosted, protocol.origins.localPreview, protocol.origins.localhostAlias]);
export function nativePlan(args, catalog) {
  const { values } = parseArgs({ args, options: {
    url: { type: "string", default: protocol.origins.hosted },
    game: { type: "string" }, case: { type: "string" }, cases: { type: "string" }, sweep: { type: "boolean" }, choose: { type: "boolean" },
    repeat: { type: "string", default: "1" }, "reuse-tab": { type: "string" }, qualify: { type: "boolean" }, execute: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) return { help: true };
  assert(/^[A-Za-z0-9_-]{1,100}$/.test(values.game ?? ""), "Supply a valid --game ID");
  assert([values.case,values.cases,values.sweep,values.choose].filter(Boolean).length === 1, "Specify exactly one --case, --cases, --sweep or --choose");
  assert(origins.has(values.url), "Use an approved Pixelated app origin");
  if (values["reuse-tab"] !== undefined) assert(/^[1-9]\d{0,11}$/.test(values["reuse-tab"]), "Invalid Chrome research tab ID");
  const repeat = Number(values.repeat);
  assert(Number.isInteger(repeat) && repeat >= 1 && repeat <= 8, "Repeat must be 1–8");
  assert.equal(catalog.schema_version, "condition-catalog-v1", "Expected canonical condition catalog");
  const ids = catalog.conditions.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length, "Duplicate condition");
  assert(ids.includes("normal_playback"), "Control condition missing");
  if (values.choose) {
    assert(values.url===protocol.origins.localPreview && repeat===1,"Case selector requires the local research preview and one run");
    assert(qualificationCases.every(id=>ids.includes(id)),"Canonical qualification case missing");
    return {selectorOnly:true,execute:Boolean(values.execute),game:values.game,origin:values.url,
      url:new URL(`/research/games/${values.game}/setup`,values.url).href,
      ...(values["reuse-tab"]?{reuseTab:values["reuse-tab"]}:{})};
  }
  const cases = values.sweep ? ids : values.cases ? values.cases.split(",").map(id => id.trim()) : [values.case];
  assert(cases.every(id => ids.includes(id)), "Unknown condition");
  assert.equal(new Set(cases).size,cases.length,"Duplicate case; use --repeat instead");
  const adapters = caseAdapters(values, repeat);
  const unsupported = cases.filter(id => !adapters.has(id));
  if (values.execute) assert.equal(unsupported.length, 0, `Cannot execute: real fault controls are not yet qualified for ${unsupported.join(", ")}`);
  const runs = cases.flatMap(condition => Array.from({length:repeat},(_,index)=>({
    condition, repetition:index+1, ...adapters.get(condition)
  })));
  const target = new URL(`/research/games/${values.game}/setup`, values.url);
  target.searchParams.set("repeat", String(repeat));
  return { cases, repeat, runs, unsupported, execute: Boolean(values.execute), url: target.href, game: values.game, origin: values.url, ...(values.qualify ? { qualificationOnly: true } : {}), ...(values["reuse-tab"] ? {reuseTab:values["reuse-tab"]} : {}) };
}

// The command opens a one-use loopback capability. The browser's real native
// TAR bytes are received into a newly allocated directory; no file picker,
 // browser data access, credentials, or arbitrary destination paths.
export async function serveNativeAcquisition(plan, output, { timeoutMs = 180000 * plan.runs.length, relay, host, capture } = {}) {
  assert.equal(plan.runs[0]?.relayMode, relay?.mode);
  assert.equal(plan.runs[0]?.condition === hostCondition, Boolean(host), "Missing isolated host actuator");
  assert.equal(plan.runs[0]?.condition === captureCondition, Boolean(capture), "Missing isolated capture actuator");
  output = path.resolve(output);
  await fs.mkdir(output, { mode: 0o700 });
  const outputRoot = await fs.realpath(output);
  if(plan.calibration) {
    await fs.writeFile(path.join(outputRoot,"attempt.json"),JSON.stringify({
      calibration:plan.calibration,condition:plan.runs[0].condition,game:plan.game,profile:"balanced",browserMode:"background-headless",
      imageId:execFileSync(dockerExecutable(),["inspect","--format","{{.Image}}","pixelated-node"],{encoding:"utf8",timeout:5000}).trim(),
      startedAt:new Date().toISOString()
    },null,2),{flag:"wx",mode:0o600});
  }
  // The receiver owns every local filename. Neither headers nor archive metadata
  // may choose filesystem destinations. Slot numbers are local sequence state.
  const slot = index => String(index + 1).padStart(2, "0");
  const token = randomBytes(32).toString("hex");
  let accepted = 0;
  let releasedCount = 0;
  let awaitingRelease = null;
  let pendingRecord = null;
  let busy = false;
  let finish;
  let stopped = false;
  const completed = new Promise((resolve, reject) => {
    finish = {
      resolve(value) { stopped = true; resolve(value); },
      reject(error) { stopped = true; reject(error); },
    };
  });
  const names = new Set();
  const sessions = new Set();
  const browserStages=new Set(["play_clicked","backend_session_requested","backend_session_created","start_game_emitted","python_ready","offer_sent","answer_received","remote_track_received","stream_playing","first_non_black_frame","research_warmup_started","research_recording_started","research_recording_completed","research_run_invalidated","engine_error","connection_failed","connection_disconnected"]);
  const reportedStages=new Set();
  const ownedSessions=new Set();
  const ownedRunSessions=new Map();
  const relayStages = new Set(["socket_connected","python_ready","offer_sent","offer_failed",
    "answer_received","answer_failed","candidate_received","relay_failed","relay_armed","socket_disconnected"]);
  const server = http.createServer(async (req, res) => {
    const reply = (status, payload) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(payload)); };
    if (stopped) { reply(409, { error: "Receiver stopped" }); return; }
    if (req.headers.origin !== plan.origin) { reply(403, { error: "Origin not authorized" }); return; }
    res.setHeader("Access-Control-Allow-Origin", plan.origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Research-Run-Id, X-Research-Filename, X-Research-Invalid-Reason, X-Research-Presentation-Witness");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { reply(401, { error: "Unauthorized" }); return; }
    if (req.method === "GET" && req.url === "/ready") { reply(200, { ok: true, repeat: plan.repeat, game: plan.game, runs: plan.runs, relayPort: relay?.port }); return; }
    if(req.method==="POST"&&req.url==="/stage") {
      try {
        let body="";for await(const chunk of req){body+=chunk.toString("utf8");if(body.length>400)throw Error("Bad stage request");}
        const value=JSON.parse(body);
        assert(browserStages.has(value.stage)&&typeof value.runId==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(value.runId));
        assert(typeof value.sessionId==="string"&&/^[A-Za-z0-9_-]{0,100}$/.test(value.sessionId));
        const key=value.runId+":"+value.stage;
        if(!reportedStages.has(key)) {
          assert(reportedStages.size<plan.runs.length*browserStages.size);
          reportedStages.add(key);
          if(value.sessionId&&value.stage==="backend_session_created") {
            ownedSessions.add(value.sessionId);
            ownedRunSessions.set(value.runId,value.sessionId);
          }
          await fs.appendFile(path.join(outputRoot,"browser-stages.jsonl"),JSON.stringify({receivedAt:Date.now(),runId:value.runId,sessionId:value.sessionId,stage:value.stage})+"\n",{mode:0o600});
        }
        reply(200,{ok:true});
        // An explicit failure for the owned, not-yet-recording launch cannot
        // produce a valid capture. Stop promptly rather than wait the full
        // acquisition deadline; the worker still verifies its cleanup.
        if(value.stage==="engine_error" && value.sessionId && ownedRunSessions.get(value.runId)===value.sessionId &&
          reportedStages.has(value.runId+":start_game_emitted") && !reportedStages.has(value.runId+":research_recording_started") &&
          !busy && !awaitingRelease && !names.has(value.runId)) {
          finish.reject(new Error("Engine rejected research startup. Preserved stage trace."));
        }
      }catch{reply(422,{error:"Stage rejected"});}return;
    }
    if (req.method === "POST" && relay && ["/relay-candidate","/relay-arm","/relay-stage"].includes(req.url)) {
      try {
        let body="";for await(const chunk of req){body+=chunk.toString("utf8");if(body.length>2000)throw Error("Bad relay request");}
        const value=JSON.parse(body);
        if (req.url === "/relay-stage") {
          // Keep at most one timestamp per known milestone, even on malformed retries.
          const stage = [...relayStages].find(known => known === value.stage);
          assert(stage && relayStages.delete(stage));
          const trace = JSON.stringify({receivedAt:Date.now(),stage});
          await fs.appendFile(path.join(outputRoot,"relay-stages.jsonl"),trace+"\n",{mode:0o600});
          reply(200,{ok:true});
        } else if(req.url==="/relay-candidate") reply(200,await relay.rewrite(value.candidate,value.sdpMLineIndex) ?? {});
        else {await relay.arm(value);reply(200,{armed:true});}
      } catch {reply(422,{error:"Relay setup rejected"});}
      return;
    }
    if (req.method === "POST" && req.url === "/released") {
      if (!awaitingRelease || req.headers["x-research-run-id"] !== awaitingRelease || busy) { reply(409, { error: "No matching completed run" }); return; }
      busy = true;
      try {
        let payload = "";
        for await (const chunk of req) { payload += chunk.toString("utf8"); if (payload.length > 64) throw new Error("Invalid release proof"); }
        assert(!stopped, "Release after cancellation");
        const proof = JSON.parse(payload);
        if (proof.released !== true) {
          await fs.writeFile(path.join(output,"release-failure.json"), JSON.stringify({ runId: awaitingRelease, released: false }), { flag:"wx", mode:0o600 });
          reply(200, { released: false });
          finish.reject(new Error("TAR saved, but previous engine session release could not be verified."));
          return;
        }
        // The browser's release can arrive much later than the validated upload.
        // Do not issue a released receipt for bytes changed in that interval.
        assert(pendingRecord && await nativeArchiveSha256(path.join(outputRoot,pendingRecord.filename)) === pendingRecord.sha256,
          "Saved native archive changed before release");
        assert(!stopped, "Release after cancellation");
        const receiptFile = path.join(outputRoot, "case-" + slot(releasedCount) + "-receipt.json");
        await fs.writeFile(receiptFile, JSON.stringify({...pendingRecord,released:true},null,2), {flag:"wx",mode:0o600});
        releasedCount++;
        pendingRecord = null;
        awaitingRelease = null;
        reply(200, { released: true });
        if (releasedCount === plan.runs.length) finish.resolve({ accepted, released: releasedCount, output });
      } catch {
        reply(400, { error: "Invalid release proof" });
        finish.reject(new Error("Could not verify engine session release."));
      } finally { busy = false; }
      return;
    }
    if (req.method !== "POST" || !["/tar","/diagnostic"].includes(req.url) || busy || awaitingRelease || accepted >= plan.runs.length) { reply(409, { error: "No active export slot" }); return; }
    const diagnostic = req.url === "/diagnostic";
    const runId = req.headers["x-research-run-id"];
    const filename = req.headers["x-research-filename"];
    if (typeof runId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(runId) ||
      typeof filename !== "string" || filename.length > 255 || !/^pixelated-research-bundle-[A-Za-z0-9._-]+\.tar$/.test(filename) || names.has(runId) ||
      req.headers["content-type"] !== "application/x-tar") {
      reply(400, { error: "Invalid run identity or artifact" }); return;
    }
    busy = true;
    let bytes = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 16 * 1024 * 1024) throw new Error("TAR exceeds size limit");
        chunks.push(chunk);
      }
      assert(!stopped, "Upload after cancellation");
      const data = Buffer.concat(chunks);
      const storedName = (diagnostic ? "invalid-" : "") + "pixelated-research-bundle-" + slot(accepted) + ".tar";
      const file = path.join(outputRoot, storedName);
      const { manifest, summary: archiveSummary } = validateNativeArchive(data);
      assert(manifest.bundleType === "pixelated_research_run" && manifest.schemaVersion === 2 &&
        manifest.runId === runId && archiveSummary.runId === manifest.runId, "Archive identity mismatch");
      await fs.writeFile(file, data, { flag:"wx", mode:0o600 });
      const proof = relay && await relay.witness().catch(()=>null);
      if (proof) await fs.writeFile(path.join(outputRoot,"relay-witness.json"),
        JSON.stringify({runId:manifest.runId,proof},null,2), {flag:"wx",mode:0o600});
      if (diagnostic) {
        const reason = String(req.headers["x-research-invalid-reason"] || "Capture rejected").slice(0,300).replace(/[\u0000-\u001f\u007f]/g," ");
        const digest = createHash("sha256").update(data).digest("hex");
        // The complete original diagnostics remain in summary.json and
        // stream-events.csv inside the TAR. Do not persist arbitrary HTTP
        // header text as a second, potentially contradictory evidence record.
        await fs.writeFile(path.join(outputRoot, "rejection.json"), JSON.stringify({
          runId: manifest.runId, status: "capture_rejected", filename: storedName, sha256: digest,
          reason: "See summary.json and stream-events.csv inside the archive."
        }, null, 2), { flag:"wx", mode:0o600 });
        reply(200, { filename: storedName, size: bytes, folder: path.basename(output), sha256: digest });
        finish.reject(new Error(`Capture rejected: ${reason}. Diagnostic retained.`));
        return;
      }
      const expectedRun = plan.runs[accepted];
      if (expectedRun.presentationHoldMs !== undefined) {
        const witness = JSON.parse(String(req.headers["x-research-presentation-witness"] || "null"));
        assert(witness && witness.holdMs === expectedRun.presentationHoldMs && witness.failed === false &&
          Array.isArray(witness.windowFrames) && witness.windowFrames.length === protocol.recordingMs / protocol.windowMs &&
          witness.windowFrames.every(n => Number.isSafeInteger(n) && n >= 100 && n <= 1000) &&
          Number.isFinite(witness.shortestWaitMs) && witness.shortestWaitMs >= expectedRun.presentationHoldMs &&
          Number.isFinite(witness.longestWaitMs) && witness.longestWaitMs >= witness.shortestWaitMs && witness.longestWaitMs <= 250, "Presentation witness failed");
        const witnessFile = path.join(outputRoot, "case-" + slot(accepted) + "-physical-witness.json");
        await fs.writeFile(witnessFile, JSON.stringify({
          condition: expectedRun.condition, qualificationOnly: !!plan.qualificationOnly, runId: manifest.runId, holdMs: expectedRun.presentationHoldMs,
          failed: false, windowFrames: witness.windowFrames.map(n => Number(n)),
          shortestWaitMs: Number(witness.shortestWaitMs), longestWaitMs: Number(witness.longestWaitMs)
        }, null, 2), { flag:"wx", mode:0o600 });
      }
      const result = await inspectTar(file, { attemptId: runId, runId, game: plan.game, profile: "balanced",
        phase: expectedRun.phase, strictNative:true, requireGameRss:true });
      const digest = createHash("sha256").update(data).digest("hex");
      if (relay) {
        verifyRelaySelection(proof, relay);
        const windows = verifyRelayWindows(proof, result.recordingStart);
        await fs.writeFile(path.join(outputRoot,"relay-windows.json"),
          JSON.stringify({runId:manifest.runId,sessionId:result.sessionId,windows},null,2), {flag:"wx",mode:0o600});
      }
      if (host) {
        const evidence = await host.witness(result.sessionId,result.recordingStart);
        await fs.writeFile(path.join(outputRoot,"host-publication.csv"),evidence.csv,{flag:"wx",mode:0o600});
        await fs.writeFile(path.join(outputRoot,"host-publication-windows.json"),
          JSON.stringify({runId:manifest.runId,sessionId:result.sessionId,imageId:evidence.imageId,windows:evidence.windows},null,2),{flag:"wx",mode:0o600});
      }
      if (capture) {
        const evidence=await capture.witness(result.sessionId,result.recordingStart);
        await fs.writeFile(path.join(outputRoot,"capture-delay.csv"),evidence.csv,{flag:"wx",mode:0o600});
        await fs.writeFile(path.join(outputRoot,"capture-delay-windows.json"),JSON.stringify({
          runId:manifest.runId,sessionId:result.sessionId,imageId:evidence.imageId,windows:evidence.windows
        },null,2),{flag:"wx",mode:0o600});
      }
      assert(!stopped, "Cancelled during validation");
      assert.equal(result.sha256, digest);
      assert(!sessions.has(result.sessionId), "Engine session identity reused across cases");
      sessions.add(result.sessionId); names.add(runId); accepted++; awaitingRelease = runId;
      pendingRecord = {runId:manifest.runId, sessionId:result.sessionId, condition:expectedRun.condition, repetition:expectedRun.repetition, qualificationOnly: !!plan.qualificationOnly, ...(plan.calibration?{calibration:plan.calibration}:{}), filename:storedName, sha256:digest};
      const summary = { filename:storedName, size: bytes, folder: path.basename(output), sha256: digest };
      console.log(`Verified native TAR ${accepted}/${plan.runs.length}: ${path.relative(repo, file)}`);
      reply(200, summary);
      // The terminal remains active until the app proves the old engine session ended.
    } catch {
      reply(422, { error: "Native TAR did not validate; sequence stopped" });
      finish.reject(new Error("Native TAR did not validate. Preserved attempted output."));
    } finally { busy = false; }
  });
  await new Promise((resolve, reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const abort = message => {
    if (stopped) return;
    finish.reject(new Error(message));
    // server.close() by itself leaves stalled request bodies alive until the
    // HTTP idle timeout, keeping the worker lease and profile lock occupied.
    server.closeAllConnections();
  };
  const timeout = setTimeout(()=>abort("No verified export before the acquisition deadline."),timeoutMs);
  completed.finally(()=>{clearTimeout(timeout);server.close();}).catch(()=>{});
  const target = new URL(plan.url);
  target.hash = "native=" + server.address().port + "." + token;
  return { launchUrl: target.href, completed, ownedSessions, close: () => abort("Acquisition cancelled") };
}

// One-use localhost picker: this endpoint accepts only an authenticated,
 // explicitly selected catalogue ID; it never accepts a shell command or URL.
export async function serveNativeCasePicker(plan,{available=selectorOptions,prepare,timeoutMs=600000}={}) {
  assert(plan.selectorOnly && plan.origin===protocol.origins.localPreview,"Local selector only");
  assert(typeof prepare==="function","Selector requires an actuator preparer");
  const token=randomBytes(32).toString("hex");
  let busy=false,chosen=false,finish;
  const completed=new Promise((resolve,reject)=>{finish={resolve,reject};});
  const server=http.createServer(async(req,res)=>{
    const reply=(code,payload)=>{res.writeHead(code,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(payload));};
    if(req.headers.origin!==plan.origin){reply(403,{error:"Origin not authorized"});return;}
    res.setHeader("Access-Control-Allow-Origin",plan.origin);
    res.setHeader("Vary","Origin");
    res.setHeader("Access-Control-Allow-Methods","GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network","true");
    if(req.method==="OPTIONS"){reply(204,{});return;}
    if(req.headers.authorization!==`Bearer ${token}`){reply(401,{error:"Unauthorized"});return;}
    if(req.method==="GET"&&req.url==="/cases"&&!chosen){reply(200,{game:plan.game,cases:available()});return;}
    if(req.method!=="POST"||req.url!=="/select"||chosen||busy){reply(409,{error:"No available selection"});return;}
    busy=true;
    try {
      let raw="";for await(const chunk of req){raw+=chunk.toString("utf8");assert(raw.length<=256,"Selection too large");}
      const body=JSON.parse(raw);
      assert(body&&Object.keys(body).length===1&&qualificationCases.includes(body.condition),"Unknown case");
      assert(available().some(x=>x.condition===body.condition&&x.available),"Selected actuator is unavailable");
      const next=await prepare(body.condition);
      chosen=true;reply(200,{launchUrl:next.launchUrl});
      finish.resolve(next);
    } catch{reply(422,{error:"Cannot prepare selected case. Check actuator and engine readiness."});}
    finally{busy=false;}
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const timer=setTimeout(()=>finish.reject(Error("No case selected before the deadline.")),timeoutMs);
  completed.finally(()=>{clearTimeout(timer);server.close();}).catch(()=>{});
  const target=new URL(plan.url);target.hash="picker="+server.address().port+"."+token;
  return {launchUrl:target.href,completed,close:()=>finish.reject(Error("Selection cancelled"))};
}

// Use an explicitly selected research tab only. Apple Events supplies the URL
// as an argument rather than interpolating browser-controlled data into code.
function openNativeResearch(plan, launchUrl) {
  if (!plan.reuseTab) {
    execFileSync("open", ["-a", "Google Chrome", launchUrl]);
    return;
  }
  const script = `on run argv
    set wantedId to item 1 of argv
    set wantedPrefix to item 2 of argv
    set destinationUrl to item 3 of argv
    tell application "Google Chrome"
      repeat with w in windows
        repeat with t in tabs of w
          if (id of t as text) is wantedId then
            if URL of t starts with wantedPrefix then
              set index of w to 1
              activate
              set URL of t to destinationUrl
              return "reused"
            else
              error "Selected tab is not a Pixelated research tab"
            end if
          end if
        end repeat
      end repeat
    end tell
    error "Selected research tab no longer exists"
  end run`;
  const result = execFileSync("osascript", ["-e", script, plan.reuseTab, plan.origin + "/research/", launchUrl],
    {encoding:"utf8",timeout:20000}).trim();
  assert.equal(result,"reused","Unable to reuse selected research tab");
}

async function prepareNativeRun(plan, outputRoot=path.join(repo,"local","acquisitions")) {
  await fs.mkdir(outputRoot,{recursive:true,mode:0o700});
  const output=path.join(outputRoot,"native-"+new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomBytes(4).toString("hex"));
  const host=plan.runs[0].condition===hostCondition?verifyHostRuntime():undefined;
  const capture=plan.runs[0].condition===captureCondition?verifyCaptureRuntime():undefined;
  const mode=plan.runs[0].relayMode;
  const relay=mode?await launchNativeRelay(mode, path.dirname(outputRoot)):undefined;
  let session;
  try {
    session=await serveNativeAcquisition(plan,output,{relay,host,capture,...(relay||host||capture?{timeoutMs:240000}:{})});
    return {...session,output,relay,close:()=>{session.close();relay?.close();}};
  } catch(error){relay?.close();throw error;}
}
async function awaitNativeRun(session) {
  try {console.log("Waiting for the native browser to capture and save. Output: "+path.relative(repo,session.output));console.log(JSON.stringify(await session.completed));}
  catch(error){
    if(session.relay){const proof=await session.relay.witness().catch(()=>null);await fs.writeFile(path.join(session.output,"relay-failure.json"),JSON.stringify({message:error.message,proof},null,2),{flag:"wx",mode:0o600});}
    throw error;
  }finally{session.relay?.close();}
}

// Desktop owns this single lease. The browser supplies only a known case and game.
let desktopResearchActive = false;
export function desktopResearchRuntime(condition) {
  assert(qualificationCases.includes(condition), "Unknown case");
  assert(!desktopResearchActive, "A research acquisition is already active");
  requireIdleEngine(hostEngineStatus());
  const available=selectorOptions().find(option=>option.condition===condition);
  if (available?.available) {
    try {
      requireResearchSampler();
      return {ready:true};
    } catch { /* switch to the corrected sampler before qualification */ }
  }
  const image=condition===hostCondition?hostImage:condition===captureCondition?captureImage:"pixelated-engine:research-cadence-20261224";
  // Never start a pull or substitute an arbitrary image from browser input.
  const id=execFileSync(dockerExecutable(),["image","inspect","--format","{{.Id}}",image],{encoding:"utf8",timeout:5000}).trim();
  assert(/^sha256:[a-f0-9]{64}$/.test(id),"Verified research image missing");
  return {ready:false,image};
}

export async function startDesktopResearch({ game, condition, outputRoot, repeat=1 }) {
  assert(!desktopResearchActive, "A research acquisition is already active");
  assert(qualificationCases.includes(condition), "Unknown case");
  desktopResearchActive = true;
  try {
    const available = selectorOptions().find(option => option.condition === condition);
    assert(available?.available, available?.reason || "Selected actuator unavailable");
    const catalog = { schema_version:"condition-catalog-v1", conditions:qualificationCases.map(id=>({id})) };
    const plan=nativePlan(["--game",game,"--case",condition,"--repeat",String(repeat),"--qualify","--execute","--url",protocol.origins.localPreview],catalog);
    const session=await prepareNativeRun(plan,outputRoot);
    void awaitNativeRun(session).catch(error=>console.error("Research acquisition stopped:",error.message)).finally(()=>{desktopResearchActive=false;});
    return {launchUrl:session.launchUrl};
  } catch(error) {
    desktopResearchActive=false;
    throw error;
  }
}

// Engineering-only background browser. Each attempt still uses the native
// receiver, same measurements and physical witness; a separate login profile
// must previously be prepared through the legitimate sign-in and pairing UI.
export async function prepareBackgroundResearch({game,condition,outputRoot,repeat=1,profile=defaultResearchChromeProfile(),createPairingTicket,calibration}) {
  assert(!desktopResearchActive,"A research acquisition is already active");
  desktopResearchActive=true;
  let session, browser;
  try {
    const ticket = createPairingTicket?.();
    assert(typeof ticket === "string" && /^[A-Za-z0-9_-]{32}$/.test(ticket),
      "A one-use desktop launch ticket is required");
    const available=selectorOptions().find(option=>option.condition===condition);
    assert(available?.available,available?.reason||"Actuator unavailable");
    requireResearchSampler();
    const catalog={schema_version:"condition-catalog-v1",conditions:qualificationCases.map(id=>({id}))};
    const plan=nativePlan(["--game",game,"--case",condition,"--repeat",String(repeat),"--qualify","--execute","--url",protocol.origins.localPreview],catalog);
    if(calibration) {
      assert(/^[a-f0-9]{32}$/.test(calibration.batchId)&&Number.isInteger(calibration.sweep)&&calibration.sweep>=1&&calibration.sweep<=protocol.calibrationSweeps&&repeat===1,"Invalid training slot");
      // Use the physically validated actuator protocol, but declare a fresh training role before capture.
      plan.qualificationOnly=false;
      plan.calibration={batchId:calibration.batchId,sweep:calibration.sweep,role:"training"};
    }
    assert((await fs.stat(profile)).isDirectory(),"Complete the one-time research Chrome setup first");
    session=await prepareNativeRun(plan,outputRoot);
    const target=new URL(session.launchUrl);
    target.searchParams.set("companionUrl","http://127.0.0.1:8091");
    target.searchParams.set("launchTicket",ticket);
    browser=await launchResearchChrome({profile,url:target.href,headless:true});
    const completed=(async()=>{
      try {
        await Promise.race([awaitNativeRun(session),browser.exited.then(()=>{throw Error("Research browser closed before acquisition finished");})]);
        // Verify the authenticated idle state independently of the browser's
        // release acknowledgement before the worker can declare a saved run.
        requireIdleEngine(hostEngineStatus());
        return {output:session.output};
      } catch(error) {
        // Close the browser first. Only release an engine session whose ID was
        // reported by this run and still matches the active engine. Never stop
        // an unrelated manually launched game. Keep the credential in Docker.
        session.close();
        try { await browser.close(); }
        catch { console.error("Owned research browser cleanup could not be verified."); }
        try {
          const active=hostEngineStatus().activeSessionId;
          if(active&&session.ownedSessions.has(active)) {
            const script=`const expected=process.argv[1];const headers={"x-engine-token":process.env.PIXELATED_ENGINE_TOKEN};const health=await fetch("http://127.0.0.1:8080/health",{headers}).then(r=>r.json());if(health.checks?.runtime?.activeSessionId===expected){const r=await fetch("http://127.0.0.1:8080/session/stop-active",{headers,method:"POST"});if(!r.ok)throw Error("Release rejected")}`;
            execFileSync(dockerExecutable(),["exec","pixelated-node","node","--input-type=module","-e",script,active],{timeout:10000});
          }
        }catch{console.error("Failed research session release could not be verified.");}
        throw error;
      } finally {
        try { session.close(); await browser.close(); }
        finally { desktopResearchActive=false; }
      }
    })();
    return {completed,output:session.output,cancel:()=>session.close()};
  } catch (error) {
    try { session?.close(); if(browser) await browser.close(); }
    finally { desktopResearchActive=false; }
    throw error;
  }
}
export async function startBackgroundResearch(options) {
  return (await prepareBackgroundResearch(options)).completed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.includes("--help")) console.log("Usage: npm run research:native -- --game <id> (--case <id> | --cases <id,id,...> | --sweep | --choose) [--repeat 1–8] [--url <origin>] [--reuse-tab <Chrome tab ID>] [--qualify] [--execute]. Default: plan only. Choose an output directory once in the native setup.");
    else {
      const catalog=JSON.parse(await fs.readFile(defaultCatalog,"utf8"));
      const plan=nativePlan(process.argv.slice(2),catalog);
      console.log(JSON.stringify(plan,null,2));
      if (plan.execute) {
        assert(process.platform==="darwin","Native launcher currently supports macOS");
        if(plan.selectorOnly){
          const picker=await serveNativeCasePicker(plan,{prepare:condition=>prepareNativeRun(nativePlan(["--game",plan.game,"--case",condition,"--qualify","--execute","--url",plan.origin],catalog))});
          try{openNativeResearch(plan,picker.launchUrl);console.log("Waiting for one case selection in the research setup.");const session=await picker.completed;await awaitNativeRun(session);}
          catch(error){picker.close();throw error;}
        }else{
          const session=await prepareNativeRun(plan);
          try{openNativeResearch(plan,session.launchUrl);await awaitNativeRun(session);}
          catch(error){session.close();throw error;}
        }
      }
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
