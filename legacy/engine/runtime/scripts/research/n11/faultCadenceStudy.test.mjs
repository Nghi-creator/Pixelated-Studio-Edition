import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {decodePlan,validateReview,runStudy} from "./faultCadenceStudy.mjs";
import {METHOD} from "./protocols/faultCadence.mjs";
const ORDER=[{fault_condition:"host_contention",mode:"engineering-game-unchanged-cost-v2"},{fault_condition:"host_contention",mode:"engineering-game-action-cost-v2"},{fault_condition:"stage_pacing",mode:"engineering-game-unchanged-cost-v2"},{fault_condition:"stage_pacing",mode:"engineering-game-action-cost-v2"}];

const core=fileURLToPath(new URL("../../../../../../latency_fingerprinting/",import.meta.url));
const sha=x=>createHash("sha256").update(x).digest("hex");
async function fixture(){
  const plan={schema_version:"n11-fault-cadence-plan-v1",method:METHOD,study_id:"study-1",image:"sha256:"+"a".repeat(64),producer_revision:"b".repeat(40),
    excluded_source_ids:Array.from({length:29},(_,i)=>(i+100).toString(16).padStart(32,"0")),slots:ORDER.map((slot,i)=>({...slot,source_id:String(i+1).repeat(32)}))};
  const raw=Buffer.from(JSON.stringify(plan));const pins={};const sourceRoot=path.join(core,"src/latency_fingerprinting");
  for(const p of (await fs.readdir(sourceRoot,{recursive:true})).filter(p=>p.endsWith(".py"))){const name=path.join(sourceRoot,p);pins[name]=sha(await fs.readFile(name));}
  const review={method:METHOD,maximum_acquisitions:4,plan_sha256:sha(raw),operator_sha256:sha(await fs.readFile(new URL("./faultCadenceStudy.mjs",import.meta.url))),software_sha256:"c".repeat(64),core_source_sha256:pins,state:"reviewed_for_execution",acquisition_authority:true};
  return {plan,raw,review,identity:async()=>"c".repeat(64)};
}

test("exact four slots, exclusions and pending authority are enforced",async()=>{
  const {plan,raw,review,identity}=await fixture();
  await assert.rejects(()=>validateReview(raw,{...review,acquisition_authority:false},true,identity));
  for(const slots of [plan.slots.slice(0,2),[...plan.slots].reverse(),plan.slots.map(s=>({...s,source_id:"a".repeat(32)}))])assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,slots}))));
  assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,excluded_source_ids:[plan.slots[0].source_id,...plan.excluded_source_ids]}))));
});

for(const failure of [null,"execution","missing_evidence","source_drift","mechanism","context_drift","generation_reuse"])test(`four-case ledger retains negatives and handles ${failure}`,async()=>{
  const {raw,review,identity}=await fixture();const directory=await fs.mkdtemp(path.join(os.tmpdir(),"stage-observer-test-"));const modes=[];let drift=false;
  try{
    const result=await runStudy(raw,review,path.join(directory,"new"),{identity:async()=>drift?"d".repeat(64):identity(),
      runner:async(image,mode,options)=>{modes.push({mode,fault_condition:options.faultCadence.condition});if(failure==="execution"&&modes.length===2){const e=Error("cleanup unconfirmed");e.acquisition={status:"failed",original:true};throw e;}return {status:"passed",context:{image,software_hash:review.software_sha256},browser:failure==="context_drift"&&modes.length===2?"changed":"fixed-browser",fault_cadence:{method:METHOD,producer_revision:"b".repeat(40),fault_condition:options.faultCadence.condition}};},
      assessor:async()=>{if(failure==="missing_evidence"&&modes.length===2)throw Error("counter missing");if(failure==="source_drift"&&modes.length===2)drift=true;return {method:METHOD,state:"available",fault_condition:modes.at(-1).fault_condition,cadence_condition:modes.at(-1).mode.includes("action-cost")?"action":"unchanged",coexistence:failure==="mechanism"&&modes.length===2?"insufficient_stage_support":"verified",health_screen:"not_met",bindings:Object.fromEntries(["first","second"].map(peer=>[peer,{owner:"owner",pipeline:`pipe-${failure==="generation_reuse"?1:modes.length}-${peer}`,peer}])),scientific_acceptance:false};}});
    assert.deepEqual(modes,failure?ORDER.slice(0,2):ORDER);
    assert.equal(result.state,failure?"stopped":"completed");
    assert.equal(result.slots[0].state,"verified_negative");
    if(failure)assert.equal(result.slots[2].state,"unstarted");else assert.ok(result.slots.every(s=>s.state==="verified_negative"));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,"new/index.json"))),result);
    if(failure==="execution")assert.equal(JSON.parse(await fs.readFile(path.join(directory,"new/slot-2-failed.json"))).original,true);
    await assert.rejects(()=>runStudy(raw,review,path.join(directory,"new"),{identity,runner:async()=>{throw Error("must not resume");}}));
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
