import assert from "node:assert/strict";
import test from "node:test";
import { createResearchRelay } from "../../../src/lib/webrtc/transport/researchRelay.ts";

for (const port of [45678,45679]) {
  test("research relay verifies selected transport port " + port + " before arming", async () => {
    const requests: object[] = [];
    const returns: RTCIceCandidateInit[] = [];
    const relay = createResearchRelay(45678, async (path, body) => {
      requests.push(body);
      return path === "/relay-candidate"
        ? {candidate:"candidate:1 1 UDP 42 127.0.0.1 45678 typ host", returnCandidate:"candidate:9 1 UDP 2122260223 172.17.0.3 44111 typ host"}
        : {armed:true};
    });
    const peer = {
      connectionState:"connected",
      addIceCandidate:async (ice:RTCIceCandidateInit) => {
        assert.equal(ice.candidate,"candidate:1 1 UDP 42 127.0.0.1 45678 typ host ufrag private");
      },
      getStats:async () => new Map<string,object>([
        ["transport",{selectedCandidatePairId:"pair"}],
        ["pair",{state:"succeeded",remoteCandidateId:"remote"}],
        ["remote",{address:"127.0.0.1",protocol:"udp",port}],
        ["video",{type:"inbound-rtp",kind:"video",transportId:"transport",packetsReceived:3,ssrc:42}],
      ]),
    } as unknown as RTCPeerConnection;
    const candidate = "candidate:1 1 UDP 42 172.17.0.2 33333 typ host";
    const routed = relay.route(peer,{candidate:candidate+" ufrag private",sdpMLineIndex:0}, ice=>returns.push(ice));
    if (port === 45678) {
      await routed;
      assert.deepEqual(requests,[{candidate,sdpMLineIndex:0},{address:"127.0.0.1",remotePort:port,ssrc:42},{stage:"relay_armed"}]);
      assert.deepEqual(returns,[{candidate:"candidate:9 1 UDP 2122260223 172.17.0.3 44111 typ host",sdpMLineIndex:0}]);
      assert(relay.ready());
    } else {
      await assert.rejects(routed,/Wrong media route/);
      assert.deepEqual(requests,[{candidate,sdpMLineIndex:0}]);
      assert(!relay.ready());
    }
  });
}
