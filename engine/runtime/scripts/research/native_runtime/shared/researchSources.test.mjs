import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { researchSourceFiles, nativeResearchMounts, nativeSoftwareIdentity } from "./researchSources.mjs";

test("custody inventory includes nested runtime and harness sources but excludes bytecode", async () => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), "research-sources-"));
  try {
    const expected = ["camera.py", "camera_bridge/camera_config.py", "input_bridge/input_keyboard.py", "research/live_probe_control/control/controller.py",
      "research/scenario_harness/lease.py", "scripts/research/native_runtime/trial.mjs",
      "scripts/research/observations/native/condition_observation.py",
      "scripts/research/observations/acquisition/conditionObservation.mjs"].sort();
    for (const relative of [...expected, "research/__pycache__/controller.pyc", "scripts/research/native_runtime/receipt.json"]) {
      const file = path.join(runtime, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "fixture");
    }
    assert.deepEqual(await researchSourceFiles(runtime), expected);
  } finally {
    await fs.rm(runtime, { recursive: true, force: true });
  }
});

test("every hashed Python source is covered by the current checkout mounts", async () => {
  const runtime = fileURLToPath(new URL("../../../../", import.meta.url));
  const mounts = await nativeResearchMounts(runtime);
  assert.ok(mounts.some(([source, target]) => source === "scripts/research/observations" &&
    target === "/opt/repo/engine/runtime/scripts/research/observations"));
  assert.equal(new Set(mounts.map(([, target]) => target)).size, mounts.length);
  for (const relative of (await researchSourceFiles(runtime)).filter(name => name.endsWith(".py"))) {
    assert.ok(mounts.some(([source]) => relative === source || relative.startsWith(source + "/")), relative);
  }
  const driver = await fs.readFile(new URL("../browser/nativeBrowserAcceptance.mjs", import.meta.url), "utf8");
  assert.match(driver, /await nativeResearchMounts\(runtime\)/);
});

test("native software identity binds current helpers, compiled relay and raw browser modules", async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"native-identity-")),runtime=path.join(root,"engine/runtime");
  try {
    const inputs=["engine/runtime/camera_bridge/camera_config.py","engine/runtime/input_bridge/input_gamepad.py","engine/runtime/research/unit.py","engine/runtime/scripts/research/native_runtime/unit.mjs","engine/runtime/scripts/research/observations/unit.py","engine/runtime/dist/src/unit.js",...[
      "telemetry/receiverObservation.ts","transport/webrtcEngineErrors.ts","transport/localIceQueue.ts"
    ].map(name=>"apps/web/src/lib/webrtc/"+name)];
    for(const name of inputs){await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name),"fixture");}
    const original=await nativeSoftwareIdentity(runtime);assert.match(original,/^[a-f0-9]{64}$/);
    await fs.writeFile(path.join(root,"README.md"),"unrelated");assert.equal(await nativeSoftwareIdentity(runtime),original);
    await fs.writeFile(path.join(runtime,"scripts/research/observations/unit.py"),"changed");assert.notEqual(await nativeSoftwareIdentity(runtime),original);
    const changed=await nativeSoftwareIdentity(runtime);await fs.writeFile(path.join(root,inputs.at(-1)),"browser changed");assert.notEqual(await nativeSoftwareIdentity(runtime),changed);
  } finally {await fs.rm(root,{recursive:true,force:true});}
});

test("every hashed Node helper is covered at the relay's /app import root",async()=>{
  const runtime=fileURLToPath(new URL('../../../../',import.meta.url));
  const mounts=await nativeResearchMounts(runtime);
  for(const relative of (await researchSourceFiles(runtime)).filter(n=>n.startsWith('scripts/')&&/\.(mjs|cjs)$/.test(n))){
    assert.ok(mounts.some(([source,target])=>relative.startsWith(source+'/')&&target==='/app/engine/runtime/'+source),relative);
  }
  assert.equal(new Set(mounts.map(([,target])=>target)).size,mounts.length);
});
