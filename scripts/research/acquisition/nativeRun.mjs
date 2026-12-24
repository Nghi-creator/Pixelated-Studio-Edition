#!/usr/bin/env node
// Launch native Pixelated automation in the user's ordinary signed-in browser.
// No DevTools, stored credentials, browser-global settings, or synthetic data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { inspectTar } from "./passiveRun.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const defaultCatalog = path.resolve(repo, "../latency_fingerprinting/src/latency_fingerprinting/config/conditions.json");
const origins = new Set(["https://pixelated-studio-edition.vercel.app", "http://127.0.0.1:5173", "http://localhost:5173"]);
export function nativePlan(args, catalog) {
  const { values } = parseArgs({ args, options: {
    url: { type: "string", default: "https://pixelated-studio-edition.vercel.app" },
    game: { type: "string" }, case: { type: "string" }, cases: { type: "string" }, sweep: { type: "boolean" },
    repeat: { type: "string", default: "1" }, qualify: { type: "boolean" }, execute: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) return { help: true };
  assert(/^[A-Za-z0-9_-]{1,100}$/.test(values.game ?? ""), "Supply a valid --game ID");
  assert([values.case,values.cases,values.sweep].filter(Boolean).length === 1, "Specify exactly one --case, --cases or --sweep");
  assert(origins.has(values.url), "Use an approved Pixelated app origin");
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
  const unsupported = cases.filter(id => !adapters.has(id));
  if (values.execute) assert.equal(unsupported.length, 0, `Cannot execute: real fault controls are not yet qualified for ${unsupported.join(", ")}`);
  const runs = cases.flatMap(condition => Array.from({length:repeat},(_,index)=>({
    condition, repetition:index+1, ...adapters.get(condition)
  })));
  const target = new URL(`/research/games/${values.game}/setup`, values.url);
  target.searchParams.set("repeat", String(repeat));
  return { cases, repeat, runs, unsupported, execute: Boolean(values.execute), url: target.href, game: values.game, origin: values.url, ...(values.qualify ? { qualificationOnly: true } : {}) };
}

// The command opens a one-use loopback capability. The browser's real native
// TAR bytes are received into a newly allocated directory; no file picker,
 // browser data access, credentials, or arbitrary destination paths.
export async function serveNativeAcquisition(plan, output, { timeoutMs = 180000 * plan.runs.length } = {}) {
  await fs.mkdir(output, { mode: 0o700 });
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
    if (req.method === "GET" && req.url === "/ready") { reply(200, { ok: true, repeat: plan.repeat, game: plan.game, runs: plan.runs }); return; }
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
        await fs.writeFile(path.join(output,awaitingRelease+"-receipt.json"), JSON.stringify({...pendingRecord,released:true},null,2), {flag:"wx",mode:0o600});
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
      typeof filename !== "string" || !/^pixelated-research-bundle-[A-Za-z0-9._-]+\.tar$/.test(filename) || names.has(runId) ||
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
      const storedName = diagnostic ? `invalid-${filename}` : filename;
      const file = path.join(output, storedName);
      await fs.writeFile(file, data, { flag:"wx", mode:0o600 });
      if (diagnostic) {
        const reason = String(req.headers["x-research-invalid-reason"] || "Capture rejected").slice(0,300);
        const digest = createHash("sha256").update(data).digest("hex");
        await fs.writeFile(path.join(output, "rejection.json"), JSON.stringify({ runId, reason, filename: storedName, sha256: digest }, null, 2), { flag:"wx", mode:0o600 });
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
          Number.isFinite(witness.longestWaitMs) && witness.longestWaitMs <= 250, "Presentation witness failed");
        await fs.writeFile(path.join(output, runId + "-physical-witness.json"), JSON.stringify({
          condition: expectedRun.condition, qualificationOnly: true, runId, ...witness
        }, null, 2), { flag:"wx", mode:0o600 });
      }
      const result = await inspectTar(file, { attemptId: runId, runId, game: plan.game, profile: "balanced",
        phase: expectedRun.phase, strictNative:true });
      const digest = createHash("sha256").update(data).digest("hex");
      assert.equal(result.sha256, digest);
      assert(!sessions.has(result.sessionId), "Engine session identity reused across cases");
      sessions.add(result.sessionId); names.add(runId); accepted++; awaitingRelease = runId;
      pendingRecord = {runId, sessionId:result.sessionId, condition:expectedRun.condition, repetition:expectedRun.repetition, qualificationOnly: !!plan.qualificationOnly, filename, sha256:digest};
      const summary = { filename, size: bytes, folder: path.basename(output), sha256: digest };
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.includes("--help")) console.log("Usage: npm run research:native -- --game <id> (--case <id> | --cases <id,id,...> | --sweep) [--repeat 1–8] [--url <origin>] [--qualify] [--execute]. Default: plan only. Choose an output directory once in the native setup.");
    else {
      const plan = nativePlan(process.argv.slice(2), JSON.parse(await fs.readFile(defaultCatalog, "utf8")));
      console.log(JSON.stringify(plan, null, 2));
      if (plan.execute) {
        assert(process.platform === "darwin", "Native launcher currently supports macOS");
        const output = path.join(repo, "local", "acquisitions", "native-" + new Date().toISOString().replace(/[:.]/g,"-") + "-" + randomBytes(4).toString("hex"));
        const session = await serveNativeAcquisition(plan, output);
        try {
          execFileSync("open", ["-a", "Google Chrome", session.launchUrl]);
          console.log("Waiting for the native browser to capture and save. Output: " + path.relative(repo, output));
          console.log(JSON.stringify(await session.completed));
        } catch (error) { session.close(); throw error; }
      }
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
