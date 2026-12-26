import { readFileSync } from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "http";
import { matchesCompanionRequestPath, readJsonBody, sendJson, serializeHeaderValue, setCompanionCorsHeaders } from "../httpUtils";
import { canUseRuntimeSwitchToken } from "./runtimeSwitchRoutes";
import type { ResearchStartHandler } from "../types";

const protocol = JSON.parse(readFileSync(path.join(__dirname, "../../../research-config.json"), "utf8")) as { cases: { id: string }[]; origins: { localPreview: string }; calibrationSweeps: number };
const CASES = new Set(protocol.cases.map(item => item.id));
const LOCAL_ORIGIN = protocol.origins.localPreview;

// Only the local paired host may request a known case. No arbitrary executable,
// filesystem path, image reference, or remote origin enters the runner.
export async function handleResearchRunRequest(req: IncomingMessage, res: ServerResponse, engineToken: string, start?: ResearchStartHandler) {
  if (!matchesCompanionRequestPath(req.url, "/research/run/start")) return false;
  const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "");
  if (!local || !setCompanionCorsHeaders(req,res,[LOCAL_ORIGIN])) {
    sendJson(res,403,{error:"Local research host required"});return true;
  }
  res.setHeader("access-control-allow-methods","POST, GET, OPTIONS");
  if (req.method==="OPTIONS") {res.writeHead(204);res.end();return true;}
  if (req.method!=="POST"&&req.method!=="GET") {sendJson(res,405,{error:"POST or GET required"});return true;}
  if (!canUseRuntimeSwitchToken(serializeHeaderValue(req.headers["x-engine-token"]),engineToken)) {
    sendJson(res,401,{error:"Paired host access required"});return true;
  }
  if (!start) {sendJson(res,503,{error:"Research runner is unavailable on this desktop"});return true;}
  if(req.method==="GET") {
    const id=new URL(req.url||"/",LOCAL_ORIGIN).searchParams.get("id");
    const status=id&&/^[a-f0-9]{32}$/.test(id)?start.status?.(id):undefined;
    sendJson(res,status?200:404,status||{error:"Research run not found"});return true;
  }
  try {
    const body=await readJsonBody(req) as {game?:unknown;condition?:unknown;mode?:unknown;repeat?:unknown;calibration?:unknown}|null;
    if (!body || Object.keys(body).some(k=>!["game","condition","mode","repeat","calibration"].includes(k)) || typeof body.game!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(body.game) ||
        typeof body.condition!=="string" || !CASES.has(body.condition) ||
        (body.mode!==undefined&&body.mode!=="visible"&&body.mode!=="background") ||
        (body.repeat!==undefined&&(!Number.isInteger(body.repeat)||Number(body.repeat)<1||Number(body.repeat)>8||(body.condition!=="normal_playback"&&body.repeat!==1)))) {
      sendJson(res,400,{error:"Invalid research case or game"});return true;
    }
    const slot=body.calibration as {batchId?:unknown;sweep?:unknown}|undefined;
    if(slot!==undefined && (!slot || typeof slot!=="object" || Object.keys(slot).some(k=>!["batchId","sweep"].includes(k)) ||
        typeof slot.batchId!=="string" || !/^[a-f0-9]{32}$/.test(slot.batchId) || !Number.isInteger(slot.sweep) ||
        Number(slot.sweep)<1 || Number(slot.sweep)>protocol.calibrationSweeps || body.mode!=="background" || Number(body.repeat??1)!==1)) {
      sendJson(res,400,{error:"Invalid calibration slot"});return true;
    }
    const calibration=slot?{batchId:String(slot.batchId),sweep:Number(slot.sweep)}:undefined;
    const result=await start({game:body.game,condition:body.condition,mode:body.mode==="background"?"background":"visible",repeat:Number(body.repeat??1),...(calibration?{calibration}:{})});
    sendJson(res,"preparing" in result?202:200,result);
  } catch {
    sendJson(res,409,{error:"Research actuator not ready or engine busy. No capture started."});
  }
  return true;
}
