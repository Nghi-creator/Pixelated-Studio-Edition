import assert from "node:assert/strict";
import test from "node:test";
import { createCalibrationAttemptIndex } from "../../../main/engine/calibrationAttemptIndex";
import type { ResearchStatus } from "../../../main/companion/types";

const slot = {calibration:{batchId:"a".repeat(32),sweep:1},condition:"normal_playback",game:"game"};

test("lost calibration start response resumes the exact existing running or saved worker",()=>{
  let current: ResearchStatus = {state:"running"};
  const index=createCalibrationAttemptIndex(id=>id==="existing"?current:undefined);
  index.remember(slot,"existing");
  assert.equal(index.resume(slot),"existing");
  assert.equal(index.resume({...slot,calibration:{...slot.calibration,sweep:2}}),undefined);
  assert.equal(index.resume({...slot,condition:"fixed_relay_delay"}),undefined);
  assert.throws(()=>index.resume({...slot,game:"other"}),/another game/);
  current={state:"saved"};
  assert.equal(index.resume(slot),"existing");
});

test("failed or evicted attempts do not become accepted; failed slots may be retried",()=>{
  const statuses=new Map<string, ResearchStatus>([["failed",{state:"failed"}],["retry",{state:"running"}]]);
  const index=createCalibrationAttemptIndex(id=>statuses.get(id));
  index.remember(slot,"failed");
  assert.equal(index.resume(slot),undefined);
  index.remember(slot,"retry");
  assert.equal(index.resume(slot),"retry");
  index.forget("retry");
  assert.equal(index.resume(slot),undefined);
  index.remember(slot,"absent");
  assert.equal(index.resume(slot),undefined);
});
