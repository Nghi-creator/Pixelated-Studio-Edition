// Test inputs only. Serialize with the application exporters to detect schema drift.
import { streamTelemetrySamplesToCsv } from "../../../apps/web/src/features/player/telemetry/streamTelemetryExport.ts";
import { engineResearchTelemetrySamplesToCsv } from "../../../apps/web/src/features/player/telemetry/engineResearchTelemetryCsv.ts";

export function syntheticTelemetry(edit) {
  const browser=[], engine=[];
  for(let i=0;i<60;i++){
    const shared={sessionId:"fixture-session",gameId:"game",elapsedMs:i*1000,
      capturedAt:new Date(16001+i*1000+200).toISOString()};
    browser.push({...shared,playerMode:"host",status:"playing",iceConnectionState:"connected",connectionState:"connected",
      lastEngineError:null,packetLossStreamId:"test,stream",packetsLostTotal:i,packetsReceivedTotal:i*100,
      bitrateKbps:1000,jitterMs:2,roundTripTimeMs:4,framesDropped:i,decodeTimeMeanMs:3,jitterBufferDelayMeanMs:5});
    for(const source of ["engine_runtime","encoder_pipeline"]) {
      engine.push({...shared,source,runId:"fixture-run",schemaVersion:1,available:true,error:null,
        cpuCapacityCores:null,logicalCpuCount:null,runtimeKind:null,cpuUsed:null,
        maxQuantizer:null,targetBitrateKbps:null,targetFps:null,
        nodeCpuPercent:3,emulatorCpuPercent:11,emulatorRssMb:148.5,cameraCpuPercent:8,framesDroppedTotal:i,queueLevelBuffers:0});
    }
  }
  edit?.(browser,engine);
  return {browser:streamTelemetrySamplesToCsv(browser),engine:engineResearchTelemetrySamplesToCsv(engine)};
}
