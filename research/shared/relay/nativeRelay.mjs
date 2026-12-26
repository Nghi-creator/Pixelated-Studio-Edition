import protocol from "../../config/protocol.json" with { type: "json" };
// Owned one-peer UDP relay. Run only in the temporary research sidecar.
// StdIO is the control plane; no exposed mutation or arbitrary target.
import dgram from "node:dgram";
import { createInterface } from "node:readline";
import net from "node:net";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { scheduleHealthy } from "../../cases/healthy/schedule.mjs";
import { scheduleFixed } from "../../cases/fixed-network-delay/schedule.mjs";
import { scheduleVariable } from "../../cases/variable-network-delay/schedule.mjs";
import { scheduleSenderQueue } from "../../cases/sender-queue-buildup/schedule.mjs";

const MODES = new Set(["fixed_relay_delay","sender_queue_buildup","variable_path_delay","normal_playback"]);
export const RELAY_PORT = 49876;
const MAX_PENDING = 8192;
export function relaySchedule(mode, arrival, epoch, previousServiceEnd, bytes) {
  if (mode === "fixed_relay_delay") return scheduleFixed(arrival, previousServiceEnd);
  if (mode === "variable_path_delay") return scheduleVariable(arrival, epoch, previousServiceEnd);
  if (mode === "sender_queue_buildup") return scheduleSenderQueue(arrival, epoch, previousServiceEnd, bytes);
  return scheduleHealthy(arrival, previousServiceEnd);
}

export async function startOwnedRelay({ backendAddress, mode, port = RELAY_PORT, bindAddress = "127.0.0.1", now = () => performance.now() }) {
  assert(net.isIP(backendAddress) === 4 && MODES.has(mode), "Invalid owned relay plan");
  const front = dgram.createSocket("udp4"), back = dgram.createSocket("udp4");
  const pending = new Set();
  const fifo = [];
  const sender = mode === "sender_queue_buildup";
  const seconds = new Map();
  let peer = null, backendPort = null, closed = false, failed = false, epoch = 0, serviceEnd = 0, videoSsrc = null;
  let active = false, offered = 0, delivered = 0, dropped = 0, queueHighWater = 0, waitMin = Infinity, waitMax = 0, waitSum = 0;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const timer of pending.keys()) clearTimeout(timer);
    pending.clear();
    fifo.length = 0;
    try { front.close(); } catch { /* already closed */ }
    try { back.close(); } catch { /* already closed */ }
  };
  const error = () => { failed = true; close(); };
  front.on("error",error); back.on("error",error);
  front.on("message",(packet, sender)=>{
    if (closed || backendPort === null) return;
    // The first valid STUN request binds one client endpoint for this lifetime.
    if (!peer && packet.length >= 20 && packet.readUInt16BE(0) === 1 && packet.readUInt16BE(2) === packet.length - 20 && packet.readUInt32BE(4) === 0x2112a442) peer = sender;
    if (peer?.address === sender.address && peer.port === sender.port) back.send(packet, error => { if (error) failed = true; });
  });
  back.on("message", packet=>{
    if (closed || !peer) return;
    const video = active && packet.length >= 12 && packet[0] >> 6 === 2 &&
      !(packet[1] >= 192 && packet[1] <= 223) && packet.readUInt32BE(8) === videoSsrc;
    if (!video) {
      front.send(packet, peer.port, peer.address, err => { if (err) failed = true; });
      return;
    }
    const arrival = now();
    offered++;
    const depth = sender ? fifo.length : 0;
    if (depth + pending.size >= MAX_PENDING) { dropped++; failed=true; return; }
    const scheduled=relaySchedule(mode,arrival,epoch,serviceEnd,packet.length); serviceEnd=scheduled.serviceEnd;
    function forward() {
      pending.delete(timer);
      if (closed) return;
      const sent = now();
      if (sent < scheduled.due) {
        timer = setTimeout(forward, Math.ceil(scheduled.due - sent));
        pending.add(timer);
        return;
      }
      const start = Math.floor(Date.now() / 1000) * 1000;
      front.send(packet, peer.port, peer.address, err => {
        if (sender && !closed) {
          fifo.shift();
          if (!err) fifo[0]?.();
        }
        if (err) { failed = true; dropped++; close(); return; }
        const wait = sent - arrival;
        const bin = seconds.get(start) ?? {start,count:0,min:Infinity,max:0,total:0,queuedBehind:0,peakDepth:0};
        bin.count++;
        if (depth > 0) bin.queuedBehind++;
        bin.peakDepth = Math.max(bin.peakDepth, sender ? depth + 1 : 0);
        bin.min = Math.min(bin.min, wait);
        bin.max = Math.max(bin.max, wait);
        bin.total += wait;
        seconds.set(start, bin);
        delivered++;
        waitMin = Math.min(waitMin, wait);
        waitMax = Math.max(waitMax, wait);
        waitSum += wait;
      });
    }
    let timer;
    if (sender) {
      // Only the head of the sender FIFO can issue a send. Its successor
      // waits for both the service deadline and successful socket admission.
      fifo.push(forward);
      queueHighWater = Math.max(queueHighWater, fifo.length);
      if (fifo.length === 1) forward();
    } else {
      forward();
    }
  });
  await new Promise((resolve,reject)=>{front.once("error",reject);front.bind(port,bindAddress,resolve);});
  return {
    port:front.address().port,
    async connect(port) {
      assert(!closed && backendPort === null && Number.isInteger(port) && port>=1024 && port<=65535,"Invalid backend candidate");
      await new Promise((resolve,reject)=>{back.once("error",reject);back.connect(port,backendAddress,resolve);});
      backendPort=port;
      return back.address();
    },
    arm(ssrc) {
      assert(!closed && !active && peer && Number.isInteger(ssrc) && ssrc>=0 && ssrc<=0xffffffff,"Invalid relay arm");
      videoSsrc=ssrc;epoch=now();serviceEnd=epoch;active=true;
    },
    witness() { return { clockMs:Date.now(),seconds:[...seconds.values()],mode,active,backendPort,videoSsrc,offered,delivered,dropped,queueHighWater,
      heldPackets:sender ? fifo.length : pending.size,waitMinMs:Number.isFinite(waitMin)?waitMin:0,waitMaxMs:waitMax,waitMeanMs:delivered?waitSum/delivered:0,failed }; },
    close,
  };
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [backendAddress,mode] = process.argv.slice(2);
  const relay=await startOwnedRelay({backendAddress,mode,bindAddress:"0.0.0.0"});
  const audio=await startOwnedRelay({backendAddress,mode:"normal_playback",port:RELAY_PORT+1,bindAddress:"0.0.0.0"});
  const say = value => console.log(JSON.stringify(value));
  const timer=setTimeout(()=>{relay.close();audio.close();process.exitCode=1;process.stdin.destroy();},255_000);
  say({ready:true,port:relay.port});
  for await(const line of createInterface({input:process.stdin})) {
    try {
      const cmd=JSON.parse(line);
      if (cmd.backendPort!==undefined) { const local = await (cmd.index===1 ? audio : relay).connect(cmd.backendPort);say({connected:true,local}); }
      else if (cmd.armSsrc!==undefined) { relay.arm(cmd.armSsrc);say({armed:true}); }
      else if (cmd.witness===true) say({...relay.witness(),audio:audio.witness()});
      else if (cmd.close===true) { say({...relay.witness(),audio:audio.witness()});break; }
      else throw Error("Unknown relay action");
    } catch { say({error:"Relay action failed"});break; }
  }
  clearTimeout(timer);relay.close();audio.close();
}

function verifyRelayClockBounds(bounds) {
  assert(Array.isArray(bounds) && bounds.length === 2 &&
    bounds.every(offset => Number.isFinite(offset) && Math.abs(offset) <= 100) &&
    bounds[0] <= bounds[1], "Invalid relay clock bounds");
  return bounds;
}

export function verifyRelaySelection(proof, relay) {
  assert(proof?.selected?.address === "127.0.0.1", "Missing local relay selection");
  verifyRelayClockBounds(proof.clockBoundsMs);
  assert.equal(proof.mode, relay.mode);
  assert(Number.isSafeInteger(proof.videoSsrc) && proof.videoSsrc >= 0 && proof.videoSsrc <= 0xffffffff,
    "Missing video SSRC");
  assert.equal(proof.videoSsrc, proof.selected.ssrc);
  assert.equal(proof.selected.remotePort, relay.port);
}

// Use only complete UTC seconds inside each window. A partial boundary
// second could otherwise credit packets from warmup or the following window.
export function verifyRelayWindows(proof, recordingStart) {
  assert(proof.active === true && proof.failed === false && proof.dropped === 0);
  assert(MODES.has(proof.mode) && proof.mode !== "normal_playback");
  const variable = proof.mode === "variable_path_delay";
  const sender = proof.mode === "sender_queue_buildup";
  if (variable) assert.equal(proof.queueHighWater, 0);
  assert(Number.isSafeInteger(recordingStart));
  const [minimumOffset, maximumOffset] = verifyRelayClockBounds(proof.clockBoundsMs);
  const bins = new Map(proof.seconds.map(bin => [bin.start, bin]));
  assert.equal(bins.size, proof.seconds.length);
  return Array.from({length:protocol.recordingMs / protocol.windowMs}, (_, index) => {
    const start = recordingStart + index * protocol.windowMs;
    let count = 0, total = 0, min = Infinity, max = 0, queuedBehind = 0, peakDepth = 0;
    // Relay clock = host clock + offset. A bin must lie inside the
    // recording window for *every* offset within the measured bounds.
    const lower = start + maximumOffset;
    const upper = start + protocol.windowMs + minimumOffset;
    for (let time = Math.ceil(lower / 1000) * 1000; time + 1000 <= upper; time += 1000) {
      const bin = bins.get(time);
      assert(bin && Number.isSafeInteger(bin.count) && bin.count > 0, "Missing relay coverage");
      assert([bin.min, bin.max, bin.total].every(Number.isFinite) &&
        bin.min >= 0 && bin.max >= bin.min && bin.max <= 250 &&
        bin.total >= bin.min * bin.count && bin.total <= bin.max * bin.count, "Invalid relay timing");
      if (variable) {
        assert(bin.min >= 40 && bin.max <= 165 && bin.queuedBehind === 0 && bin.peakDepth === 0,
          "Variable path has sender backlog or invalid delay");
      } else if (sender) {
        assert(Number.isSafeInteger(bin.queuedBehind) && bin.queuedBehind >= 0 && bin.queuedBehind <= bin.count &&
          Number.isSafeInteger(bin.peakDepth) && bin.peakDepth >= 1 && bin.peakDepth <= proof.queueHighWater);
      } else {
        assert(bin.min >= 80 && bin.max <= 125, "Fixed hold outside engineering bounds");
      }
      min = Math.min(min,bin.min);
      max = Math.max(max,bin.max);
      queuedBehind += bin.queuedBehind ?? 0;
      peakDepth = Math.max(peakDepth,bin.peakDepth ?? 0);
      count += bin.count;
      total += bin.total;
    }
    assert(count >= 100, "Insufficient video packets");
    if (variable) assert(min <= 60 && max >= 110 && max - min >= 60, "Missing path variation");
    if (sender) assert(queuedBehind >= 10 && peakDepth >= 3 && max >= 100 && min < 25, "No sender buildup and drain");
    return { start, count, meanMs: total / count, min, max, queuedBehind, peakDepth };
  });
}
