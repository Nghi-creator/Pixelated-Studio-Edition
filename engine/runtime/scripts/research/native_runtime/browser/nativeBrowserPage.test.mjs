import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { collectIceStartup, markFirstPresentation, nativeBrowserHtml } from "./nativeBrowserPage.mjs";

function fixture(state, timeline = {}) {
  let clock = 100;
  const scope = { pc: { connectionState: state }, timeline };
  const mark = (scope, name, values = {}) => {
    if (!(name in scope.timeline)) scope.timeline[name] = { at_ms: clock++, ...values };
  };
  return { scope, mark };
}

test("presentation observes connected state before a delayed connection event", () => {
  const { scope, mark } = fixture("connected");
  markFirstPresentation(scope, { presentedFrames: 1, mediaTime: 0.039 }, mark);
  assert.ok(scope.timeline.connected.at_ms <= scope.timeline.first_presented.at_ms);
  mark(scope, "connected");
  assert.equal(scope.timeline.connected.at_ms, 100, "late notification cannot overwrite first observation");
  assert.equal(scope.timeline.first_presented.pts_ms, 39);
});

test("presentation cannot invent connected state or replace an earlier observation", () => {
  const pending = fixture("connecting");
  markFirstPresentation(pending.scope, { presentedFrames: 1, mediaTime: 0 }, pending.mark);
  assert.equal(pending.scope.timeline.connected, undefined);
  const connected = fixture("connected", { connected: { at_ms: 20 } });
  markFirstPresentation(connected.scope, { presentedFrames: 2, mediaTime: 0 }, connected.mark);
  assert.equal(connected.scope.timeline.connected.at_ms, 20);
});


test("default acceptance page exposes lazy ICE failure evidence without receiver-delivery mode", async () => {
  let reads = 0;
  const stats = new Map([
    ["local", { id: "local", type: "local-candidate", candidateType: "host", protocol: "udp", address: "192.0.2.1", port: 5000 }],
    ["remote", { id: "remote", type: "remote-candidate", candidateType: "host", protocol: "udp", address: "192.0.2.2", port: 6000 }],
    ["pair", { id: "pair", type: "candidate-pair", localCandidateId: "local", remoteCandidateId: "remote", state: "in-progress", nominated: false, requestsSent: 3, requestsReceived: 0, responsesReceived: 0 }],
  ]);
  const callbacks = new Map();
  const sandbox = {
    window: {}, document: { getElementById: () => ({}) },
    URLSearchParams, location: { search: "?peer=first" }, performance: { now: () => 1 },
    io: () => ({ on: (name, fn) => callbacks.set(name, fn), emit() {} }),
    createLocalIceQueue: () => ({ publish(fn) { fn(); } }),
    bindWebRTCEngineErrors() {},
    MediaStream: class {},
    RTCPeerConnection: class {
      iceGatheringState = "complete";
      addTransceiver() {}
      async createOffer() { return { sdp: "test" }; }
      async setLocalDescription() {}
      async getStats() { reads++; return stats; }
    },
  };
  const script = nativeBrowserHtml("test-token").match(/<script type="module">([\s\S]*)<\/script>/)[1]
    .replace(/^import .*;$/gm, "");
  vm.runInNewContext(script, sandbox);
  assert.equal(typeof sandbox.window.iceStartup, "function");
  assert.equal(await sandbox.window.iceStartup(), null, "no invented peer before startup");
  callbacks.get("acceptance-joined")();
  assert.equal(reads, 0, "no periodic stats collection or successful-path read");
  const result = await sandbox.window.iceStartup();
  assert.equal(reads, 1);
  assert.equal(result.candidate_pairs[0].state, "in-progress");
  assert.equal(result.candidate_pairs[0].responses_received, 0);
  assert.equal(result.candidate_pairs[0].remote.address, "192.0.2.2");
});

test("ICE failure snapshot bounds retained pairs and identifies the selected transport", async () => {
  const rows = new Map([["transport", { type: "transport", selectedCandidatePairId: "pair-0" }]]);
  for (let i=0; i<30; i++) rows.set(`pair-${i}`, { id: `pair-${i}`, type: "candidate-pair", state: "succeeded", nominated: true });
  const result = await collectIceStartup({ iceGatheringState: "complete", getStats: async () => rows });
  assert.equal(result.candidate_pairs.length, 24);
  assert.equal(result.candidate_pairs[0].selected, true);
  assert.equal(result.candidate_pairs[1].selected, false);
});
