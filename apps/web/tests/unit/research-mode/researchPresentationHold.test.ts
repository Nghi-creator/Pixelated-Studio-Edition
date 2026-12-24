import assert from "node:assert/strict";
import test from "node:test";
import { presentationWitness } from "../../../src/features/player/research/researchPresentationHold.ts";
const start = 100_000;
const rows = Array.from({length: 600}, (_, i) => ({capturedAtMs:start+100*i,waitedMs:84}));
test("presentation proof requires real draw submissions across every window", () => {
  assert.equal(presentationWitness(rows,start,80,false).failed,false);
  assert.deepEqual(presentationWitness(rows,start,80,false).windowFrames,[100,100,100,100,100,100]);
  assert.equal(presentationWitness(rows.slice(0,500),start,80,false).failed,true);
  assert.equal(presentationWitness([{...rows[0]!,waitedMs:40},...rows.slice(1)],start,80,false).failed,true);
  assert.equal(presentationWitness(rows,start,80,true).failed,true);
});
