import test from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { once } from "node:events";
import { startOwnedRelay } from "./nativeRelay.mjs";

test("the selected video stream crosses the relay unchanged after 80 ms, while control passes through", {timeout:3000}, async t => {
  const host = dgram.createSocket("udp4"), browser = dgram.createSocket("udp4");
  const relay = await startOwnedRelay({backendAddress:"127.0.0.1", mode:"fixed_relay_delay", port:0});
  t.after(() => { relay.close(); host.close(); browser.close(); });
  host.bind(0,"127.0.0.1");
  await once(host,"listening");
  await relay.connect(host.address().port);
  const binding = Buffer.from("000100002112a44200112233445566778899aabb","hex");
  browser.send(binding,relay.port,"127.0.0.1");
  const [,peer] = await once(host,"message");
  relay.arm(42);
  const video = Buffer.from("80600001000000000000002a11223344","hex");
  const start = performance.now();
  host.send(video,peer.port,peer.address);
  host.send(binding,peer.port,peer.address);
  assert.deepEqual((await once(browser,"message"))[0],binding);
  assert.deepEqual((await once(browser,"message"))[0],video);
  assert(performance.now()-start >= 80);
  const proof = relay.witness();
  assert.equal(proof.delivered,1);
  assert(proof.waitMinMs >= 80);
  assert.equal(proof.failed,false);
});

test("fixed relay qualification needs successful video sends throughout all six recording windows", async () => {
  const { verifyRelayWindows } = await import("./nativeRelay.mjs");
  const seconds = Array.from({length:60}, (_,i)=>({start:i*1000,count:30,min:80,max:85,total:2430}));
  const proof = {mode:"fixed_relay_delay",active:true,failed:false,dropped:0,clockBoundsMs:[0,0],seconds};
  assert.equal(verifyRelayWindows(proof,0).length,6);
  seconds.splice(31,1);
  assert.throws(()=>verifyRelayWindows(proof,0),/coverage/);
});

for (const mode of ["variable_path_delay","sender_queue_buildup"]) {
  test(mode + " forwards real video datagrams with separate backlog evidence", {timeout:4000}, async t => {
    const host = dgram.createSocket("udp4"), browser = dgram.createSocket("udp4");
    const relay = await startOwnedRelay({backendAddress:"127.0.0.1", mode, port:0});
    t.after(() => { relay.close(); host.close(); browser.close(); });
    host.bind(0,"127.0.0.1");
    await once(host,"listening");
    await relay.connect(host.address().port);
    browser.send(Buffer.from("000100002112a44200112233445566778899aabb","hex"),relay.port,"127.0.0.1");
    const [,peer] = await once(host,"message");
    const received = [];
    const done = new Promise(resolve=>browser.on("message", packet=>{
      received.push(packet[2]);
      if (received.length === 40) resolve();
    }));
    relay.arm(42);
    for(let index=0;index<40;index++){
      const video = Buffer.from("80600001000000000000002a11223344","hex");
      video[2] = index;
      host.send(video,peer.port,peer.address);
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    await done;
    const proof = relay.witness();
    assert.equal(proof.delivered,40);
    assert.equal(proof.failed,false);
    if (mode === "sender_queue_buildup") {
      assert.deepEqual(received,Array.from({length:40},(_,i)=>i));
      assert(proof.queueHighWater > 5 && proof.waitMaxMs >= 150);
      assert(proof.seconds.some(bin=>bin.queuedBehind > 0));
    } else {
      assert.equal(proof.queueHighWater,0);
      assert(proof.waitMaxMs - proof.waitMinMs > 50);
      assert(proof.seconds.every(bin=>bin.queuedBehind === 0));
    }
  });
}

test("variable timing and sender backlog require different evidence in every recording window", async () => {
  const {verifyRelayWindows} = await import("./nativeRelay.mjs");
  const proof = {mode:"variable_path_delay",failed:false,dropped:0,active:true,queueHighWater:0,clockBoundsMs:[0,0],
    seconds:Array.from({length:60},(_,i)=>({start:i*1000,count:60,min:40,max:120,total:4800,queuedBehind:0,peakDepth:0}))};
  assert.equal(verifyRelayWindows(proof,0)[5].peakDepth,0);
  proof.seconds[34].queuedBehind=1;
  assert.throws(()=>verifyRelayWindows(proof,0));
  proof.mode="sender_queue_buildup";
  assert.throws(()=>verifyRelayWindows(proof,0));
  for(const bin of proof.seconds) Object.assign(bin,{min:1,max:160,total:2100,queuedBehind:20,peakDepth:10});
  proof.queueHighWater=10;
  assert.equal(verifyRelayWindows(proof,0)[0].queuedBehind,200);
  for (const bin of proof.seconds.slice(20,30)) Object.assign(bin,{queuedBehind:0,peakDepth:1});
  assert.throws(()=>verifyRelayWindows(proof,0));
});

test("synthetic relay witness must bind numeric timing and selected video stream", async () => {
  const {verifyRelayWindows,verifyRelaySelection} = await import("./nativeRelay.mjs");
  const proof = {mode:"fixed_relay_delay",active:true,failed:false,dropped:0,
    selected:{address:"127.0.0.1",remotePort:38001,ssrc:42},videoSsrc:42,clockBoundsMs:[-2,3],
    seconds:Array.from({length:60},(_,i)=>({start:i*1000,count:30,min:80,max:85,total:2430}))};
  const relay={mode:proof.mode,port:38001};
  for(const total of ["2430",Infinity]) {
    proof.seconds[5].total=total;
    assert.throws(()=>verifyRelayWindows(proof,0));
  }
  verifyRelaySelection(proof,relay);
  for(const change of [{clockBoundsMs:[]},{clockBoundsMs:[5,1]},{clockBoundsMs:[null,1]},
    {videoSsrc:43},{selected:{address:"127.0.0.1",remotePort:38001},videoSsrc:undefined},
    {selected:{...proof.selected,remotePort:38002}}]){
    assert.throws(()=>verifyRelaySelection({...proof,...change},relay));
  }
});


test("relay bins must be wholly inside every possible clock-aligned window", async () => {
  const { verifyRelayWindows } = await import("./nativeRelay.mjs");
  const proof = {mode:"fixed_relay_delay",active:true,failed:false,dropped:0,
    clockBoundsMs:[-2,3],
    seconds:Array.from({length:60}, (_,i)=>({start:i*1000,count:30,min:80,max:85,total:2430}))};
  // Only eight whole seconds are guaranteed to belong to each window.
  assert.equal(verifyRelayWindows(proof,0)[0].count,240);
  proof.seconds[0].count=0; // An uncertain boundary bin cannot affect this window.
  assert.equal(verifyRelayWindows(proof,0)[0].count,240);
  proof.seconds[1].count=0;
  assert.throws(()=>verifyRelayWindows(proof,0),/coverage/);
  assert.throws(()=>verifyRelayWindows({...proof,clockBoundsMs:undefined},0),/clock bounds/);
});
