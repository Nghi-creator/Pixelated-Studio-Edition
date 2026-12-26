import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dockerExecutable, hostEngineStatus } from "../../shared/runtime/engineStatus.mjs";
import { verifyCaptureDelayWindows } from "./verifyDelay.mjs";

export const captureCondition = "capture_pre_encode_delay";
export const captureImage = "pixelated-research:capture-pre-encode";
const captureWitnessPath = "/tmp/research-capture.csv";

export function verifyCaptureRuntime() {
  const options={encoding:"utf8",timeout:5000};
  const expected=execFileSync(dockerExecutable(),["image","inspect","--format","{{.Id}}",captureImage],options).trim();
  const actual=execFileSync(dockerExecutable(),["inspect","--format","{{.Image}}","pixelated-node"],options).trim();
  assert(/^sha256:[a-f0-9]{64}$/.test(expected)&&actual===expected,"Start the dedicated pre-encode research image first");
  execFileSync(dockerExecutable(),["exec","pixelated-node","sh","-c",'test -f /cores/mgba_libretro.so && ! grep -aFq "/tmp/research-publication.csv" /cores/mgba_libretro.so && grep -Fq "/tmp/research-capture.csv" /app/camera.py && grep -Fq "RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = 950" /app/dist/src/telemetry/researchTelemetrySnapshot.js'],options);
  const state=hostEngineStatus();
  assert(!state.activeSessionId&&!state.retroarchRunning&&!state.cameraRunning,"Engine must be idle before capture qualification");
  execFileSync(dockerExecutable(),["exec","pixelated-node","test","!","-e",captureWitnessPath],options);
  return {
    async witness(sessionId,start) {
      const state=hostEngineStatus();
      assert(state.activeSessionId===sessionId&&state.retroarchRunning&&state.cameraRunning,"Capture witness session mismatch");
      const csv=execFileSync(dockerExecutable(),["exec","pixelated-node","cat",captureWitnessPath],{...options,maxBuffer:1024*1024});
      assert.equal(hostEngineStatus().activeSessionId,sessionId,"Capture witness session changed");
      return {csv,imageId:actual,windows:verifyCaptureDelayWindows(csv,start)};
    }
  };
}
