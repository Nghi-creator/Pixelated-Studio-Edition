import {offerDigest, parseReceiverChallenge, type ReceiverChallenge} from "../telemetry/receiverObservation.ts";
import type {WebRTCSessionRuntime} from "../session/webrtcLifecycleTypes";

type Receipt = {
  bindingId: string; peerId: string; bundleSha256: string; elapsedStartMs: number; elapsedEndMs: number;
};
export type PrivateHealthyHandler = (challenge: ReceiverChallenge, sessionId: string,
  current: () => boolean, signal: AbortSignal) => Promise<Receipt | null>;

export function bindPrivateHealthySocket(runtime: WebRTCSessionRuntime, peerId: string,
  sessionId: string, handler: PrivateHealthyHandler) {
  const {socket} = runtime;
  const controller = new AbortController();
  let used = false;
  const invalidate = () => controller.abort();
  const receive = async (raw: unknown) => {
    const challenge = parseReceiverChallenge(raw);
    if (used || !challenge || challenge.peerId !== peerId) return;
    const {pc, offeredSdp, activeConnectGeneration} = runtime;
    const socketId = socket.id;
    if (!pc || !offeredSdp || !socketId || !pc.remoteDescription) return;
    used = true;
    const current = () => !controller.signal.aborted && !runtime.disposed && runtime.pc === pc &&
      runtime.offeredSdp === offeredSdp && runtime.activeConnectGeneration === activeConnectGeneration &&
      socket.connected && socket.id === socketId;
    try {
      if (await offerDigest(offeredSdp) !== challenge.offerHash || !current()) return;
      const reply = await handler(challenge, sessionId, current, controller.signal);
      if (!current() || !reply || reply.peerId !== peerId || reply.bindingId !== challenge.bindingId ||
          typeof reply.bundleSha256 !== "string" || !/^[a-f0-9]{64}$/.test(reply.bundleSha256) || !Number.isSafeInteger(reply.elapsedStartMs) ||
          !Number.isSafeInteger(reply.elapsedEndMs) || reply.elapsedStartMs < 0 ||
          reply.elapsedEndMs <= reply.elapsedStartMs) return;
      const {bindingId, bundleSha256, elapsedStartMs, elapsedEndMs} = reply;
      socket.emit("n5-browser-receipt", {peerId, bindingId, bundleSha256, elapsedStartMs, elapsedEndMs});
    } finally {
      invalidate();
    }
  };
  const onChallenge = (raw: unknown) => { void receive(raw).catch(invalidate); };
  socket.on("n5-browser-challenge", onChallenge);
  socket.on("disconnect", invalidate);
  return () => {
    invalidate();
    socket.off("n5-browser-challenge", onChallenge);
    socket.off("disconnect", invalidate);
  };
}
