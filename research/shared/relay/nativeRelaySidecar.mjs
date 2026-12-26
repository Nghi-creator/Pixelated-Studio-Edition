import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import fs from "node:fs/promises";
import { rmSync } from "node:fs";

import { dockerExecutable } from "../runtime/engineStatus.mjs";
// Docker Desktop does not necessarily share /Applications with its VM. Copy
// only the fixed relay entrypoint and its schedule dependencies into a fresh
// private directory below the caller's Docker-accessible research output root.
const relayFiles = [
  "shared/relay/nativeRelay.mjs",
  "config/protocol.json",
  "cases/healthy/schedule.mjs",
  "cases/fixed-network-delay/schedule.mjs",
  "cases/variable-network-delay/schedule.mjs",
  "cases/sender-queue-buildup/schedule.mjs",
];
export async function stageNativeRelaySource(stagingParent, source = fileURLToPath(new URL("../../",import.meta.url))) {
  const directory = await fs.mkdtemp(path.join(path.resolve(stagingParent), ".pixelated-relay-"));
  const close = () => rmSync(directory,{recursive:true,force:true});
  try {
    for (const file of relayFiles) {
      const destination = path.join(directory,file);
      await fs.mkdir(path.dirname(destination),{recursive:true,mode:0o700});
      await fs.copyFile(path.join(source,file),destination);
    }
    return {directory,close};
  } catch(error) {
    close();
    throw error;
  }
}
export async function launchNativeRelay(mode, stagingParent) {
  const info = execFileSync(dockerExecutable(), ["inspect","--format","{{json .NetworkSettings.Networks}} {{.Image}} {{.State.Running}}","pixelated-node"], {encoding:"utf8",timeout:5000}).trim();
  const match = /^(.*) (sha256:[a-f0-9]{64}) true$/.exec(info);
  assert(match, "Expected active Pixelated engine");
  const network = Object.entries(JSON.parse(match[1]));
  assert.equal(network.length,1,"Expected one owned engine Docker network");
  const [networkName,details]=network[0];
  const backendAddress=details.IPAddress;
  assert.equal(net.isIP(backendAddress),4);
  const name="pixelated-research-relay-"+randomBytes(5).toString("hex");
  const staged=await stageNativeRelaySource(stagingParent);
  const child=spawn(dockerExecutable(),["run","--rm","-i","--name",name,"--network",networkName,
    "-p","127.0.0.1::49876/udp","-p","127.0.0.1::49877/udp","--mount",`type=bind,source=${staged.directory},target=/research,readonly`,
    "--no-healthcheck","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges","--entrypoint","node",match[2],"/research/shared/relay/nativeRelay.mjs",backendAddress,mode],{stdio:["pipe","pipe","inherit"]});
  child.on("error",()=>child.stdout.destroy());
  child.stdin.on("error",()=>child.stdout.destroy());
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const read=async()=>{
    let timer;
    try {
      const item=await Promise.race([lines.next(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Relay response timeout")),8000);})]);
      assert(!item.done,"Relay exited");
      const response=JSON.parse(item.value);assert(!response.error,"Relay action rejected");return response;
    } finally { clearTimeout(timer); }
  };
  const bound=new Set();
  let closed=false,armed=false;
  let tail=Promise.resolve();
  const ask=value=>tail=tail.then(async()=>{
    assert(!closed,"Relay closed");
    child.stdin.write(JSON.stringify(value)+"\n");
    return read();
  });
  let selected;
  const close=()=>{
    if(closed)return;closed=true;
    try{child.stdin.end();}catch{}
    try{execFileSync(dockerExecutable(),["rm","-f",name],{stdio:"ignore",timeout:5000});}catch{}
    staged.close();
  };
  try {
    const ready=await read();assert.equal(ready.ready,true);
    const ports = [49876,49877].map(internal => {
      const published=execFileSync(dockerExecutable(),["port",name,internal+"/udp"],{encoding:"utf8",timeout:5000}).trim();
      assert.match(published,/^127\.0\.0\.1:\d+$/);
      return Number(published.split(":")[1]);
    });
    const port = ports[0];
    return {
      mode, port,
      async rewrite(line,index) {
        if (index !== 0 && index !== 1) return null;
        if(typeof line!=="string"||line.length>1000)return null;
        const fields=line.split(" ");
        if(bound.has(index)||fields[2]?.toLowerCase()!=="udp"||fields[4]!==backendAddress||fields[7]!=="host"||!/^\d+$/.test(fields[5]))return null;
        bound.add(index);
        const {local} = await ask({backendPort:Number(fields[5]),index});
        assert(net.isIPv4(local.address) && Number.isInteger(local.port) && local.port >= 1024);
        const returnCandidate = `candidate:9 1 UDP 2122260223 ${local.address} ${local.port} typ host`;
        fields[4]="127.0.0.1";fields[5]=String(ports[index]);
        return {candidate:fields.join(" "),returnCandidate};
      },
      async arm(proof) {
        assert(bound.has(0)&&!armed&&proof?.address==="127.0.0.1"&&proof?.remotePort===port&&Number.isInteger(proof.ssrc)&&proof.ssrc>=0&&proof.ssrc<=0xffffffff,"Peer did not select the owned relay");
        assert.equal((await ask({armSsrc:Number(proof.ssrc)})).armed,true);armed=true;selected={address:"127.0.0.1",remotePort:port,ssrc:Number(proof.ssrc)};
      },
      async witness() {
        const before = Date.now();
        const proof = await ask({witness:true});
        const after = Date.now();
        return {...proof, selected, clockBoundsMs:[proof.clockMs-after, proof.clockMs-before]};
      },
      close,
    };
  } catch(error) { close();throw error; }
}
