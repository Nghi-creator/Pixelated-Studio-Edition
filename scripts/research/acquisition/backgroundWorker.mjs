// The paired desktop starts the very same standalone Node runner used by the
// qualified CLI. Private IPC carries the bounded request and the short-lived
// pairing capability; no shell, browser credential copying or visible window.
import { prepareBackgroundResearch } from "./nativeRun.mjs";
import protocol from "../../../research/config/protocol.json" with { type: "json" };
import { qualificationCases } from "../../../research/cases/registry.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
let session, disconnected=false, started=false;
process.on("disconnect",()=>{disconnected=true;session?.cancel();});
process.on("SIGTERM",()=>{disconnected=true;session?.cancel();});
process.once("message",async request=>{
  if(started)return;started=true;
  try {
    if(!request||!qualificationCases.includes(request.condition)||!/^[-A-Za-z0-9_]{1,100}$/.test(request.game)||!Number.isInteger(request.repeat)||request.repeat<1||request.repeat>8||(request.condition!=="normal_playback"&&request.repeat!==1)||!path.isAbsolute(request.outputRoot)||!/^[A-Za-z0-9_-]{32}$/.test(request.ticket))throw Error("Invalid request");
    const calibration=request.calibration;
    if(calibration && (typeof calibration.batchId!=="string"||!/^[a-f0-9]{32}$/.test(calibration.batchId)||
       !Number.isInteger(calibration.sweep)||calibration.sweep<1||calibration.sweep>protocol.calibrationSweeps||request.repeat!==1))throw Error("Invalid calibration request");
    if(request.profile !== undefined && (typeof request.profile !== "string" || !path.isAbsolute(request.profile) || path.basename(request.profile) !== "chrome-profile"))throw Error("Invalid research profile");
    session=await prepareBackgroundResearch({profile:request.profile,game:request.game,condition:request.condition,repeat:request.repeat,outputRoot:request.outputRoot,createPairingTicket:()=>request.ticket,calibration});
    if(disconnected)session.cancel();else process.send?.({state:"running"});
    const result=await session.completed;
    const receipt = JSON.parse(await readFile(path.join(result.output, "case-01-receipt.json"), "utf8"));
    if (receipt.condition !== request.condition || receipt.released !== true || receipt.qualificationOnly !== !calibration ||
        (calibration && (receipt.calibration?.batchId!==calibration.batchId||receipt.calibration?.sweep!==calibration.sweep||receipt.calibration?.role!=="training")) ||
        typeof receipt.runId !== "string" || !receipt.runId || typeof receipt.sessionId !== "string" || !receipt.sessionId) {
      throw Error("Invalid qualification receipt");
    }
    const digest = value => createHash("sha256").update(value).digest("hex");
    if (process.connected) process.send({
      state: "saved", folder: path.basename(result.output),
      runHash: digest(receipt.runId), sessionHash: digest(receipt.sessionId),
    });
  }catch{if(process.connected)process.send?.({state:"failed"});process.exitCode=1;}
  finally{if(process.connected)process.disconnect();}
});
