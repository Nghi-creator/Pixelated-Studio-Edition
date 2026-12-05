/** Four fixed off/on/off cases; valid negatives continue, missing evidence stops. */
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {METHOD,MODE,ORDER} from "./protocols/shortEffect.mjs";
import {checkSourcePins} from "./cadenceCompatibilityStudy.mjs";

const own=fileURLToPath(import.meta.url);
const core=fileURLToPath(new URL("../../../../../../latency_fingerprinting/",import.meta.url));
const sha=x=>createHash("sha256").update(x).digest("hex");
const sourceId=s=>typeof s==="string"&&/^[a-f0-9]{32}$/.test(s);
export function decodePlan(raw){
  if(raw.length>65536)throw Error("bounded short-effect plan required");
  const p=JSON.parse(raw);
  if(p.schema_version!=="n11-short-effect-plan-v1"||p.method!==METHOD||typeof p.study_id!=="string"||!/^study-[1-9][0-9]{0,8}$/.test(p.study_id)||
     typeof p.image!=="string"||!/^sha256:[a-f0-9]{64}$/.test(p.image)||typeof p.producer_revision!=="string"||!/^[a-f0-9]{40}$/.test(p.producer_revision)||
     !Array.isArray(p.slots)||p.slots.length!==4||p.slots.some((s,i)=>s.effect_condition!==ORDER[i]||s.mode!==MODE||!sourceId(s.source_id))||
     new Set(p.slots.map(s=>s.source_id)).size!==4||!Array.isArray(p.excluded_source_ids)||p.excluded_source_ids.length<37||p.excluded_source_ids.length>512||
     !p.excluded_source_ids.every(sourceId)||p.slots.some(s=>p.excluded_source_ids.includes(s.source_id)))throw Error("fixed fresh four-case short-effect plan required");
  return p;
}

export async function validateReview(raw,review,execute=false,identity){
  const plan=decodePlan(raw);
  if(review.method!==METHOD||review.maximum_acquisitions!==4||review.plan_sha256!==sha(raw))throw Error("exact short-effect review required");
  await checkSourcePins(review,{identity,operator:own});
  if(execute&&(review.state!=="reviewed_for_execution"||review.acquisition_authority!==true))throw Error("short-effect collection pending");
  return plan;
}

async function inspect(report,output){
  const result=spawnSync(path.join(core,".venv/bin/python"),["-m","latency_fingerprinting","inspect-short-effect-case","--report",report,"--output",output],{cwd:core,timeout:20000,maxBuffer:65536});
  if(result.error||result.status!==0)throw Error("short-effect inspection unavailable");
  return JSON.parse(await fs.readFile(output,"utf8"));
}

export async function runStudy(raw,review,output,{runner,assessor=inspect,identity}={}){
  const plan=await validateReview(raw,review,true,identity);
  if(!path.isAbsolute(output))throw Error("new absolute short-effect output required");
  runner||=(await import("../n10/browser/nativeBrowserAcceptance.mjs")).runNativeBrowserAcceptance;
  await fs.mkdir(output,{mode:0o700});
  const reviewRaw=Buffer.from(JSON.stringify(review,null,2)+"\n");
  await fs.writeFile(path.join(output,"plan.json"),raw,{flag:"wx",mode:0o600});
  await fs.writeFile(path.join(output,"review.json"),reviewRaw,{flag:"wx",mode:0o600});
  const index={schema_version:"n11-short-effect-index-v1",study_id:plan.study_id,plan_sha256:sha(raw),review_sha256:sha(reviewRaw),state:"running",slots:plan.slots.map(s=>({...s,state:"unstarted"}))};
  let cancelled=false;const stop=()=>{cancelled=true;};
  let context=null;const generations=new Set();
  const save=async()=>{const p=path.join(output,"index.pending");await fs.writeFile(p,JSON.stringify(index,null,2)+"\n",{flag:"wx",mode:0o600});await fs.rename(p,path.join(output,"index.json"));};
  process.on("SIGINT",stop);process.on("SIGTERM",stop);
  try{
    await save();
    for(let i=0;i<4;i++){
      if(cancelled){index.state="stopped";index.reason="interrupted";break;}
      await validateReview(raw,review,true,identity);
      const slot=index.slots[i];slot.state="running";await save();
      try{
        const result=await runner(plan.image,slot.mode,{shortEffect:{condition:slot.effect_condition,producerRevision:plan.producer_revision}});
        slot.report=`slot-${i+1}.json`;
        const report=path.join(output,slot.report);await fs.writeFile(report,JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});slot.raw_sha256=sha(await fs.readFile(report));
        if(result.status!=="passed")throw Error("short-effect acquisition incomplete");
        if(result.context?.image!==plan.image||result.context?.software_hash!==review.software_sha256||
           result.short_effect?.method!==METHOD||result.short_effect?.producer_revision!==plan.producer_revision||
           result.short_effect?.effect_condition!==slot.effect_condition||typeof result.browser!=="string")throw Error("short-effect source mismatch");
        const current=JSON.stringify([result.context,result.browser]);
        if(context!==null&&context!==current)throw Error("short-effect context drift");
        context=current;
        const screened=await assessor(report,path.join(output,`slot-${i+1}-inspection.json`));
        if(screened.method!==METHOD||screened.state!=="available"||screened.effect_condition!==slot.effect_condition||!["met","not_met"].includes(screened.health_screen)||screened.scientific_acceptance!==false||screened.impairment_qualified!==false)throw Error("invalid short-effect evidence");
        if(!screened.bindings||Object.keys(screened.bindings).sort().join(",")!=="first,second")throw Error("short-effect bindings missing");
        for(const g of Object.values(screened.bindings)){
          if(!g||Object.keys(g).sort().join(",")!=="owner,peer,pipeline"||!Object.values(g).every(v=>typeof v==="string"&&v.length>0))throw Error("invalid short-effect generation");
          const key=JSON.stringify([g.owner,g.pipeline,g.peer]);
          if(generations.has(key))throw Error("short-effect generation reused");generations.add(key);
        }
        slot.state=screened.health_screen==="met"?"verified":"verified_negative";
        await validateReview(raw,review,true,identity);
      }catch(error){
        slot.state="failed_or_uncertain";slot.reason=error.message;index.state="stopped";
        if(error.acquisition)await fs.writeFile(path.join(output,`slot-${i+1}-failed.json`),JSON.stringify(error.acquisition,null,2)+"\n",{flag:"wx",mode:0o600});
        break;
      }finally{await save();}
    }
    if(index.slots.every(s=>["verified","verified_negative"].includes(s.state)))index.state="completed";
  }catch(error){index.state="stopped";index.reason=error.message;}
  finally{try{await save();}finally{process.off("SIGINT",stop);process.off("SIGTERM",stop);}}
  return index;
}

if(process.argv[1]&&path.resolve(process.argv[1])===own){
  try{
    const [mode,p,r,out]=process.argv.slice(2);
    if(!["--validate-only","--execute-reviewed-study"].includes(mode)||!p||!r||mode==="--execute-reviewed-study"&&!out)throw Error("use --validate-only|--execute-reviewed-study PLAN REVIEW [NEW_OUTPUT]");
    const raw=await fs.readFile(p);const review=JSON.parse(await fs.readFile(r,"utf8"));
    const plan=await validateReview(raw,review,mode==="--execute-reviewed-study");
    const result=mode==="--validate-only"?{state:"validated",study_id:plan.study_id,acquisitions_started:0,acquisition_authority:review.acquisition_authority===true}:await runStudy(raw,review,out);
    console.log(JSON.stringify(result,null,2));if(result.state==="stopped")process.exitCode=1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
