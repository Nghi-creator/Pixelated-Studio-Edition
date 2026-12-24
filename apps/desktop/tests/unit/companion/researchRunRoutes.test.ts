import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { handleResearchRunRequest } from "../../../main/companion/engine/researchRunRoutes";
import { createCompanionAccessToken } from "../../../main/companion/invite/inviteState";

test("research Start is local, paired-host only, case allowlisted, and reports preparation without a run", async () => {
  let calls=0;
  const id="a".repeat(32);
  const handler:import("../../../main/companion/types").ResearchStartHandler=async request=>{
    calls++;
    assert.equal(request.game,"game");
    if(request.condition==="host_frame_production_slowdown")return {preparing:true};
    if(request.mode==="background"){assert.equal(request.repeat,2);return {backgroundRunId:id};}
    return {launchUrl:"http://127.0.0.1:5173/research/games/game/setup#native=1234."+"a".repeat(64)};
  };
  handler.status=key=>key===id?{state:"saved",folder:"native-test"}:undefined;
  const server=http.createServer((req,res)=>{void handleResearchRunRequest(req,res,"secret",handler);});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const address=server.address();
  assert(address&&typeof address!=="string");
  const endpoint=`http://127.0.0.1:${address.port}/research/run/start`;
  const send=(token:string,origin:string,body:unknown)=>fetch(endpoint,{method:"POST",headers:{"X-Engine-Token":token,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
  const local="http://127.0.0.1:5173", normal={game:"game",condition:"normal_playback"};
  try {
    assert.equal((await send("secret","https://evil.example",normal)).status,403);
    assert.equal((await send("bad",local,normal)).status,401);
    const guest=createCompanionAccessToken(Date.now()+60000,"guest");
    assert.equal((await send(guest,local,normal)).status,401);
    assert.equal((await send("secret",local,{...normal,condition:"arbitrary"})).status,400);
    assert.equal((await send("secret",local,{...normal,output:"/tmp/anything"})).status,400);
    assert.equal(calls,0);
    assert.equal((await send("secret",local,{...normal,condition:"host_frame_production_slowdown"})).status,202);
    const accepted=await send("secret",local,normal);
    assert.equal(accepted.status,200);
    assert.match((await accepted.json()).launchUrl,/#native=/);
    assert.equal((await send("secret",local,{...normal,mode:"arbitrary"})).status,400);
    assert.equal((await send("secret",local,{...normal,repeat:9})).status,400);
    assert.equal((await send("secret",local,{...normal,condition:"fixed_relay_delay",repeat:2})).status,400);
    const background=await send("secret",local,{...normal,mode:"background",repeat:2});
    assert.equal((await background.json()).backgroundRunId,id);
    const status=await fetch(endpoint+"?id="+id,{headers:{Origin:local,"X-Engine-Token":"secret"}});
    assert.deepEqual(await status.json(),{state:"saved",folder:"native-test"});
    assert.equal((await fetch(endpoint+"?id="+id,{headers:{Origin:local,"X-Engine-Token":guest}})).status,401);
    assert.equal(calls,3);
  }finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
