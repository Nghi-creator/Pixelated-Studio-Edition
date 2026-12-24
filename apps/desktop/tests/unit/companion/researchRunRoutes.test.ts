import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { handleResearchRunRequest } from "../../../main/companion/engine/researchRunRoutes";
import { createCompanionAccessToken } from "../../../main/companion/invite/inviteState";

test("research Start is local, paired-host only, case allowlisted, and rejects an unavailable actuator", async () => {
  let calls=0;
  const server=http.createServer((req,res)=>{void handleResearchRunRequest(req,res,"secret",async request=>{
    calls++;
    assert.equal(request.game,"game");
    if(request.condition==="host_frame_production_slowdown")throw Error("Actuator unavailable");
    return {launchUrl:"http://127.0.0.1:5173/research/games/game/setup#native=1234."+"a".repeat(64)};
  });});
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
    assert.equal((await send("secret",local,{...normal,condition:"host_frame_production_slowdown"})).status,409);
    const accepted=await send("secret",local,normal);
    assert.equal(accepted.status,200);
    assert.match((await accepted.json()).launchUrl,/#native=/);
    assert.equal(calls,2);
  }finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
