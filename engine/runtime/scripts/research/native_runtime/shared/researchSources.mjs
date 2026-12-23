import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const RESEARCH_DIRECTORIES = Object.freeze(["research", "camera_bridge", "input_bridge", "scripts/research/native_runtime", "scripts/research/observations"]);

// Hash and mount the same checkout directories; never fall back to cached image helpers.
export async function nativeResearchMounts(runtime) {
  for (const directory of RESEARCH_DIRECTORIES) {
    if (!(await fs.stat(path.join(runtime, directory))).isDirectory()) throw Error("current research source directory required");
  }
  const names = [...RESEARCH_DIRECTORIES, ...(await fs.readdir(runtime)).filter(name => name.endsWith(".py"))];
  return [
    ...names.map(name => [name, "/opt/repo/engine/runtime/" + name]),
    ...RESEARCH_DIRECTORIES.filter(name => name.startsWith("scripts/")).map(name =>
      [name, "/app/engine/runtime/" + name]),
  ];
}

export async function nativeSoftwareIdentity(runtime) {
  const hash = createHash("sha256");
  for (const relative of await researchSourceFiles(runtime)) {
    hash.update(JSON.stringify([relative, createHash("sha256").update(await fs.readFile(path.join(runtime, relative))).digest("hex")]));
  }
  for (const relative of (await fs.readdir(path.join(runtime, "dist/src"), {recursive:true})).filter(name => name.endsWith(".js")).sort()) {
    hash.update(JSON.stringify(["dist/src/" + relative, createHash("sha256").update(await fs.readFile(path.join(runtime, "dist/src", relative))).digest("hex")]));
  }
  for (const relative of ["telemetry/receiverObservation.ts", "transport/webrtcEngineErrors.ts", "transport/localIceQueue.ts"]) {
    hash.update(await fs.readFile(path.resolve(runtime, "../../apps/web/src/lib/webrtc", relative)));
  }
  return hash.digest("hex");
}

// A layout change must not silently omit nested runtime sources from custody hashes.
export async function researchSourceFiles(runtime) {
  const files = (await fs.readdir(runtime)).filter((name) => name.endsWith(".py"));
  for (const directory of RESEARCH_DIRECTORIES) {
    for (const name of await fs.readdir(path.join(runtime, directory), { recursive: true }).catch(error => { if (error.code === "ENOENT" && directory === "scripts/research/observations") return []; throw error; })) {
      if (/\.(py|mjs|cjs)$/.test(name)) files.push(`${directory}/${name.split(path.sep).join("/")}`);
    }
  }
  return files.sort();
}
