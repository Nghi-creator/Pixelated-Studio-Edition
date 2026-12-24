import assert from "node:assert/strict";
import test from "node:test";
import { runQualificationSweep, NATIVE_RESEARCH_CASES } from "../../../src/features/research-mode/run/nativeResearchDestination.ts";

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
    return Response.json({state:reply,folder:"native-synthetic-"+starts.length});
  });
  return starts;
}

test("synthetic paired sweep waits for each saved export and resumes polling without relaunch",async t=>{
  const starts=syntheticDesktop(t,["start","lost",...Array(7).fill(["running","saved","start"]).flat()]);
  const state={folders:[],active:""};
  await assert.rejects(runQualificationSweep("game",state,()=>{},async()=>{}),/lost/);
  await runQualificationSweep("game",state,()=>{},async()=>{});
  assert.deepEqual(starts,NATIVE_RESEARCH_CASES.map(c=>c.id));
  assert.equal(state.folders.length,7);
  await runQualificationSweep("game",state,()=>{},async()=>{});
  assert.equal(starts.length,7);
});

for(const replies of [["lost"],["start","failed"],["start","saved","start","failed"]]){
  test("synthetic failure halts sequence "+replies.join(","),async t=>{
    const expected=Math.max(1,replies.filter(r=>r==="start").length);
    const starts=syntheticDesktop(t,replies);
    await assert.rejects(runQualificationSweep("game",{folders:[],active:""},()=>{},async()=>{}));
    assert.equal(starts.length,expected);
  });
}
