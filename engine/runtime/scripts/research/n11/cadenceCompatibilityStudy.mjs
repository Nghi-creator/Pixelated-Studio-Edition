/** Two fixed fresh compatibility cases; a stopped ledger is never resumed. */
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {METHOD, ORDER} from "./protocols/cadenceCompatibility.mjs";
import {nativeSoftwareIdentity} from "../n10/shared/researchSources.mjs";

const runtime = fileURLToPath(new URL("../../../", import.meta.url));
const own = fileURLToPath(import.meta.url);
const core = path.resolve(runtime, "../../../latency_fingerprinting");
const sha = data => createHash("sha256").update(data).digest("hex");

export function decodePlan(raw) {
  if (raw.length > 65536) throw Error("bounded compatibility plan required");
  const plan = JSON.parse(raw);
  if (plan.schema_version !== "n11-cadence-compatibility-plan-v1" || plan.method !== METHOD ||
      typeof plan.study_id !== "string" || !/^study-[1-9][0-9]{0,8}$/.test(plan.study_id) || typeof plan.image !== "string" || !/^sha256:[a-f0-9]{64}$/.test(plan.image) ||
      typeof plan.producer_revision !== "string" || !/^[a-f0-9]{40}$/.test(plan.producer_revision) || !Array.isArray(plan.slots) || plan.slots.length !== 2 ||
      plan.slots.some((s,i) => s.mode !== ORDER[i] || typeof s.source_id !== "string" || !/^[a-f0-9]{32}$/.test(s.source_id)) ||
      plan.slots[0].source_id === plan.slots[1].source_id || !Array.isArray(plan.excluded_source_ids) ||
      plan.excluded_source_ids.length < 14 || plan.excluded_source_ids.length > 512 ||
      plan.excluded_source_ids.some(s=>typeof s!=="string" || !/^[a-f0-9]{32}$/.test(s)) ||
      plan.slots.some(s=>plan.excluded_source_ids.includes(s.source_id))) throw Error("exact two-case compatibility plan required");
  return plan;
}

export async function validateReview(raw, review, execute=false, identity=()=>nativeSoftwareIdentity(runtime)) {
  const plan = decodePlan(raw);
  if (review.method !== METHOD || review.maximum_acquisitions !== 2 || review.plan_sha256 !== sha(raw)) throw Error("reviewed source/plan changed");
  await checkSourcePins(review,{identity,operator:own});
  if (execute && (review.acquisition_authority !== true || review.state !== "reviewed_for_execution")) throw Error("collection review pending");
  return plan;
}

export async function checkSourcePins(review,{identity=()=>nativeSoftwareIdentity(runtime),operator=own}={}) {
  if(review.operator_sha256!==sha(await fs.readFile(operator)) || !/^[a-f0-9]{64}$/.test(review.software_sha256||"") ||
     review.software_sha256!==await identity())throw Error("reviewed source changed");
  const pins = Object.entries(review.core_source_sha256 || {});
  const sourceRoot=path.join(core,"src/latency_fingerprinting");
  const required=(await fs.readdir(sourceRoot,{recursive:true})).filter(p=>p.endsWith(".py")).map(p=>path.join(sourceRoot,p));
  if (pins.length < required.length || pins.length > 256 || !required.every(p=>Object.hasOwn(review.core_source_sha256,p))) throw Error("complete consumer source pins required");
  for (const [p,h] of pins) {
    if (!path.isAbsolute(p) || !/^[a-f0-9]{64}$/.test(h) || sha(await fs.readFile(p)) !== h) throw Error("consumer source changed");
  }
}

async function inspect(report, output) {
  const result = spawnSync(path.join(core,".venv/bin/python"), ["-m","latency_fingerprinting","inspect-cadence-compatibility","--report",report,"--output",output],
    {cwd:core,timeout:20000,encoding:"utf8",maxBuffer:65536});
  if (result.error || result.status !== 0) throw Error("detached compatibility inspection unavailable");
  return JSON.parse(await fs.readFile(output,"utf8"));
}

export async function runStudy(raw, review, output, {runner, assessor=inspect, identity}={}) {
  const plan = await validateReview(raw,review,true,identity);
  if (!path.isAbsolute(output)) throw Error("exclusive absolute study directory required");
  runner ||= (await import("../n10/browser/nativeBrowserAcceptance.mjs")).runNativeBrowserAcceptance;
  await fs.mkdir(output,{mode:0o700});
  await fs.writeFile(path.join(output,"plan.json"),raw,{flag:"wx",mode:0o600});
  await fs.writeFile(path.join(output,"review.json"),JSON.stringify(review,null,2)+"\n",{flag:"wx",mode:0o600});
  const index={schema_version:"n11-cadence-compatibility-index-v1",study_id:plan.study_id,plan_sha256:sha(raw),state:"running",
    slots:plan.slots.map(s=>({...s,state:"unstarted"}))};
  let cancelled=false;
  const stop=()=>{cancelled=true;};
  const checkpoint=async()=>{
    const pending=path.join(output,"index.pending");
    await fs.writeFile(pending,JSON.stringify(index,null,2)+"\n",{flag:"wx",mode:0o600});
    await fs.rename(pending,path.join(output,"index.json"));
  };
  process.on("SIGINT",stop); process.on("SIGTERM",stop);
  try {
    await checkpoint();
    for (let i=0;i<plan.slots.length;i++) {
      if(cancelled){index.state="stopped";index.reason="interrupted";break;}
      await validateReview(raw,review,true,identity);
      const slot=index.slots[i]; slot.state="running"; await checkpoint();
      try {
        const result=await runner(plan.image,slot.mode,{cadenceCompatibility:{producerRevision:plan.producer_revision}});
        const name=`slot-${i+1}.json`;
        await fs.writeFile(path.join(output,name),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
        slot.report=name; slot.raw_sha256=sha(await fs.readFile(path.join(output,name)));
        if(result.status!=="passed")throw Error("incomplete compatibility acquisition");
        const screen=await assessor(path.join(output,name),path.join(output,`slot-${i+1}-inspection.json`));
        if(screen.method!==METHOD || !["met","not_met"].includes(screen.state) || screen.scientific_acceptance!==false)throw Error("invalid detached compatibility screen");
        slot.state=screen.state==="met"?"verified":"verified_negative";
        await validateReview(raw,review,true,identity);
        if(screen.state!=="met"){index.state="stopped";index.reason="negative_screen";break;}
      } catch(error) {
        slot.state="failed_or_uncertain";slot.reason=error.message;
        if(error.acquisition)await fs.writeFile(path.join(output,`slot-${i+1}-failed.json`),JSON.stringify(error.acquisition,null,2)+"\n",{flag:"wx",mode:0o600});
        index.state="stopped";break;
      } finally {await checkpoint();}
    }
    if(index.slots.every(s=>s.state==="verified"))index.state="completed";
  } catch(error) {index.state="stopped";index.reason=error.message;}
  finally {try{await checkpoint();}finally{process.off("SIGINT",stop);process.off("SIGTERM",stop);}}
  return index;
}

if (process.argv[1] && path.resolve(process.argv[1]) === own) {
  try {
    const [mode,planPath,reviewPath,output]=process.argv.slice(2);
    if(!["--validate-only","--execute-reviewed-study"].includes(mode) || !planPath || !reviewPath || mode==="--execute-reviewed-study"&&!output)throw Error("use --validate-only|--execute-reviewed-study PLAN REVIEW [NEW_OUTPUT_DIRECTORY]");
    const raw=await fs.readFile(planPath); const review=JSON.parse(await fs.readFile(reviewPath,"utf8"));
    const plan=await validateReview(raw,review,mode==="--execute-reviewed-study");
    const result=mode==="--validate-only"?{state:"validated",study_id:plan.study_id,acquisitions_started:0,acquisition_authority:review.acquisition_authority===true}:await runStudy(raw,review,output);
    console.log(JSON.stringify(result,null,2)); if(result.state==="stopped")process.exitCode=1;
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
