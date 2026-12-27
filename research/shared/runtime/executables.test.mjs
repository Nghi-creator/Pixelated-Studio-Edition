import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import protocol from "../../config/protocol.json" with { type: "json" };
import { resolveResearchExecutable } from "./executables.mjs";

test("config preserves the qualified acquisition protocol",()=>{
 assert.equal(protocol.schemaVersion,1);
 assert.equal(protocol.cases.length,7);
 assert.equal(new Set(protocol.cases.map(c=>c.id)).size,7);
 assert.equal(protocol.calibrationSweeps*protocol.cases.length,35);
 assert.equal(protocol.warmupMs,15000);
 assert.equal(protocol.recordingMs,60000);
 assert.equal(protocol.recordingMs/protocol.windowMs,6);
 assert.deepEqual([protocol.minimumRunSamples,protocol.minimumWindowSamples,protocol.maximumWindowSamples,protocol.maximumSampleGapMs],[60,9,11,1500]);
 assert.equal(protocol.origins.localPreview,"http://127.0.0.1:5173");
});

test("locates installed commands without one machine-specific pathname",()=>{
 const docker=path.join("/opt/tools","docker");
 const chrome=path.join("/opt/tools","google-chrome");
 const env={PATH:"/opt/tools"};
 assert.equal(resolveResearchExecutable("docker",{platform:"linux",env,canExecute:p=>p===docker}),docker);
 assert.equal(resolveResearchExecutable("chrome",{platform:"linux",env,canExecute:p=>p===chrome}),chrome);
 assert.equal(resolveResearchExecutable("docker",{platform:"darwin",env,home:"/home/example",canExecute:p=>p===docker}),docker);
 assert.throws(()=>resolveResearchExecutable("chrome",{platform:"linux",env:{PATH:"relative"},canExecute:()=>false}),/absolute executable/i);
 const node=path.join("/opt/tools","node");
 assert.equal(resolveResearchExecutable("node",{platform:"linux",env,canExecute:p=>p===node}),node);
});
test("missing or relative executable cannot fall through to an unfiltered PATH",()=>{
 const inspected=[];
 assert.throws(()=>resolveResearchExecutable("docker",{platform:"linux",env:{PATH:":./relative:/safe"},canExecute:p=>{inspected.push(p);return false;}}),/absolute executable/i);
 assert(inspected.includes("/safe/docker"));
 assert(inspected.every(p=>path.isAbsolute(p)));
});

import { execFileSync as invoke } from "node:child_process";
import { readFileSync as readSource } from "node:fs";
import { samplerPattern } from "./engineStatus.mjs";

test("research preflight recognizes only the pinned CommonJS sampler assignment", () => {
  const source = readSource(new URL("../../../engine/runtime/src/telemetry/researchTelemetrySnapshot.ts", import.meta.url), "utf8");
  const assignment = source.match(/^export const (RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = \d+;)$/m)[1];
  const check = input => invoke("grep", ["-Eq", samplerPattern], {input});
  check("exports." + assignment);
  for (const input of ["// exports." + assignment, "exports." + assignment.replace("950", "9500"), "exports." + assignment.replace("950", "950.5")]) {
    assert.throws(() => check(input), {status: 1});
  }
});
