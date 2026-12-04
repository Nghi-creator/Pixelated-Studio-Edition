import test from "node:test";
import assert from "node:assert/strict";
import {shortEffectOptions,MODE} from "./shortEffect.mjs";
test("short effects cannot dispatch cadence or select a different dose/source",()=>{
 const option={condition:"control",producerRevision:"a".repeat(40)};
 assert.equal(shortEffectOptions(undefined,"production-admission"),null);
 for(const condition of ["control","host_contention","stage_pacing"])assert.deepEqual(shortEffectOptions({...option,condition},MODE),{...option,condition});
 for(const mode of ["production-admission","engineering-game-action-cost-v2"])assert.throws(()=>shortEffectOptions(option,mode));
 for(const value of [null,{...option,workers:2},{...option,producerRevision:[option.producerRevision]},{...option,condition:"stronger"}])assert.throws(()=>shortEffectOptions(value,MODE));
});
