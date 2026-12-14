/** Artificial browser and engine observations for offline writer tests. */
export function syntheticObservation(){
  const start=Date.parse('2026-11-02T00:00:00Z');
  const browser_samples=Array.from({length:8},(_,i)=>({capturedAt:new Date(start+i*1000).toISOString(),elapsedMs:i*1000,
    sessionId:'native_acceptance',gameId:'frozen-bubble-fixture',playerMode:'host',status:'playing',fps:30,bitrateKbps:1500,
    packetsLostTotal:0,packetsLostDelta:0,jitterMs:0,iceConnectionState:'connected',connectionState:'connected',lastEngineError:null,
    availableIncomingBitrateKbps:null,roundTripTimeMs:null,decodeTimeMeanMs:1,jitterBufferDelayMeanMs:2,
    framesDecoded:i*30,framesDropped:0,freezeCount:0,freezeDurationTotalMs:0,keyFramesDecoded:1}));
  const engine_snapshots=[-1,1,3,5,8].map((seconds,i)=>({schemaVersion:1,sessionId:'native_acceptance',sampleSequence:i+1,sampleIntervalMs:1000,
    capturedAt:new Date(start+seconds*1000).toISOString(),engine:{nodeRunning:true,cameraRunning:true,emulatorRunning:true,
      nodeCpuPercent:11,nodeRssMb:12,cameraCpuPercent:21,cameraRssMb:22,emulatorCpuPercent:31,emulatorRssMb:32,
      runtimeKind:'native_linux',cpuCapacityCores:2,logicalCpuCount:8,peerCount:1},
    encoder:{available:true,error:null,framesInTotal:i*30,framesOutTotal:i*29,framesDroppedTotal:0,queueLevelBuffers:0,
      targetBitrateKbps:1500,targetFps:30,cpuUsed:6,maxQuantizer:48,pipelineDelayProxyMs:null,updatedAt:new Date(start+seconds*1000).toISOString()}}));
  return {status:'passed',browser:'test-browser',raw_observation:{started_at:new Date(start).toISOString(),browser_samples,engine_snapshots,failure:null}};
}
