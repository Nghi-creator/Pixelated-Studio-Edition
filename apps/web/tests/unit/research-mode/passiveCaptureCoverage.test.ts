import assert from "node:assert/strict";
import test from "node:test";
import { passiveCaptureCoverageError } from "../../../src/features/research-mode/run/passiveCaptureCoverage.ts";

const start = 1_000_000;
const times = () => Array.from({ length: 60 }, (_, i) => start + 250 + i * 1_000);

test("real one-second sampling need not land on any exact cut", () => {
  assert.equal(passiveCaptureCoverageError(times(), start), null);
});

test("nine and eleven in neighboring windows are allowed", () => {
  const t = times();
  t[8] = start + 8750; t[9] = start + 10000;
  assert.equal(passiveCaptureCoverageError(t, start), null);
});

test("missing final row or clustered samples remain invalid", () => {
  assert.match(passiveCaptureCoverageError(times().slice(0, -1), start)!, /59 of 60/);
  const t = times();
  t[5] = start + 5851;
  assert.match(passiveCaptureCoverageError(t, start)!, /missing or unordered/);
  const clustered = [...times().slice(0, 3), ...Array.from({length: 17}, (_, i) => start + 10000 + i * 500), ...times().slice(20)];
  assert.match(passiveCaptureCoverageError(clustered, start)!, /window counts/);
  assert.match(passiveCaptureCoverageError([...times(), start + 60000], start)!, /outside/);
});
