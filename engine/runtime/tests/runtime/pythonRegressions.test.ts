import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { sep } from "node:path";
import test from "node:test";

test("Python discovery exercises every runtime test module", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "tests/python", "-v"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 120000,
      // The private writer rejects symlinked ancestors, including macOS /var.
      env: { ...process.env, TMPDIR: realpathSync(tmpdir()) },
    },
  );
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran [1-9]\d* tests/);
  // A missing package marker can silently drop a whole subtree from unittest.
  for (const file of globSync("**/test_*.py", { cwd: "tests/python" })) {
    const moduleName = file.slice(0, -3).split(sep).join(".");
    assert.ok(result.stderr.includes(`(${moduleName}.`), `Undiscovered Python tests in ${file}`);
  }
});
