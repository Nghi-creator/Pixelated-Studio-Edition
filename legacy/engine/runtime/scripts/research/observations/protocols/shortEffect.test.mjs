import test from "node:test";
import assert from "node:assert/strict";
import {shortEffectOptions,MODE,METHOD,CPU_CONTRACT} from "./shortEffect.mjs";
test("short effects cannot dispatch cadence or select a different dose/source",()=>{
 const option={condition:"control",producerRevision:"a".repeat(40)};
 assert.equal(shortEffectOptions(undefined,"production-admission"),null);
 for(const condition of ["control","host_contention","stage_pacing"])assert.deepEqual(shortEffectOptions({...option,condition},MODE),{...option,condition});
 for(const mode of ["production-admission","engineering-game-action-cost-v2"])assert.throws(()=>shortEffectOptions(option,mode));
 for(const value of [null,{...option,workers:2},{...option,producerRevision:[option.producerRevision]},{...option,condition:"stronger"}])assert.throws(()=>shortEffectOptions(value,MODE));
});

test("prospective source names accounted CPU v2 explicitly",()=>{
 assert.equal(METHOD,"n11-owned-short-effect-witness-2.0.0");
 assert.equal(CPU_CONTRACT,"process-cpu-clock-per-monotonic-elapsed-v1");
});
