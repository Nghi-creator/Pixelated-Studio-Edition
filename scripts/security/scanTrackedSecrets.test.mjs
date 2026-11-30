import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scanner = fileURLToPath(new URL("./scanTrackedSecrets.mjs", import.meta.url));

test("secret scan reports filenames without disclosing matching contents", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "tracked-secret-test-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "--quiet"], { cwd });
  const filename = "config with\nnewline.txt";
  const token = ["ghp", "_", "a".repeat(30)].join("");
  fs.writeFileSync(path.join(cwd, filename), `credential=${token}\n`);
  execFileSync("git", ["add", "--", filename], { cwd });
  const result = spawnSync(process.execPath, [scanner], { cwd, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(JSON.stringify([filename])));
  assert.ok(!`${result.stdout}${result.stderr}`.includes(token));
  fs.writeFileSync(path.join(cwd, filename), "ordinary configuration\n");
  assert.equal(spawnSync(process.execPath, [scanner], { cwd }).status, 0);
});

test("secret scan fails closed when Git cannot scan the repository", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "secret-scan-no-repo-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [scanner], { cwd, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trim(), "Tracked secret scan could not complete.");
});
