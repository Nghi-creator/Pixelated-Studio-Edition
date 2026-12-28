import assert from "node:assert/strict";
import test from "node:test";
import { runQualificationSweep, NATIVE_RESEARCH_CASES, readResearchResponse } from "../../../src/features/research-mode/run/nativeResearchDestination.ts";

function syntheticDesktop(t: test.TestContext, replies: string[]) {
  const starts:string[]=[];
  Object.assign(globalThis,{location:{origin:"http://127.0.0.1:5173"},window:{localStorage:{getItem:()=>null},setTimeout,clearTimeout}});
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit)=>{
    const reply=replies.shift();
    if(init.method==="POST"){
      const body=JSON.parse(String(init.body));
      assert.equal(body.repeat,1);
      assert.equal(body.mode,"background");
      starts.push(body.condition);
    }
    if(!reply||reply==="lost")throw Error("lost");
    if(reply==="prepare")return new Response("{}",{status:202});
    if(reply==="start")return Response.json({backgroundRunId:String(starts.length).padStart(32,"0")});
    return Response.json({state:reply==="reuse"?"saved":reply,
      runHash:String(starts.length).padStart(64,"a"),
      sessionHash:String(reply==="reuse"?1:starts.length).padStart(64,"b"),
      condition:NATIVE_RESEARCH_CASES[starts.length-1]?.id,folder:"native-synthetic-"+starts.length});
  });
  return starts;
}

test("synthetic paired sweep waits for each saved export and resumes polling without relaunch",async t=>{
  const starts=syntheticDesktop(t,["start","lost",...Array(7).fill(["running","saved","start"]).flat()]);
  const state={folders:[],active:"",identities:new Set<string>()};
  await assert.rejects(runQualificationSweep("game",state,()=>{},async()=>{}),/lost/);
  await runQualificationSweep("game",state,()=>{},async()=>{});
  assert.deepEqual(starts,NATIVE_RESEARCH_CASES.map(c=>c.id));
  assert.equal(state.folders.length,7);
  await runQualificationSweep("game",state,()=>{},async()=>{});
  assert.equal(starts.length,7);
});

for(const replies of [["lost"],["start","saved","start","reuse"],["start","failed"],["start","saved","start","failed"]]){
  test("synthetic failure halts sequence "+replies.join(","),async t=>{
    const expected=Math.max(1,replies.filter(r=>r==="start").length);
    const starts=syntheticDesktop(t,replies);
    await assert.rejects(runQualificationSweep("game",{folders:[],active:"",identities:new Set<string>()},()=>{},async()=>{}));
    assert.equal(starts.length,expected);
  });
}

test("synthetic interruption stops dispatch after an in-flight launch",async t=>{
  const starts=syntheticDesktop(t,["start","saved"]);
  const controller=new AbortController();
  const progress={folders:[],active:"",identities:new Set<string>()};
  await assert.rejects(runQualificationSweep("game",progress,()=>{},async()=>controller.abort(),controller.signal),{name:"AbortError"});
  assert.equal(starts.length,1);
  assert.equal(progress.folders.length,0);
  assert.ok(progress.active);
});

test("leaving setup during synthetic image preparation prevents the launch POST",async t=>{
  const starts=syntheticDesktop(t,["prepare","probe","start"]);
  const controller=new AbortController();
  const progress={folders:[],active:"",identities:new Set<string>()};
  const pending=runQualificationSweep("game",progress,()=>{},async()=>{},controller.signal);
  await new Promise(resolve=>setTimeout(resolve,10));
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
  assert.equal(starts.length,1);
  assert.equal(progress.active,"");
});


test("research start and status response bodies are bounded and canceled", async () => {
  assert.deepEqual(await readResearchResponse(Response.json({state:"saved"})), {state:"saved"});
  let cancelled = false;
  const stalled = new ReadableStream<Uint8Array>({
    cancel() { cancelled = true; },
  });
  await assert.rejects(readResearchResponse(new Response(stalled), 5), /body timed out/);
  assert.equal(cancelled, true);
  await assert.rejects(readResearchResponse(new Response("x".repeat(16 * 1024 + 1))), /size limit/);
});


test("seven-case qualification is exposed only on the local research preview", async () => {
  const {isLocalResearchPreview} = await import("../../../src/features/research-mode/run/nativeResearchDestination.ts");
  assert.equal(isLocalResearchPreview("http://127.0.0.1:5173"),true);
  for (const origin of ["https://pixelated-studio-edition.vercel.app","https://preview.vercel.app","http://localhost:5173","http://127.0.0.1:4000"]) assert.equal(isLocalResearchPreview(origin),false);
});

test("calibration dispatches exactly five ordered fresh training sweeps and retries only rejected slot",async t=>{
  const batchId="c".repeat(32);
  Object.assign(globalThis,{location:{origin:"http://127.0.0.1:5173"},window:{localStorage:{getItem:()=>null},setTimeout,clearTimeout}});
  const starts:{condition:string;calibration:{batchId:string;sweep:number}}[]=[];
  let failed=false;
  t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit)=>{
    if(init.method==="POST"){
      const body=JSON.parse(String(init.body));assert.equal(body.repeat,1);assert.equal(body.mode,"background");
      starts.push(body);return Response.json({backgroundRunId:String(starts.length).padStart(32,"0")});
    }
    const slot=starts.at(-1)!;
    if(starts.length===2&&!failed){failed=true;return Response.json({state:"failed"});}
    return Response.json({state:"saved",condition:slot.condition,calibration:slot.calibration,
      folder:"native-calibration-"+starts.length,runHash:String(starts.length).padStart(64,"a"),sessionHash:String(starts.length).padStart(64,"b")});
  });
  const progress={folders:[],active:"",identities:new Set<string>()};
  await assert.rejects(runQualificationSweep("game",progress,()=>{},async()=>{},undefined,batchId),/Capture failed/);
  assert.equal(progress.folders.length,1);
  await runQualificationSweep("game",progress,()=>{},async()=>{},undefined,batchId);
  assert.equal(progress.folders.length,35);assert.equal(progress.identities.size,70);
  assert.deepEqual(starts[1],starts[2]);
  const committed=starts.filter((_,i)=>i!==1);
  assert.deepEqual(committed.map(x=>[x.condition,x.calibration.sweep,x.calibration.batchId]),Array.from({length:5},(_,i)=>NATIVE_RESEARCH_CASES.map(c=>[c.id,i+1,batchId])).flat());
});

test("calibration refuses a qualification-only or mismatched receipt",async t=>{
  syntheticDesktop(t,["start","saved"]);
  const progress={folders:[],active:"",identities:new Set<string>()};
  await assert.rejects(runQualificationSweep("game",progress,()=>{},async()=>{},undefined,"c".repeat(32)),/Missing unique validated export/);
  assert.equal(progress.folders.length,0);
});


test("an explicitly retried calibration slot can recover the same saved worker after a lost start response",async t=>{
  const batchId="d".repeat(32);
  Object.assign(globalThis,{location:{origin:"http://127.0.0.1:5173"},window:{localStorage:{getItem:()=>null},setTimeout,clearTimeout}});
  const launched=new Map<string,{id:string;condition:string;calibration:{batchId:string;sweep:number}}>();
  let lost=false;
  t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit)=>{
    if(init.method==="POST"){
      const body=JSON.parse(String(init.body));
      const key=body.calibration.sweep+":"+body.condition;
      let slot=launched.get(key);
      if(!slot){slot={id:String(launched.size+1).padStart(32,"0"),condition:body.condition,calibration:body.calibration};launched.set(key,slot);}
      if(!lost){lost=true;throw Error("lost start response");}
      return Response.json({backgroundRunId:slot.id});
    }
    const id=new URL(_url).searchParams.get("id");
    const slot=[...launched.values()].find(current=>current.id===id)!;
    assert.ok(slot);
    return Response.json({state:"saved",condition:slot.condition,calibration:slot.calibration,
      folder:"native-calibration-"+slot.id,runHash:slot.id.padStart(64,"a"),sessionHash:slot.id.padStart(64,"b")});
  });
  const progress={folders:[],active:"",identities:new Set<string>()};
  await assert.rejects(runQualificationSweep("game",progress,()=>{},async()=>{},undefined,batchId),/lost start response/);
  assert.equal(launched.size,1);assert.equal(progress.folders.length,0);
  await runQualificationSweep("game",progress,()=>{},async()=>{},undefined,batchId);
  assert.equal(launched.size,35);assert.equal(progress.folders.length,35);
});

test("qualification never credits a training slot or duplicate run/session identity",async t=>{
  Object.assign(globalThis,{location:{origin:"http://127.0.0.1:5173"},window:{localStorage:{getItem:()=>null},setTimeout,clearTimeout}});
  let status:Record<string,unknown>;
  let starts=0;
  t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit)=>{
    if(init.method==="POST"){starts++;return Response.json({backgroundRunId:"f".repeat(32)});}
    return Response.json({state:"saved",condition:NATIVE_RESEARCH_CASES[0]!.id,folder:"native-fixture",...status});
  });
  for(const malformed of [
    {runHash:"a".repeat(64),sessionHash:"b".repeat(64),calibration:{batchId:"c".repeat(32),sweep:1}},
    {runHash:"a".repeat(64),sessionHash:"a".repeat(64)},
  ]) {
    status=malformed;
    const progress={folders:[],active:"",identities:new Set<string>()};
    await assert.rejects(runQualificationSweep("game",progress,()=>{},async()=>{}),/Missing unique validated export/);
    assert.equal(progress.folders.length,0);
    assert.equal(progress.identities.size,0);
  }
  assert.equal(starts,2);
});
