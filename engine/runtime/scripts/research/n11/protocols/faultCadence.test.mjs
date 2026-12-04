import assert from "node:assert/strict";
import test from "node:test";
import {faultCadenceOptions} from "./faultCadence.mjs";
test("fault coexistence is a closed fixture-only option",()=>{
  const option={condition:"stage_pacing",producerRevision:"a".repeat(40)};
  assert.equal(faultCadenceOptions(undefined,"production-admission"),null);
  assert.deepEqual(faultCadenceOptions(option,"engineering-game-action-cost-v2"),option);
  for(const value of [null,{...option,workers:8},{...option,condition:"other"},{...option,producerRevision:"unknown"},{...option,producerRevision:[option.producerRevision]}])assert.throws(()=>faultCadenceOptions(value,"engineering-game-action-cost-v2"));
  for(const mode of ["production-admission","engineering-game-action-cost","engineering-n11-paired-observation"])assert.throws(()=>faultCadenceOptions(option,mode));
});
