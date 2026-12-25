import assert from "node:assert/strict";
import test from "node:test";
import { syntheticTelemetry } from "./telemetryFixture.mjs";
import { verifyNativeTelemetry } from "../../../research/shared/runtime/verifyNativeTelemetry.mjs";

const identity = {sessionId:"fixture-session",game:"game",runId:"fixture-run",recordingStart:16001,sampleCount:60};
test("synthetic real CSV exporters preserve all three sources across fixed windows", () => {
  const {browser,engine}=syntheticTelemetry();
  verifyNativeTelemetry(browser,engine,identity);
});
for (const [label,edit] of Object.entries({
  "stream boundary": (b)=>{b[10].packetLossStreamId="replacement";},
  "impossible recovery": (b)=>{b[9].packetsLostTotal=500;},
  "missing jitter": (b)=>{b[20].jitterMs=null;},
  "unavailable encoder": (_,e)=>{e[1].available=false;},
  "wrong engine session": (_,e)=>{e[3].sessionId="other";},
  "wrong game": (b)=>{b[0].gameId="other";},
  "exclusive end": (b)=>{b[59].capturedAt=new Date(76001).toISOString();},
  "engine gap": (_,e)=>{e[18].capturedAt=new Date(25800).toISOString();},
  "missing CPU": (_,e)=>{e[0].nodeCpuPercent=null;},
  "missing queue": (_,e)=>{e[1].queueLevelBuffers=null;},
  "short run": b=>b.pop(),
})) {
  test("strict native receiver rejects synthetic "+label,()=>{
    const {browser,engine}=syntheticTelemetry(edit);
    assert.throws(()=>verifyNativeTelemetry(browser,engine,identity));
  });
}
