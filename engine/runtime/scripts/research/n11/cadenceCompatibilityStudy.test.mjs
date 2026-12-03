import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {decodePlan, validateReview, runStudy} from "./cadenceCompatibilityStudy.mjs";
import {METHOD, ORDER} from "./protocols/cadenceCompatibility.mjs";

const sha=x=>createHash("sha256").update(x).digest("hex");
const core=fileURLToPath(new URL("../../../../../../latency_fingerprinting/",import.meta.url));
async function fixture() {
  const plan={schema_version:"n11-cadence-compatibility-plan-v1",method:METHOD,study_id:"study-1",image:"sha256:"+"a".repeat(64),producer_revision:"b".repeat(40),excluded_source_ids:Array.from({length:14},(_,i)=>(i+100).toString(16).padStart(32,"0")),slots:ORDER.map((mode,i)=>({mode,source_id:String(i+1).repeat(32)}))};
  const raw=Buffer.from(JSON.stringify(plan));
  const pins={};
  const sourceRoot=path.join(core,"src/latency_fingerprinting");
  for(const name of (await fs.readdir(sourceRoot,{recursive:true})).filter(p=>p.endsWith(".py"))) {
    const p=path.join(sourceRoot,name); pins[p]=sha(await fs.readFile(p));
  }
  const review={method:METHOD,maximum_acquisitions:2,plan_sha256:sha(raw),operator_sha256:sha(await fs.readFile(new URL("./cadenceCompatibilityStudy.mjs",import.meta.url))),software_sha256:"c".repeat(64),core_source_sha256:pins,acquisition_authority:true,state:"reviewed_for_execution"};
  return {plan,raw,review,identity:async()=>"c".repeat(64)};
}

test("pending authority, reused IDs and reordering are rejected before output",async()=>{
  const {plan,raw,review,identity}=await fixture();
  await assert.rejects(()=>validateReview(raw,{...review,acquisition_authority:false},true,identity));
  assert.equal((await validateReview(raw,{...review,acquisition_authority:false},false,identity)).study_id,"study-1");
  assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,slots:[...plan.slots].reverse()}))));
  assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,slots:plan.slots.map(s=>({...s,source_id:"a".repeat(32)}))}))));
  assert.throws(()=>decodePlan(Buffer.from(JSON.stringify({...plan,excluded_source_ids:[plan.slots[0].source_id,...plan.excluded_source_ids]}))));
});

for(const kind of ["success","failure","negative","changed_source"])test(`ledger retains ${kind} without retries`,async()=>{
  const {raw,review,identity}=await fixture(); const root=await fs.mkdtemp(path.join(os.tmpdir(),"compat-study-test-"));
  let calls=0,changed=false;
  try {
    const result=await runStudy(raw,review,path.join(root,"new"),{identity:async()=>changed?"d".repeat(64):identity(),
      runner:async()=>{calls++; if(kind==="failure"){const e=Error("cleanup unconfirmed");e.acquisition={status:"failed",reason:"original"};throw e;} if(kind==="changed_source")changed=true;return {status:"passed",live_authority:false};},
      assessor:async()=>({method:METHOD,state:kind==="negative"?"not_met":"met",scientific_acceptance:false})});
    assert.equal(calls,kind==="success"?2:1);
    assert.equal(result.state,kind==="success"?"completed":"stopped");
    assert.equal(result.slots[1].state,kind==="success"?"verified":"unstarted");
    if(kind==="failure")assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,"new/slot-1-failed.json"))),{status:"failed",reason:"original"});
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,"new/index.json"))),result);
    await assert.rejects(()=>runStudy(raw,review,path.join(root,"new"),{identity,runner:async()=>{throw Error("must not retry");}}));
  } finally {await fs.rm(root,{recursive:true,force:true});}
});
