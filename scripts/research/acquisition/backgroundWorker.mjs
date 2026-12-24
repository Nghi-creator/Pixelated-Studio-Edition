// The paired desktop starts the very same standalone Node runner used by the
// qualified CLI. Private IPC carries the bounded request and the short-lived
// pairing capability; no shell, browser credential copying or visible window.
import { prepareBackgroundResearch } from "./nativeRun.mjs";
import { qualificationCases } from "../../../research/cases/registry.mjs";
import path from "node:path";
let session, disconnected=false, started=false;
process.on("disconnect",()=>{disconnected=true;session?.cancel();});
process.on("SIGTERM",()=>{disconnected=true;session?.cancel();});
process.once("message",async request=>{
  if(started)return;started=true;
  try {
    if(!request||!qualificationCases.includes(request.condition)||!/^[-A-Za-z0-9_]{1,100}$/.test(request.game)||!Number.isInteger(request.repeat)||request.repeat<1||request.repeat>8||(request.condition!=="normal_playback"&&request.repeat!==1)||!path.isAbsolute(request.outputRoot)||!/^[A-Za-z0-9_-]{32}$/.test(request.ticket))throw Error("Invalid request");
    session=await prepareBackgroundResearch({game:request.game,condition:request.condition,repeat:request.repeat,outputRoot:request.outputRoot,createPairingTicket:()=>request.ticket});
    if(disconnected)session.cancel();else process.send?.({state:"running"});
    const result=await session.completed;
    if(process.connected)process.send?.({state:"saved",folder:path.basename(result.output)});
  }catch{if(process.connected)process.send?.({state:"failed"});process.exitCode=1;}
  finally{if(process.connected)process.disconnect();}
});
