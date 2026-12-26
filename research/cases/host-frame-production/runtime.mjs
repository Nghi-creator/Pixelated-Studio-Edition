import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dockerExecutable, hostEngineStatus } from "../../shared/runtime/engineStatus.mjs";
import { verifyHostPublicationWindows } from "./verifyPublication.mjs";

export const hostCondition = "host_frame_production_slowdown";
export const hostImage = "pixelated-research:host-frame-production";
const hostWitnessPath = "/tmp/research-publication.csv";

export function verifyHostRuntime() {
  const options={encoding:"utf8",timeout:5000};
  const expected=execFileSync(dockerExecutable(),["image","inspect","--format","{{.Id}}",hostImage],options).trim();
  const actual=execFileSync(dockerExecutable(),["inspect","--format","{{.Image}}","pixelated-node"],options).trim();
  assert(/^sha256:[a-f0-9]{64}$/.test(expected) && actual===expected,"Start the dedicated host-publication research image first");
  execFileSync(dockerExecutable(),["exec","pixelated-node","grep","-aFq",hostWitnessPath,"/cores/mgba_libretro.so"],options);
  execFileSync(dockerExecutable(),["exec","pixelated-node","grep","-Fq","RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = 950","/app/dist/src/telemetry/researchTelemetrySnapshot.js"],options);
  const state=hostEngineStatus();
  assert(!state.activeSessionId && !state.retroarchRunning && !state.cameraRunning,"Engine must be idle before host qualification");
  execFileSync(dockerExecutable(),["exec","pixelated-node","test","!","-e",hostWitnessPath],options);
  return {
    async witness(sessionId, start) {
      const status=hostEngineStatus();
      assert(status.activeSessionId===sessionId && status.retroarchRunning && status.cameraRunning,"Host witness session mismatch");
      const csv=execFileSync(dockerExecutable(),["exec","pixelated-node","cat",hostWitnessPath],{...options,maxBuffer:1024*1024});
      const windows=verifyHostPublicationWindows(csv,start);
      assert.equal(hostEngineStatus().activeSessionId,sessionId,"Host witness session changed");
      return {csv,windows,imageId:actual};
    }
  };
}
