import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { randomBytes } from "crypto";
import { fork } from "child_process";
import { getSafeEnv } from "../docker/client";
import { createCompanionLaunchTicket } from "../companion/invite/inviteState";
import { createCalibrationAttemptIndex } from "./calibrationAttemptIndex";
import type { ResearchStartHandler, ResearchStatus } from "../companion/types";

export function createDesktopResearchStart(userDataPath: () => string, switchImage?: (image:string)=>Promise<void>): ResearchStartHandler {
  const statuses=new Map<string,ResearchStatus>();
  const calibrationAttempts=createCalibrationAttemptIndex(id=>statuses.get(id));
  let backgroundActive=false;
  const launch:ResearchStartHandler=async ({game,condition,mode,repeat,calibration}) => {
    // An explicitly retried training slot may already own a running/saved
    // worker even when its original POST response never arrived.
    if(calibration) {
      const existing=calibrationAttempts.resume({calibration,condition,game});
      if(existing)return {backgroundRunId:existing};
    }
    if(backgroundActive)throw Error("Background research is already running");
    const packaged=process.resourcesPath ? path.join(process.resourcesPath,"research-runner") : "";
    const checkout=path.resolve(__dirname,"../../../../../");
    const candidates=[packaged,checkout].filter(Boolean);
    const root=candidates.find(candidate=>fs.existsSync(path.join(candidate,"scripts/research/acquisition/nativeRun.mjs")));
    if (!root) throw Error("Research runner not packaged");
    const executable=path.join(root,"scripts/research/acquisition/nativeRun.mjs");
    const module=await import(pathToFileURL(executable).href) as {desktopResearchRuntime(condition:string):{ready:true}|{ready:false;image:string};startDesktopResearch(request:{game:string;condition:string;outputRoot:string;repeat:number}):Promise<{launchUrl:string}>};
    const runtime=module.desktopResearchRuntime(condition);
    if (!runtime.ready) {
      if (!switchImage) throw Error("Research image switch unavailable");
      await switchImage(runtime.image);
      return {preparing:true};
    }
    const researchRoot=root===packaged ? path.join(userDataPath(),"research") : path.join(root,"local");
    const outputRoot=calibration ? path.join(researchRoot,"calibration",calibration.batchId,"acquisitions") : path.join(researchRoot,"acquisitions");
    if(calibration) {
      fs.mkdirSync(outputRoot,{recursive:true,mode:0o700});
      // Never relaunch a slot already committed to disk, even if the browser lost the POST response.
      for(const folder of fs.readdirSync(outputRoot)) {
        const receiptPath=path.join(outputRoot,folder,"case-01-receipt.json");
        if(!fs.existsSync(receiptPath))continue;
        const receipt=JSON.parse(fs.readFileSync(receiptPath,"utf8"));
        if(receipt.released===true && receipt.condition===condition && receipt.calibration?.batchId===calibration.batchId &&
          receipt.calibration?.sweep===calibration.sweep && receipt.qualificationOnly===false)throw Error("Calibration slot already saved");
      }
    }
    if(mode==="background") {
      const env={...getSafeEnv()};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
      const { resolveResearchExecutable } = await import(pathToFileURL(path.join(root,"research/shared/runtime/executables.mjs")).href) as {
        resolveResearchExecutable(kind:"node",options:{env:NodeJS.ProcessEnv}):string;
      };
      const node=resolveResearchExecutable("node",{env});
      const worker=path.join(root,"scripts/research/acquisition/backgroundWorker.mjs");
      if(!fs.existsSync(worker))throw Error("Background worker not packaged");
      const id=randomBytes(16).toString("hex");
      const attemptDir=calibration?path.join(path.dirname(outputRoot),"attempts"):undefined;
      if(attemptDir) {
        fs.mkdirSync(attemptDir,{recursive:true,mode:0o700});
        fs.writeFileSync(path.join(attemptDir,id+".json"),JSON.stringify({calibration:{...calibration,role:"training"},condition,game,startedAt:new Date().toISOString()},null,2),{flag:"wx",mode:0o600});
      }
      if(statuses.size>=16){
        const oldest=statuses.keys().next().value!;
        statuses.delete(oldest);
        calibrationAttempts.forget(oldest);
      }
      const child=fork(worker,[],{execPath:node,execArgv:[],env,detached:true,stdio:["ignore","ignore","ignore","ipc"]});
      backgroundActive=true;
      try {
        await new Promise<void>((resolve,reject)=>{
          let admitted=false;
          let saved: ResearchStatus | undefined;
          const timer=setTimeout(()=>{if(!admitted){if(child.connected)child.disconnect();reject(Error("Background runner startup timed out"));}},20000);
          child.on("message",(message:unknown)=>{
            if(!message||typeof message!=="object"||!("state" in message))return;
            if(message.state==="running"&&!admitted){admitted=true;clearTimeout(timer);statuses.set(id,{state:"running"});resolve();}
            else if(message.state === "saved" && ("folder" in message) && typeof message.folder === "string" && /^native-[A-Za-z0-9-]+$/.test(message.folder)
              && "runHash" in message && typeof message.runHash === "string" && /^[a-f0-9]{64}$/.test(message.runHash)
              && "sessionHash" in message && typeof message.sessionHash === "string" && /^[a-f0-9]{64}$/.test(message.sessionHash)) {
              saved = { state:"saved", folder:message.folder, condition, runHash:message.runHash, sessionHash:message.sessionHash, ...(calibration?{calibration}:{}) };
            }
            else if(message.state==="failed"){statuses.set(id,{state:"failed"});if(!admitted){clearTimeout(timer);reject(Error("Background runner failed"));}}
          });
          child.once("error",error=>{clearTimeout(timer);backgroundActive=false;statuses.set(id,{state:"failed"});reject(error);});
          child.once("exit",(code)=>{clearTimeout(timer);backgroundActive=false;
            const outcome:ResearchStatus=code===0 && saved && statuses.get(id)?.state==="running" ? saved : {state:"failed"};
            statuses.set(id,outcome);
            if(attemptDir) {
              try{fs.writeFileSync(path.join(attemptDir,id+".outcome.json"),JSON.stringify({...outcome,exitCode:code,completedAt:new Date().toISOString()},null,2),{flag:"wx",mode:0o600});}
              catch{statuses.set(id,{state:"failed"});}
            }
            if(!admitted)reject(Error("Background runner exited"));});
          child.send({game,condition,repeat,outputRoot,profile:path.join(userDataPath(),"research","chrome-profile"),ticket:createCompanionLaunchTicket(),...(calibration?{calibration}:{})});
        });
      }catch(error){if(child.connected)child.disconnect();throw error;}
      if(calibration)calibrationAttempts.remember({calibration,condition,game},id);
      return {backgroundRunId:id};
    }
    return module.startDesktopResearch({game,condition,outputRoot,repeat});
  };
  let preparing = false;
  const start: ResearchStartHandler = async request => {
    if (preparing) throw Error("Research preparation already in progress");
    preparing = true;
    try { return await launch(request); }
    finally { preparing = false; }
  };
  start.status=id=>statuses.get(id);
  return start;
}
