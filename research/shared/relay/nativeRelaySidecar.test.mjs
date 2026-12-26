import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {stageNativeRelaySource} from "./nativeRelaySidecar.mjs";

test("stage packaged relay and all schedule dependencies outside the app bundle", async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(),"relay-stage-test-"));
  t.after(() => fs.rm(parent,{recursive:true,force:true}));
  const bundled = fileURLToPath(new URL("../../",import.meta.url));
  const stage = await stageNativeRelaySource(parent,bundled);
  const second = await stageNativeRelaySource(parent,bundled);
  t.after(() => {stage.close();second.close();});
  assert.equal(path.dirname(stage.directory),parent);
  assert.notEqual(stage.directory,second.directory);
  assert.equal((await fs.stat(stage.directory)).mode & 0o777,0o700);
  const files = [
    "shared/relay/nativeRelay.mjs",
    "config/protocol.json",
    "cases/healthy/schedule.mjs",
    "cases/fixed-network-delay/schedule.mjs",
    "cases/variable-network-delay/schedule.mjs",
    "cases/sender-queue-buildup/schedule.mjs",
  ];
  for (const file of files) assert.deepEqual(await fs.readFile(path.join(stage.directory,file)), await fs.readFile(path.join(bundled,file)));
  const relay=await import(pathToFileURL(path.join(stage.directory,files[0])).href);
  assert.equal(typeof relay.relaySchedule,"function");
  stage.close();
  await assert.rejects(fs.stat(stage.directory),{code:"ENOENT"});
  assert.ok((await fs.stat(second.directory)).isDirectory());
});

test("failed staging removes its private directory", async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(),"relay-stage-fail-"));
  t.after(() => fs.rm(parent,{recursive:true,force:true}));
  await assert.rejects(stageNativeRelaySource(parent,path.join(parent,"nonexistent")));
  assert.deepEqual(await fs.readdir(parent),[]);
});
