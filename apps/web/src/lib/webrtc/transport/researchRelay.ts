export interface ResearchRelay {
  route(pc: RTCPeerConnection, candidate: RTCIceCandidateInit, send: (ice:RTCIceCandidateInit)=>void): Promise<void>;
  stage(name: string): void;
  ready(): boolean;
}

// The only endpoint is the one-use native destination already authenticated
// for this capture. Never forward an SDP or ICE credentials to the receiver.
export function createResearchRelay(port: number, post: (path:string, payload:object)=>Promise<{candidate?:string; returnCandidate?:string; armed?:boolean}>): ResearchRelay {
  let selected: RTCPeerConnection | undefined;
  const milestones = new Set<string>();
  return {
    stage(stage) {
      if (milestones.has(stage)) return;
      milestones.add(stage);
      void post("/relay-stage", {stage}).catch(() => {
        console.warn("Could not retain relay setup milestone", stage);
      });
    },
    ready: () => selected?.connectionState === "connected",
    async route(pc, candidate, send) {
      const fields = candidate.candidate?.split(" ");
      if (!fields || fields[2]?.toLowerCase() !== "udp" || fields[7] !== "host") return;
      const index = candidate.sdpMLineIndex;
      if (index !== 0 && index !== 1) return;
      const result = await post("/relay-candidate", {candidate:fields.slice(0,8).join(" "),sdpMLineIndex:index});
      if (!result.candidate) return;
      const next = result.candidate.split(" ");
      if (next[4] !== "127.0.0.1" || (index === 0 && Number(next[5]) !== port) || !result.returnCandidate) throw Error("Unexpected relay candidate");
      fields[4] = "127.0.0.1";
      fields[5] = next[5]!;
      await pc.addIceCandidate({...candidate,candidate:fields.join(" ")});
      // libnice must be able to initiate its own check back through the same socket.
      send({candidate:result.returnCandidate,sdpMLineIndex:index});
      if (index !== 0) return;
      const deadline = performance.now() + 20000;
      while (performance.now() < deadline && pc.signalingState !== "closed") {
        const stats = await pc.getStats();
        for (const video of stats.values()) {
          if (video.type !== "inbound-rtp" || video.kind !== "video" || !(video.packetsReceived > 0)) continue;
          const transport = stats.get(video.transportId);
          const pair = stats.get(transport?.selectedCandidatePairId);
          const remote = stats.get(pair?.remoteCandidateId);
          if (pair?.state !== "succeeded" || remote?.protocol !== "udp" ||
              remote.address !== "127.0.0.1" || remote.port !== port) throw Error("Wrong media route");
          const ack = await post("/relay-arm", {address:remote.address,remotePort:port,ssrc:video.ssrc});
          if (!ack.armed) throw Error("Relay not armed");
          selected = pc;
          this.stage("relay_armed");
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw Error("Relay did not receive video");
    },
  };
}
