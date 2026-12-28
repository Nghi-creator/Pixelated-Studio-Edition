// Synthetic IPC only. A receipt fixture stands in for the real engine and browser.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { qualificationCases } from "../../../research/cases/registry.mjs";

test("background worker requires matching released qualification receipt before reporting success", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"synthetic-worker-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const folder = path.join(root,"scripts/research/acquisition");
  await fs.mkdir(folder,{recursive:true});
  const worker = path.join(folder,"backgroundWorker.mjs");
  await fs.copyFile(new URL("./backgroundWorker.mjs",import.meta.url),worker);
  await fs.mkdir(path.join(root,"research/cases"),{recursive:true});
  await fs.mkdir(path.join(root,"research/config"),{recursive:true});
  await fs.copyFile(new URL("../../../research/config/protocol.json",import.meta.url),path.join(root,"research/config/protocol.json"));
  await fs.writeFile(path.join(root,"research/cases/registry.mjs"),
    "export const qualificationCases = " + JSON.stringify(qualificationCases));
  await fs.writeFile(path.join(folder,"nativeRun.mjs"),`
    export async function prepareBackgroundResearch({outputRoot,createPairingTicket}) {
      if (!createPairingTicket()) throw Error("missing ticket");
      return {cancel() {},completed:Promise.resolve({output:outputRoot})};
    }
  `);
  await fs.writeFile(path.join(folder,"passiveRun.mjs"),
    `export * from ${JSON.stringify(new URL("./passiveRun.mjs",import.meta.url).href)};`);
  const data=Buffer.from("fixture archive bytes");
  const filename="pixelated-research-bundle-01.tar";
  await fs.writeFile(path.join(root,filename),data);
  for (const change of [{},{released:false},{condition:"wrong"},{qualificationOnly:false},{runId:""}]) {
    const condition = qualificationCases[0];
    const receipt = {condition,runId:"synthetic-run",sessionId:"synthetic-session",
      released:true,qualificationOnly:true,repetition:1,filename,sha256:createHash("sha256").update(data).digest("hex"),...change};
    await fs.writeFile(path.join(root,"case-01-receipt.json"),JSON.stringify(receipt));
    const child = fork(worker,[],{execArgv:[]});
    const messages = [];
    child.on("message",message=>messages.push(message));
    const exited = once(child,"exit");
    child.send({game:"synthetic",condition,repeat:1,outputRoot:root,ticket:"a".repeat(32)});
    const [code] = await exited;
    const valid = !Object.keys(change).length;
    assert.equal(code,valid?0:1);
    assert.deepEqual(messages.map(m=>m.state),["running",valid?"saved":"failed"]);
    if(valid) {
      assert.match(messages[1].runHash,/^[a-f0-9]{64}$/);
      assert.match(messages[1].sessionHash,/^[a-f0-9]{64}$/);
      assert.notEqual(messages[1].runHash,messages[1].sessionHash);
    }
  }
});

test("standalone background entry rejects missing or malformed desktop tickets before setup", async () => {
  const { prepareBackgroundResearch } = await import("./nativeRun.mjs");
  for (const createPairingTicket of [undefined, () => "", () => "not-a-ticket"]) {
    await assert.rejects(prepareBackgroundResearch({
      game:"synthetic",condition:"normal_playback",createPairingTicket,
    }),/desktop launch ticket/);
  }
});

test("background saved status requires every expected released archive and its matching hash", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"synthetic-worker-custody-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const folder = path.join(root,"scripts/research/acquisition");
  await fs.mkdir(folder,{recursive:true});
  const worker = path.join(folder,"backgroundWorker.mjs");
  await fs.copyFile(new URL("./backgroundWorker.mjs",import.meta.url),worker);
  await fs.mkdir(path.join(root,"research/cases"),{recursive:true});
  await fs.mkdir(path.join(root,"research/config"),{recursive:true});
  await fs.copyFile(new URL("../../../research/config/protocol.json",import.meta.url),path.join(root,"research/config/protocol.json"));
  await fs.writeFile(path.join(root,"research/cases/registry.mjs"),
    "export const qualificationCases = " + JSON.stringify(qualificationCases));
  await fs.writeFile(path.join(folder,"nativeRun.mjs"),
    'export async function prepareBackgroundResearch({outputRoot}) { return {cancel() {},completed:Promise.resolve({output:outputRoot})}; }');
  await fs.writeFile(path.join(folder,"passiveRun.mjs"),
    `export * from ${JSON.stringify(new URL("./passiveRun.mjs",import.meta.url).href)};`);
  for (const mode of ["valid", "missing_second", "changed_second", "duplicate_identity"]) {
    const outputRoot=path.join(root,mode);
    await fs.mkdir(outputRoot);
    for(let repetition=1;repetition<=2;repetition++) {
      if (mode==="missing_second" && repetition===2)continue;
      const slot=String(repetition).padStart(2,"0");
      const filename="pixelated-research-bundle-"+slot+".tar";
      const data=Buffer.from("fixture bytes "+slot);
      const identity=mode==="duplicate_identity"?1:repetition;
      const receipt={condition:"normal_playback",runId:"fixture-run-"+identity,sessionId:"fixture-session-"+identity,
        repetition,filename,sha256:createHash("sha256").update(data).digest("hex"),released:true,qualificationOnly:true};
      await fs.writeFile(path.join(outputRoot,"case-"+slot+"-receipt.json"),JSON.stringify(receipt));
      await fs.writeFile(path.join(outputRoot,filename),mode==="changed_second"&&repetition===2?Buffer.from("wrong bytes"):data);
    }
    const child=fork(worker,[],{execArgv:[]});
    const messages=[];
    child.on("message",message=>messages.push(message));
    const exited=once(child,"exit");
    child.send({game:"synthetic",condition:"normal_playback",repeat:2,outputRoot,ticket:"a".repeat(32)});
    const [code]=await exited;
    assert.equal(code,mode==="valid"?0:1, mode);
    assert.deepEqual(messages.map(m=>m.state),["running",mode==="valid"?"saved":"failed"],mode);
  }
});
