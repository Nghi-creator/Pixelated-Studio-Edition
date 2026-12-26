import { resolveResearchExecutable } from "../runtime/executables.mjs";
import protocol from "../../config/protocol.json" with { type: "json" };
// A separate research-only Chrome process, using the installed Chrome binary.
// Never read or copy ordinary Chrome's profile or credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";


const origin = protocol.origins.localPreview;
export const defaultResearchChromeProfile = () =>
  path.join(os.homedir(),"Library","Application Support","pixelated-desktop","research","chrome-profile");

export function researchChromeArgs({profile, url, headless}) {
  const target=new URL(url);
  assert(target.origin===origin&&!target.username&&!target.password,"Research Chrome requires the local Pixelated origin");
  assert(path.isAbsolute(profile)&&path.basename(profile)==="chrome-profile","A separate research Chrome profile is required");
  const allowedPath=headless ? /^\/research\/games\/[A-Za-z0-9_-]{1,100}\/setup$/.test(target.pathname) : target.pathname==="/home";
  assert(allowedPath,"Unexpected research Chrome navigation");
  if(headless) {
    assert(/^#native=\d{1,5}\.[a-f0-9]{64}$/.test(target.hash),"Missing one-use research launch");
    const params=target.searchParams;
    assert([...params.keys()].every(k=>["repeat","companionUrl","launchTicket"].includes(k)),"Unexpected research launch parameters");
    assert(!params.has("repeat")||/^[1-8]$/.test(params.get("repeat")),"Invalid repeat count");
    assert(params.has("companionUrl")===params.has("launchTicket"),"Incomplete pairing handoff");
    if(params.has("launchTicket")) assert(params.get("companionUrl")==="http://127.0.0.1:8091"&&/^[A-Za-z0-9_-]{32}$/.test(params.get("launchTicket")),"Invalid local pairing handoff");
  }
  else assert(!target.hash&&!target.search,"Unexpected setup capability");
  return [`--user-data-dir=${profile}`,"--no-first-run","--no-default-browser-check",
    "--disable-background-timer-throttling","--disable-backgrounding-occluded-windows","--disable-renderer-backgrounding",
    "--window-size=1280,800",...(headless?["--headless=new"]:["--new-window"]),target.href];
}

// Never wait indefinitely on a browser we started. The caller must retain
// its profile lock if the owned child cannot be confirmed dead.
export async function closeOwnedResearchChild(child, exited, { graceMs = 5000, killMs = 2000 } = {}) {
  const waitForExit = async (ms) => {
    let timer;
    try {
      return await Promise.race([
        exited.then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); }),
      ]);
    } finally { clearTimeout(timer); }
  };
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  if (await waitForExit(graceMs)) return;
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  if (await waitForExit(killMs)) return;
  child.unref();
  throw Error("Owned research browser did not exit; profile remains locked");
}

export async function launchResearchChrome({profile=defaultResearchChromeProfile(),url,headless}) {
  const args=researchChromeArgs({profile,url,headless});
  await fs.mkdir(profile,{recursive:true,mode:0o700});
  const canonical=await fs.realpath(profile);
  assert.equal(canonical,profile,"Research Chrome profile must not be redirected");
  const lock=path.join(profile,".pixelated-research-owned.lock");
  const handle=await fs.open(lock,"wx",0o600);
  await handle.close();
  // The lock is shared between the one-time visible setup and headless runs.
  // Never terminate a non-owned Chrome process or inspect browser credentials.
  let child;
  try {
    child=spawn(resolveResearchExecutable("chrome"),args,{stdio:"ignore"});
    await new Promise((resolve,reject)=>{child.once("spawn",resolve);child.once("error",reject);});
  }catch(error){await fs.unlink(lock);throw error;}
  const exited=new Promise(resolve=>child.once("exit",(code,signal)=>resolve({code,signal})));
  const cleaned=exited.then(()=>fs.unlink(lock));
  // A natural exit may precede close(); retain the failure for close() without
  // allowing an unhandled rejection to crash the background worker.
  void cleaned.catch(()=>{});
  let closing;
  return {
    exited,
    close(){
      return closing ??= (async()=>{
        await closeOwnedResearchChild(child, exited);
        await cleaned;
      })();
    },
  };
}
