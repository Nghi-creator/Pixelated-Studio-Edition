import { engineControlAuthHeaders } from "../../../lib/engine/engineAuth.ts";
import { engineFetch } from "../../../lib/engine/engineRequest.ts";
import { createResearchRelay } from "../../../lib/webrtc/transport/researchRelay.ts";
import { isNativeCaseRun, type NativeCaseRun, type NativeResearchDestination } from "./automaticResearchExport.ts";

export function isLocalResearchPreview(origin: string) {
  return origin === "http://127.0.0.1:5173";
}

export function parseNativeResearchLaunch(hash: string, search = "") {
  // Desktop pairing replaces the launch URL only after storing the engine
  // credentials. Preserve the one-shot fragment until that navigation.
  const query = new URLSearchParams(search);
  if (query.has("launchTicket") || query.has("companionUrl") || query.has("desktopLaunchError")) return null;
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("native");
  if (!token) return null;
  const match = /^(\d{1,5})\.([a-f0-9]{64})$/.exec(token);
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) return null;
  return { port: Number(match[1]), token: match[2]! };
}

export async function connectNativeResearchDestination(launch: { port: number; token: string }) {
  const base = `http://127.0.0.1:${launch.port}`;
  const headers = { Authorization: `Bearer ${launch.token}` };
  const ready = await fetch(base + "/ready", { headers, credentials: "omit", redirect:"error", cache: "no-store", signal: AbortSignal.timeout(5000) });
  if (!ready.ok) throw new Error("Local acquisition receiver not available.");
  const proof = await ready.json() as { relayPort?:number; ok?: boolean; repeat?: number; game?: string; runs?: NativeCaseRun[] };
  if (proof.ok !== true || !Number.isInteger(proof.repeat) || !proof.game || (!Array.isArray(proof.runs) || !proof.runs.length || proof.runs.length > 56 || !proof.runs.every(isNativeCaseRun))) throw new Error("Invalid local acquisition plan.");
  if (proof.runs.some(run=>["host_frame_production_slowdown","capture_pre_encode_delay"].includes(run.condition)) &&
      (location.origin !== "http://127.0.0.1:5173" || proof.runs.length !== 1)) throw Error("Invalid local engine qualification");
  const port = proof.relayPort;
  if (proof.runs.some(run=>run.relayMode) && (location.origin !== "http://127.0.0.1:5173" ||
    !Number.isInteger(port) || port! < 1024 || port! > 65535)) throw Error("Invalid local relay");
  const destination: NativeResearchDestination = {
    relay: proof.runs[0]?.relayMode ? createResearchRelay(port!, async (path, payload) => {
      const response = await fetch(base + path, {method:"POST", credentials:"omit", redirect:"error",
        headers:{...headers,"Content-Type":"application/json"}, body:JSON.stringify(payload),signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error("Relay setup rejected");
      return response.json();
    }) : undefined,
    name: "local/acquisitions",
    reportStage(stage,runId,sessionId) {
      void fetch(base+"/stage",{method:"POST",headers:{...headers,"Content-Type":"application/json"},credentials:"omit",redirect:"error",body:JSON.stringify({stage,runId,sessionId}),signal:AbortSignal.timeout(3000)}).catch(()=>{});
    },
    async saveArtifact(artifact, runId, invalidReason, witness) {
      const response = await fetch(base + (invalidReason ? "/diagnostic" : "/tar"), { method: "POST", credentials: "omit", redirect:"error", cache: "no-store", headers: {
        ...headers, "Content-Type": "application/x-tar", "X-Research-Run-Id": runId,
        "X-Research-Filename": artifact.filename,
        ...(witness ? { "X-Research-Presentation-Witness": JSON.stringify(witness) } : {}),
        ...(invalidReason ? { "X-Research-Invalid-Reason": invalidReason.slice(0,300).replace(/[^\x20-\x7e]/g,"?") } : {}),
      }, body: artifact.blob, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error("Local acquisition receiver rejected the TAR.");
      return await response.json() as Awaited<ReturnType<NativeResearchDestination["saveArtifact"]>>;
    },
    async confirmRelease(runId, released) {
      const response = await fetch(base + "/released", {
        method: "POST", credentials: "omit", redirect:"error", cache: "no-store",
        headers: { ...headers, "Content-Type": "application/json", "X-Research-Run-Id": runId },
        body: JSON.stringify({ released }), signal: AbortSignal.timeout(5000),
      });
      if (!response.ok || (await response.json())?.released !== released) {
        throw new Error("Local receiver did not acknowledge session release.");
      }
    },
  };
  return { destination, repeat: proof.repeat!, game: proof.game, runs: proof.runs! };
}


// A separate, one-use local capability allows the setup page to choose a
// real actuator. No arbitrary command, path, or third-party URL is accepted.
export const NATIVE_RESEARCH_CASES = [
  { id:"normal_playback", label:"Healthy playback", description:"No injected fault." },
  { id:"client_delay_before_draw", label:"Client delay", description:"Hold decoded frames before drawing." },
  { id:"fixed_relay_delay", label:"Fixed network delay", description:"Hold each video packet at the relay for a fixed time." },
  { id:"variable_path_delay", label:"Variable network delay", description:"Vary the video packet hold at the relay." },
  { id:"sender_queue_buildup", label:"Sender queue buildup", description:"Pause forwarding periodically so packets queue and drain." },
  { id:"host_frame_production_slowdown", label:"Host frame-production slowdown", description:"Slow the emulator's frame publication before capture." },
  { id:"capture_pre_encode_delay", label:"Capture-to-encoder delay", description:"Hold captured frames before encoder admission." },
] as const;
export type NativeCaseId = (typeof NATIVE_RESEARCH_CASES)[number]["id"];
export type NativeCaseAvailability = {condition:NativeCaseId;available:boolean;reason:string};

export function parseNativeCasePicker(hash:string, search="") {
  const query=new URLSearchParams(search);
  if(query.has("launchTicket")||query.has("companionUrl")||query.has("desktopLaunchError"))return null;
  const capability=new URLSearchParams(hash.replace(/^#/,"")).get("picker");
  const match=/^(\d{1,5})\.([a-f0-9]{64})$/.exec(capability??"");
  if(!match||Number(match[1])<1024||Number(match[1])>65535)return null;
  return {port:Number(match[1]),token:match[2]!};
}
export function connectNativeCasePicker(launch:{port:number;token:string},expectedGame:string) {
  const origin=location.origin;
  if(origin!=="http://127.0.0.1:5173") throw Error("Case picker requires local research preview.");
  const base=`http://127.0.0.1:${launch.port}`;
  const headers={Authorization:`Bearer ${launch.token}`};
  return {
    async list():Promise<NativeCaseAvailability[]> {
      const response=await fetch(base+"/cases",{headers,credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error("Local case selector is unavailable.");
      const data=await response.json() as {game?:string; cases?:NativeCaseAvailability[]};
      if(data.game!==expectedGame||!Array.isArray(data.cases)||data.cases.length!==NATIVE_RESEARCH_CASES.length||
        !NATIVE_RESEARCH_CASES.every(({id})=>data.cases!.filter(row=>row?.condition===id&&typeof row.available==="boolean"&&typeof row.reason==="string"&&row.reason.length<=200).length===1))throw Error("Invalid local case catalogue.");
      return data.cases;
    },
    async select(condition:NativeCaseId) {
      if(!NATIVE_RESEARCH_CASES.some(item=>item.id===condition))throw Error("Unknown research case.");
      const response=await fetch(base+"/select",{method:"POST",headers:{...headers,"Content-Type":"application/json"},credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30000),body:JSON.stringify({condition})});
      if(!response.ok)throw Error("The selected actuator is not ready. No capture started.");
      const data=await response.json() as {launchUrl?:string};
      if(typeof data.launchUrl!=="string")throw Error("Invalid selected run.");
      const target=new URL(data.launchUrl);
      if(target.origin!==origin||target.pathname!==`/research/games/${expectedGame}/setup`||!parseNativeResearchLaunch(target.hash,target.search))throw Error("Invalid selected run destination.");
      return target.href;
    }
  };
}

// engineFetch has a deadline for response headers. Status and start responses
// also need a bounded body read so a stalled stream cannot suspend a sweep.
export async function readResearchResponse(response: Response, timeoutMs = 5000): Promise<unknown> {
  if (!response.body) throw Error("Missing research response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let completed = false;
  try {
    const read = async () => {
      let body = "", size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 16 * 1024) throw Error("Research response exceeds size limit");
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
      return JSON.parse(body) as unknown;
    };
    const value = await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Research response body timed out")), timeoutMs);
      }),
    ]);
    completed = true;
    return value;
  } finally {
    clearTimeout(timer);
    if (!completed) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

let preparingResearchPath: string | null = null;

export type CalibrationSlot = {batchId:string;sweep:number};
export async function startPairedResearchCase(game:string,condition:NativeCaseId,mode:"visible"|"background"="visible",repeat=1,signal?:AbortSignal,calibration?:CalibrationSlot) {
  if(preparingResearchPath) throw Error("Another research preparation is active.");
  preparingResearchPath=`/research/games/${game}/setup`;
  try {
    return await requestPairedResearchCase(game,condition,mode,repeat,signal,calibration);
  } finally {
    preparingResearchPath=null;
  }
}

async function requestPairedResearchCase(game:string,condition:NativeCaseId,mode:"visible"|"background",repeat:number,signal?:AbortSignal,calibration?:CalibrationSlot) {
  if(!isLocalResearchPreview(location.origin) || !NATIVE_RESEARCH_CASES.some(item=>item.id===condition))throw Error("Local research preview required.");
  const request=()=>engineFetch("http://127.0.0.1:8091/research/run/start",{
    method:"POST",credentials:"omit",redirect:"error",cache:"no-store",
    headers:{...engineControlAuthHeaders(),"Content-Type":"application/json"},body:JSON.stringify({game,condition,mode,repeat,...(calibration?{calibration}:{})})
  },30000);
  signal?.throwIfAborted();
  let response=await request();
  if(response.status===202) {
    // Retry only after the desktop explicitly acknowledged runtime preparation.
    // A lost initial start response is never retried, preventing duplicate captures.
    const deadline=Date.now()+90_000;
    for(;;) {
      await new Promise(resolve=>setTimeout(resolve,1800));
      signal?.throwIfAborted();
      if(Date.now()>deadline)throw Error("Research runtime preparation timed out.");
      // Probe the restarting companion with a read-only request. A POST may
      // already have created a worker even when its response was lost.
      try {
        const probe = await engineFetch("http://127.0.0.1:8091/research/run/start?id=" + "0".repeat(32), {
          method:"GET", credentials:"omit", redirect:"error", cache:"no-store", headers:engineControlAuthHeaders()
        },5000);
        if (probe.status !== 404 && !probe.ok) throw Error("Companion not ready");
      } catch { continue; }
      signal?.throwIfAborted();
      if(Date.now()>deadline)throw Error("Research runtime preparation timed out.");
      response=await request();
      if(response.status===202)continue;
      break;
    }
  }
  if(!response.ok)throw Error("Desktop research runner unavailable or actuator not ready.");
  const data=await readResearchResponse(response) as {launchUrl?:string;backgroundRunId?:string};
  if(mode==="background") {
    if(typeof data.backgroundRunId!=="string"||!/^[a-f0-9]{32}$/.test(data.backgroundRunId))throw Error("Invalid background run response.");
    return {backgroundRunId:data.backgroundRunId} as const;
  }
  if(typeof data.launchUrl!=="string")throw Error("Invalid selected run.");
  const target=new URL(data.launchUrl);
  if(target.origin!==location.origin||target.pathname!==`/research/games/${game}/setup`||!parseNativeResearchLaunch(target.hash,target.search))throw Error("Invalid run destination.");
  return {launchUrl:target.href} as const;
}

export async function readBackgroundResearchStatus(id:string) {
  if(!/^[a-f0-9]{32}$/.test(id))throw Error("Invalid run identifier");
  const response=await engineFetch(`http://127.0.0.1:8091/research/run/start?id=${id}`,{method:"GET",credentials:"omit",cache:"no-store",redirect:"error",headers:engineControlAuthHeaders()},5000);
  if(!response.ok)throw Error("Background run status unavailable");
  const data=await readResearchResponse(response) as {state?:string;folder?:string;condition?:string;runHash?:string;sessionHash?:string;calibration?:CalibrationSlot};
  if(data.state!=="running"&&data.state!=="saved"&&data.state!=="failed")throw Error("Invalid status");
  return data;
}

// A checkpoint lives only in the initiating setup page. A lost status read can
// resume by ID. An ambiguous POST must never be replayed automatically.
export type SweepProgress = { folders: string[]; identities: Set<string>; active: string };

export async function runQualificationSweep(
  game: string,
  progress: SweepProgress,
  report: (message: string) => void,
  pause = () => new Promise<void>(resolve => setTimeout(resolve, 2500)),
  signal?: AbortSignal,
  calibrationBatchId?: string,
) {
  const count=calibrationBatchId?35:7;
  if(calibrationBatchId&&!/^[a-f0-9]{32}$/.test(calibrationBatchId))throw Error("Invalid calibration batch");
  for (let index=progress.folders.length;index<count;index++) {
    const item=NATIVE_RESEARCH_CASES[index%7]!;
    const calibration=calibrationBatchId?{batchId:calibrationBatchId,sweep:Math.floor(index/7)+1}:undefined;
    signal?.throwIfAborted();
    report(`${calibration?"Calibration":"Qualification"} ${progress.folders.length + 1}/${count} · ${item.label}`);
    if (!progress.active) {
      const result = await startPairedResearchCase(game, item.id, "background", 1, signal, calibration);
      if (!result.backgroundRunId) throw Error("Missing background ID");
      progress.active = result.backgroundRunId;
    }
    const deadline = Date.now() + 300_000;
    for (;;) {
      await pause();
      signal?.throwIfAborted();
      if (Date.now() > deadline) throw Error("Status deadline exceeded");
      const status = await readBackgroundResearchStatus(progress.active);
      if (status.state === "running") continue;
      if (status.state === "failed") {
        progress.active = "";
        throw Error("Capture failed");
      }
      const { runHash, sessionHash } = status;
      if (status.condition !== item.id || (calibration && (status.calibration?.batchId!==calibration.batchId||status.calibration?.sweep!==calibration.sweep)) || !runHash || !sessionHash ||
          !/^[a-f0-9]{64}$/.test(runHash) || !/^[a-f0-9]{64}$/.test(sessionHash) ||
          progress.identities.has(runHash) || progress.identities.has(sessionHash) ||
          status.state !== "saved" || !status.folder ||
          !/^native-[A-Za-z0-9-]+$/.test(status.folder) || progress.folders.includes(status.folder)) {
        throw Error("Missing unique validated export");
      }
      progress.identities.add(runHash).add(sessionHash);
      progress.folders.push(status.folder);
      progress.active = "";
      break;
    }
  }
  report(calibrationBatchId?"All 35 calibration runs saved and released.":"All seven qualification runs saved and released.");
}
