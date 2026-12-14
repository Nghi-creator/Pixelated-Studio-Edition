import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./checkWorkspaceLockConsistency.mjs", import.meta.url));

test("standalone workspace installs must retain the root security overrides", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-lock-test-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const overrides = {
    "minimatch@>=7.0.0 <11.0.13": "11.0.13",
    "glob@>=9.0.0 <=14.0.1": "14.0.2",
    "typescript-eslint": { "minimatch@>=7.0.0 <11.0.13": "11.0.13" },
  };
  fs.mkdirSync(path.join(cwd, "workspace"));
  fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ workspaces: ["workspace"], overrides }));
  for (const file of ["package-lock.json", "workspace/package-lock.json"]) {
    fs.writeFileSync(path.join(cwd, file), JSON.stringify({ packages: {} }));
  }
  const workspace = path.join(cwd, "workspace/package.json");
  fs.writeFileSync(workspace, JSON.stringify({ overrides }));
  assert.equal(spawnSync(process.execPath, [checker], { cwd }).status, 0);
  for (const changed of [{}, { ...overrides, "glob@>=9.0.0 <=14.0.1": "13.0.6" }]) {
    fs.writeFileSync(workspace, JSON.stringify({ overrides: changed }));
    const result = spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /security override/);
  }
  fs.writeFileSync(workspace, JSON.stringify({ overrides }));
  const withoutParentRule = { ...overrides };
  delete withoutParentRule["typescript-eslint"];
  fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({
    workspaces: ["workspace"], overrides: withoutParentRule,
  }));
  const result = spawnSync(process.execPath, [checker], { cwd, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /explicit typescript-eslint/);
});
