#!/usr/bin/env node
// Launch native Pixelated automation in the user's ordinary signed-in browser.
// No DevTools, stored credentials, browser-global settings, or synthetic data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { launchNativeRelay } from "./nativeRelaySidecar.mjs";
import { verifyRelayWindows } from "./nativeRelay.mjs";
import { inspectTar } from "./passiveRun.mjs";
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

const docker = "/Applications/Docker.app/Contents/Resources/bin/docker";
const hostCondition = "host_frame_production_slowdown";
const hostImage = "pixelated-research:host-frame-production";
const hostWitnessPath = "/tmp/research-publication.csv";
const captureCondition = "capture_pre_encode_delay";
const captureImage = "pixelated-research:capture-pre-encode";
const captureWitnessPath = "/tmp/research-capture.csv";

// This is evidence from the actual synchronous emulator publication callback,
// not the browser's measured FPS. Preserve both source clocks and sequence.
export function verifyHostPublicationWindows(csv, recordingStart) {
  assert(Number.isFinite(recordingStart), "Missing recording start");
  const lines = csv.trim().split("\n");
  assert(lines.length >= 1200 && lines.length <= 6000, "Unexpected publication witness length");
  const frames = lines.map((line, index) => {
    const m = /^(\d{19}),(\d{10,20}),(\d{1,4})$/.exec(line);
    assert(m && Number(m[3]) === index + 1, "Invalid publication witness sequence");
    return {wall: Number(BigInt(m[1])/1000000n), mono: BigInt(m[2])};
  });
  for (let i=1;i<frames.length;i++) {
    assert(frames[i].wall >= frames[i-1].wall && frames[i].mono > frames[i-1].mono, "Non-monotonic publication witness");
  }
  return Array.from({length:6},(_,index)=>{
    const start = recordingStart + index * 10000;
    const selected = frames.filter(frame=>frame.wall>=start && frame.wall<start+10000);
    assert(selected.length>=200 && selected.length<=310, "Host publication cadence outside 20–31 fps envelope");
    const gaps = selected.slice(1).map((frame,i)=>Number(frame.mono-selected[i].mono)/1e6).sort((a,b)=>a-b);
    const median = gaps[Math.floor(gaps.length/2)];
    assert(median>=32 && median<=49 && gaps.at(-1)<=250, "Host cadence witness failed");
    assert(selected[0].wall-start<=250 && start+10000-selected.at(-1).wall<=250, "Host witness does not span window");
    return {start,frames:selected.length,medianGapMs:median,minGapMs:gaps[0],maxGapMs:gaps.at(-1)};
  });
}
// The camera records admission time and measured hold for each exact captured
// frame (identified by PTS). Reject missing/duplicate frames and any fault flag.
export function verifyCaptureDelayWindows(csv, recordingStart) {
  assert(Number.isFinite(recordingStart),"Missing recording start");
  const lines=csv.trim().split("\n");
  assert(lines.length>=2400 && lines.length<=12000,"Unexpected capture witness length");
  let lastPts=-1n, previousWall=-1;
  const frames=lines.map(line=>{
    const m=/^(\d{19}),(\d+(?:\.\d+)?),(\d{1,20}),([01])$/.exec(line);
    assert(m && m[4]==="0","Capture actuator reported failure");
    const wall=Number(BigInt(m[1])/1000000n), holdMs=Number(m[2]), pts=BigInt(m[3]);
    assert(pts>lastPts && wall>=previousWall && Number.isFinite(holdMs),"Invalid capture timing or frame identity");
    lastPts=pts;previousWall=wall;
    return {wall,holdMs};
  });
  return Array.from({length:6},(_,index)=>{
    const start=recordingStart+10000*index;
    const selected=frames.filter(frame=>frame.wall>=start&&frame.wall<start+10000);
    assert(selected.length>=400&&selected.length<=700,"Capture witness did not retain normal production cadence");
    const waits=selected.map(frame=>frame.holdMs).sort((a,b)=>a-b);
    assert(waits[0]>=80 && waits.at(-1)<=250,"Pre-encode hold not verified");
    assert(selected[0].wall-start<=250&&start+10000-selected.at(-1).wall<=250,"Capture witness does not span window");
    return {start,frames:selected.length,minHoldMs:waits[0],medianHoldMs:waits[Math.floor(waits.length/2)],maxHoldMs:waits.at(-1)};
  });
}

function hostEngineStatus() {
  // Authentication stays inside the running container; return only session state.
  const script = 'fetch("http://127.0.0.1:8080/health",{headers:{"x-engine-token":process.env.PIXELATED_ENGINE_TOKEN}}).then(r=>r.json()).then(d=>{const s=d.checks?.runtime;if(!s)throw Error("Missing runtime");console.log(JSON.stringify({activeSessionId:s.activeSessionId,retroarchRunning:s.retroarchRunning,cameraRunning:s.cameraRunning}))})';
  return JSON.parse(execFileSync(docker, ["exec","pixelated-node","node","-e",script],{encoding:"utf8",timeout:5000}));
}
function verifyHostRuntime() {
  const options={encoding:"utf8",timeout:5000};
  const expected=execFileSync(docker,["image","inspect","--format","{{.Id}}",hostImage],options).trim();
  const actual=execFileSync(docker,["inspect","--format","{{.Image}}","pixelated-node"],options).trim();
  assert(/^sha256:[a-f0-9]{64}$/.test(expected) && actual===expected,"Start the dedicated host-publication research image first");
  execFileSync(docker,["exec","pixelated-node","grep","-aFq",hostWitnessPath,"/cores/mgba_libretro.so"],options);
  execFileSync(docker,["exec","pixelated-node","grep","-Fq","RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = 950","/app/dist/src/telemetry/researchTelemetrySnapshot.js"],options);
  const state=hostEngineStatus();
  assert(!state.activeSessionId && !state.retroarchRunning && !state.cameraRunning,"Engine must be idle before host qualification");
  execFileSync(docker,["exec","pixelated-node","test","!","-e",hostWitnessPath],options);
  return {
    async witness(sessionId, start) {
      const status=hostEngineStatus();
      assert(status.activeSessionId===sessionId && status.retroarchRunning && status.cameraRunning,"Host witness session mismatch");
      const csv=execFileSync(docker,["exec","pixelated-node","cat",hostWitnessPath],{...options,maxBuffer:1024*1024});
      const windows=verifyHostPublicationWindows(csv,start);
      assert.equal(hostEngineStatus().activeSessionId,sessionId,"Host witness session changed");
      return {csv,windows,imageId:actual};
    }
  };
}

function verifyCaptureRuntime() {
  const options={encoding:"utf8",timeout:5000};
  const expected=execFileSync(docker,["image","inspect","--format","{{.Id}}",captureImage],options).trim();
  const actual=execFileSync(docker,["inspect","--format","{{.Image}}","pixelated-node"],options).trim();
  assert(/^sha256:[a-f0-9]{64}$/.test(expected)&&actual===expected,"Start the dedicated pre-encode research image first");
  execFileSync(docker,["exec","pixelated-node","sh","-c",'test -f /cores/mgba_libretro.so && ! grep -aFq "/tmp/research-publication.csv" /cores/mgba_libretro.so && grep -Fq "/tmp/research-capture.csv" /app/camera.py && grep -Fq "RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = 950" /app/dist/src/telemetry/researchTelemetrySnapshot.js'],options);
  const state=hostEngineStatus();
  assert(!state.activeSessionId&&!state.retroarchRunning&&!state.cameraRunning,"Engine must be idle before capture qualification");
  execFileSync(docker,["exec","pixelated-node","test","!","-e",captureWitnessPath],options);
  return {
    async witness(sessionId,start) {
      const state=hostEngineStatus();
      assert(state.activeSessionId===sessionId&&state.retroarchRunning&&state.cameraRunning,"Capture witness session mismatch");
      const csv=execFileSync(docker,["exec","pixelated-node","cat",captureWitnessPath],{...options,maxBuffer:1024*1024});
      assert.equal(hostEngineStatus().activeSessionId,sessionId,"Capture witness session changed");
      return {csv,imageId:actual,windows:verifyCaptureDelayWindows(csv,start)};
    }
  };
}

const origins = new Set(["https://pixelated-studio-edition.vercel.app", "http://127.0.0.1:5173", "http://localhost:5173"]);
export function nativePlan(args, catalog) {
  const { values } = parseArgs({ args, options: {
    url: { type: "string", default: "https://pixelated-studio-edition.vercel.app" },
    game: { type: "string" }, case: { type: "string" }, cases: { type: "string" }, sweep: { type: "boolean" },
    repeat: { type: "string", default: "1" }, "reuse-tab": { type: "string" }, qualify: { type: "boolean" }, execute: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) return { help: true };
  assert(/^[A-Za-z0-9_-]{1,100}$/.test(values.game ?? ""), "Supply a valid --game ID");
  assert([values.case,values.cases,values.sweep].filter(Boolean).length === 1, "Specify exactly one --case, --cases or --sweep");
  assert(origins.has(values.url), "Use an approved Pixelated app origin");
  if (values["reuse-tab"] !== undefined) assert(/^[1-9]\d{0,11}$/.test(values["reuse-tab"]), "Invalid Chrome research tab ID");
  const repeat = Number(values.repeat);
  assert(Number.isInteger(repeat) && repeat >= 1 && repeat <= 8, "Repeat must be 1–8");
  assert.equal(catalog.schema_version, "condition-catalog-v1", "Expected canonical condition catalog");
  const ids = catalog.conditions.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length, "Duplicate condition");
  assert(ids.includes("normal_playback"), "Control condition missing");
  const cases = values.sweep ? ids : values.cases ? values.cases.split(",").map(id => id.trim()) : [values.case];
  assert(cases.every(id => ids.includes(id)), "Unknown condition");
  assert.equal(new Set(cases).size,cases.length,"Duplicate case; use --repeat instead");
  // Only qualified local actuators may enter the execution list. Future
  // cases extend this mapping; the ordered run/receiver protocol is unchanged.
  const adapters = new Map([
    ["normal_playback", {phase:"healthy", ...(values.qualify ? {presentationHoldMs:0} : {})}],
    ...(values.qualify ? [["client_delay_before_draw", {phase:"degraded",presentationHoldMs:80}]] : []),
  ]);
  if (values.qualify && ["fixed_relay_delay","variable_path_delay","sender_queue_buildup"].includes(values.case) && repeat === 1 && values.url === "http://127.0.0.1:5173") {
    adapters.set(values.case, { phase:"degraded", presentationHoldMs:0, relayMode:values.case });
  }
  if (values.qualify && values.case === hostCondition && repeat === 1 && values.url === "http://127.0.0.1:5173") {
    adapters.set(hostCondition, {phase:"degraded"});
  }
  if (values.qualify && values.case === captureCondition && repeat === 1 && values.url === "http://127.0.0.1:5173") {
    adapters.set(captureCondition,{phase:"degraded"});
  }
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
  const completed = new Promise((resolve, reject) => { finish = { resolve, reject }; });
  const names = new Set();
  const sessions = new Set();
  const relayStages = new Set(["socket_connected","python_ready","offer_sent","offer_failed",
    "answer_received","answer_failed","candidate_received","relay_failed","relay_armed","socket_disconnected"]);
  const server = http.createServer(async (req, res) => {
    const reply = (status, payload) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(payload)); };
    if (req.headers.origin !== plan.origin) { reply(403, { error: "Origin not authorized" }); return; }
    res.setHeader("Access-Control-Allow-Origin", plan.origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Research-Run-Id, X-Research-Filename, X-Research-Invalid-Reason, X-Research-Presentation-Witness");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.headers.authorization !== `Bearer ${token}`) { reply(401, { error: "Unauthorized" }); return; }
    if (req.method === "GET" && req.url === "/ready") { reply(200, { ok: true, repeat: plan.repeat, game: plan.game, runs: plan.runs, relayPort: relay?.port }); return; }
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
        const proof = JSON.parse(payload);
        if (proof.released !== true) {
          await fs.writeFile(path.join(output,"release-failure.json"), JSON.stringify({ runId: awaitingRelease, released: false }), { flag:"wx", mode:0o600 });
          reply(200, { released: false });
          finish.reject(new Error("TAR saved, but previous engine session release could not be verified."));
          return;
        }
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
          Array.isArray(witness.windowFrames) && witness.windowFrames.length === 6 &&
          witness.windowFrames.every(n => Number.isSafeInteger(n) && n >= 100 && n <= 1000) &&
          Number.isFinite(witness.shortestWaitMs) && witness.shortestWaitMs >= expectedRun.presentationHoldMs &&
          Number.isFinite(witness.longestWaitMs) && witness.longestWaitMs >= witness.shortestWaitMs && witness.longestWaitMs <= 250, "Presentation witness failed");
        const witnessFile = path.join(outputRoot, "case-" + slot(accepted) + "-physical-witness.json");
        await fs.writeFile(witnessFile, JSON.stringify({
          condition: expectedRun.condition, qualificationOnly: true, runId: manifest.runId, holdMs: expectedRun.presentationHoldMs,
          failed: false, windowFrames: witness.windowFrames.map(n => Number(n)),
          shortestWaitMs: Number(witness.shortestWaitMs), longestWaitMs: Number(witness.longestWaitMs)
        }, null, 2), { flag:"wx", mode:0o600 });
      }
      const result = await inspectTar(file, { attemptId: runId, runId, game: plan.game, profile: "balanced",
        phase: expectedRun.phase, strictNative:true });
      const digest = createHash("sha256").update(data).digest("hex");
      if (relay) {
        assert(proof?.selected, "Missing relay selection");
        assert(proof.clockBoundsMs.every(offset => Math.abs(offset) <= 100), "Relay clock skew");
        assert.equal(proof.mode,expectedRun.relayMode);
        assert.equal(proof.videoSsrc, proof.selected.ssrc);
        assert.equal(proof.selected.remotePort,relay.port);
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
      assert.equal(result.sha256, digest);
      assert(!sessions.has(result.sessionId), "Engine session identity reused across cases");
      sessions.add(result.sessionId); names.add(runId); accepted++; awaitingRelease = runId;
      pendingRecord = {runId:manifest.runId, sessionId:result.sessionId, condition:expectedRun.condition, repetition:expectedRun.repetition, qualificationOnly: !!plan.qualificationOnly, filename:storedName, sha256:digest};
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
  const timeout = setTimeout(()=>finish.reject(new Error("No verified export before the acquisition deadline.")),timeoutMs);
  completed.finally(()=>{clearTimeout(timeout);server.close();}).catch(()=>{});
  const target = new URL(plan.url);
  target.hash = "native=" + server.address().port + "." + token;
  return { launchUrl: target.href, completed, close: () => { finish.reject(new Error("Acquisition cancelled")); } };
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.includes("--help")) console.log("Usage: npm run research:native -- --game <id> (--case <id> | --cases <id,id,...> | --sweep) [--repeat 1–8] [--url <origin>] [--reuse-tab <Chrome tab ID>] [--qualify] [--execute]. Default: plan only. Choose an output directory once in the native setup.");
    else {
      const plan = nativePlan(process.argv.slice(2), JSON.parse(await fs.readFile(defaultCatalog, "utf8")));
      console.log(JSON.stringify(plan, null, 2));
      if (plan.execute) {
        assert(process.platform === "darwin", "Native launcher currently supports macOS");
        const output = path.join(repo, "local", "acquisitions", "native-" + new Date().toISOString().replace(/[:.]/g,"-") + "-" + randomBytes(4).toString("hex"));
        const host = plan.runs[0].condition === hostCondition ? verifyHostRuntime() : undefined;
        const capture = plan.runs[0].condition === captureCondition ? verifyCaptureRuntime() : undefined;
        const mode = plan.runs[0].relayMode;
        const relay = mode ? await launchNativeRelay(mode) : undefined;
        let session;
        try {
          session = await serveNativeAcquisition(plan, output, {relay, host, capture, ...(relay || host || capture ? {timeoutMs:240000} : {})});
          openNativeResearch(plan, session.launchUrl);
          console.log("Waiting for the native browser to capture and save. Output: " + path.relative(repo, output));
          console.log(JSON.stringify(await session.completed));
        } catch (error) {
          session?.close();
          if (relay && session) {
            const proof = await relay.witness().catch(()=>null);
            await fs.writeFile(path.join(output,"relay-failure.json"),
              JSON.stringify({message:error.message,proof},null,2), {flag:"wx",mode:0o600});
          }
          throw error;
        } finally { relay?.close(); }
      }
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
