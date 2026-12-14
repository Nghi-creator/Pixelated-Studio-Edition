import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {decodePlan,validateReview,runStudy} from "./stageObserverStudy.mjs";
import {METHOD,MODE,ORDER,observerContrastOptions} from "./protocols/stageObserverContrast.mjs";

const core=fileURLToPath(new URL("../../../../../../latency_fingerprinting/",import.meta.url));
const sha=x=>createHash("sha256").update(x).digest("hex");
async function fixture(){
  const plan={schema_version:"n11-stage-observer-plan-v1",method:METHOD,study_id:"study-1",image:"sha256:"+"a".repeat(64),producer_revision:"b".repeat(40),
    excluded_source_ids:Array.from({length:18},(_,i)=>(i+100).toString(16).padStart(32,"0")),slots:ORDER.map((arm,i)=>({arm,pair:i<2?"A":"B",source_id:String(i+1).repeat(32)}))};
  const raw=Buffer.from(JSON.stringify(plan));const pins={};const sourceRoot=path.join(core,"src/latency_fingerprinting");
  for(const p of (await fs.readdir(sourceRoot,{recursive:true})).filter(p=>p.endsWith(".py"))){const name=path.join(sourceRoot,p);pins[name]=sha(await fs.readFile(name));}
  const review={method:METHOD,maximum_acquisitions:4,plan_sha256:sha(raw),operator_sha256:sha(await fs.readFile(new URL("./stageObserverStudy.mjs",import.meta.url))),software_sha256:"c".repeat(64),core_source_sha256:pins,state:"reviewed_for_execution",acquisition_authority:true};
  return {plan,raw,review,identity:async()=>"c".repeat(64)};
}

test("contrast cannot select receiver-off, action or open options",()=>{
  const options={arm:"off",producerRevision:"a".repeat(40)};
  assert.equal(observerContrastOptions(undefined,"production-admission"),null);
  for(const arm of ORDER)assert.deepEqual(observerContrastOptions({...options,arm},MODE),{...options,arm});
  for(const mode of ["observer-moving-off","production-admission","engineering-game-action-cost-v2"])assert.throws(()=>observerContrastOptions(options,mode));
  for(const bad of [{...options,arm:false},{...options,disableReceiver:true},{...options,producerRevision:[options.producerRevision]}])assert.throws(()=>observerContrastOptions(bad,MODE));
});

test("exact four slots, exclusions and pending authority are enforced",async()=>{
  const {plan,raw,review,identity}=await fixture();
  await assert.rejects(()=>validateReview(raw,{...review,acquisition_authority:false},true,identity));
  for(const slots of [plan.slots.slice(0,2),[...plan.slots].reverse(),plan.slots.map(s=>({...s,source_id:"a".repeat(32)}))])assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,slots}))));
  assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,excluded_source_ids:[plan.slots[0].source_id,...plan.excluded_source_ids]}))));
});

for(const failure of [null,"execution","missing_evidence","source_drift"])test(`four-case ledger retains negatives and handles ${failure}`,async()=>{
  const {raw,review,identity}=await fixture();const directory=await fs.mkdtemp(path.join(os.tmpdir(),"stage-observer-test-"));const modes=[];let drift=false;
  try{
    const result=await runStudy(raw,review,path.join(directory,"new"),{identity:async()=>drift?"d".repeat(64):identity(),
      runner:async(image,mode,options)=>{assert.equal(mode,MODE);modes.push(options.stageObserverContrast.arm);if(failure==="execution"&&modes.length===2){const e=Error("cleanup unconfirmed");e.acquisition={status:"failed",original:true};throw e;}return {status:"passed"};},
      assessor:async()=>{if(failure==="missing_evidence"&&modes.length===2)throw Error("counter missing");if(failure==="source_drift"&&modes.length===2)drift=true;return {method:METHOD,state:"available",arm:modes.at(-1),shared_health:"not_met",scientific_acceptance:false};}});
    assert.deepEqual(modes,failure?ORDER.slice(0,2):ORDER);
    assert.equal(result.state,failure?"stopped":"completed");
    assert.equal(result.slots[0].state,"verified_negative");
    if(failure)assert.equal(result.slots[2].state,"unstarted");else assert.ok(result.slots.every(s=>s.state==="verified_negative"));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,"new/index.json"))),result);
    if(failure==="execution")assert.equal(JSON.parse(await fs.readFile(path.join(directory,"new/slot-2-failed.json"))).original,true);
    await assert.rejects(()=>runStudy(raw,review,path.join(directory,"new"),{identity,runner:async()=>{throw Error("must not resume");}}));
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
