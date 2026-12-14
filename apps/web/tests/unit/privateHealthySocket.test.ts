import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {setImmediate as tick} from "node:timers/promises";
import test from "node:test";
import {bindPrivateHealthySocket} from "../../src/lib/webrtc/transport/privateHealthySocket.ts";
import {offerDigest} from "../../src/lib/webrtc/telemetry/receiverObservation.ts";
import type {WebRTCSessionRuntime} from "../../src/lib/webrtc/session/webrtcLifecycleTypes.ts";

test("a pending private receipt is scoped to the answering socket, offer and connection generation", async () => {
  const challenge = {peerId:"peer", bindingId:"a".repeat(64), offerHash:await offerDigest("offer")};
  for (const mode of ["matched", "disconnect", "new socket", "new offer", "new peer", "new generation", "detach", "bad digest"]) {
    const socket = Object.assign(new EventEmitter(), {id:"owner", connected:true});
    const runtime = {socket, offeredSdp:"offer", activeConnectGeneration:1, pc:{remoteDescription:{}}};
    const received: unknown[] = [];
    socket.on("n5-browser-receipt", value => received.push(value));
    let entered!: () => void, release!: () => void;
    const entry = new Promise<void>(resolve => { entered = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    let count = 0;
    const detach = bindPrivateHealthySocket(runtime as unknown as WebRTCSessionRuntime, "peer", "session",
      async (_, sessionId, current) => {
        assert.equal(sessionId, "session");
        assert.ok(current());
        count++;
        entered();
        await finish;
        return {...challenge, privateExtra:"never relay", bundleSha256:mode === "bad digest" ? "" : "b".repeat(64),
          elapsedStartMs:1, elapsedEndMs:8};
      });
    socket.emit("n5-browser-challenge", {...challenge, peerId:"other"});
    socket.emit("n5-browser-challenge", challenge);
    await entry;
    socket.emit("n5-browser-challenge", challenge);
    if (mode === "disconnect") socket.emit("disconnect");
    if (mode === "new socket") socket.id = "new";
    if (mode === "new offer") runtime.offeredSdp = "new";
    if (mode === "new peer") runtime.pc = {remoteDescription:{}};
    if (mode === "new generation") runtime.activeConnectGeneration++;
    if (mode === "detach") detach();
    release();
    await tick();
    assert.equal(count, 1);
    assert.deepEqual(received, mode === "matched" ? [{peerId:"peer",bindingId:challenge.bindingId,
      bundleSha256:"b".repeat(64),elapsedStartMs:1,elapsedEndMs:8}] : [], mode);
    detach();
  }
});
