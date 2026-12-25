import assert from "node:assert/strict";
import test from "node:test";
import {researchChromeArgs,defaultResearchChromeProfile,closeOwnedResearchChild} from "./researchChrome.mjs";

const profile=defaultResearchChromeProfile();
const launch="http://127.0.0.1:5173/research/games/game-id/setup#native=4321."+"a".repeat(64);
test("research-only Chrome uses a distinct profile, background rendering and no insecure flags",()=>{
  const args=researchChromeArgs({profile,url:launch,headless:true});
  assert(args.includes("--headless=new"));
  assert(args.includes("--disable-background-timer-throttling"));
  assert(args.includes("--disable-backgrounding-occluded-windows"));
  assert(args.includes("--disable-renderer-backgrounding"));
  assert(args.includes(`--user-data-dir=${profile}`));
  assert(!args.some(a=>/--no-sandbox|--disable-web-security|--remote-debugging/.test(a)));
  assert.equal(args.at(-1),launch);
});
test("ordinary Chrome profile, foreign origin and invalid launch are refused",()=>{
  assert.throws(()=>researchChromeArgs({profile:"/tmp/Default",url:launch,headless:true}));
  assert.throws(()=>researchChromeArgs({profile,url:"https://evil.example/",headless:true}));
  assert.throws(()=>researchChromeArgs({profile,url:"http://127.0.0.1:5173/home",headless:true}));
  assert.throws(()=>researchChromeArgs({profile,url:launch,headless:false}));
  assert(!researchChromeArgs({profile,url:"http://127.0.0.1:5173/home",headless:false}).includes("--headless=new"));
});

test("the headless browser accepts only a local one-use desktop pairing handoff",()=>{
  const url=new URL(launch);url.searchParams.set("repeat","2");url.searchParams.set("companionUrl","http://127.0.0.1:8091");url.searchParams.set("launchTicket","b".repeat(32));
  assert.equal(researchChromeArgs({profile,url:url.href,headless:true}).at(-1),url.href);
  url.searchParams.set("companionUrl","https://evil.example");assert.throws(()=>researchChromeArgs({profile,url:url.href,headless:true}));
});


test("a hung owned browser gets a bounded graceful shutdown and then a force stop", async()=>{
  let resolve;
  const exit=new Promise(r=>{resolve=r;});
  const signals=[];
  const child={exitCode:null,signalCode:null,kill(signal){
    signals.push(signal);
    if(signal==="SIGKILL"){this.signalCode=signal;resolve();}
  },unref(){assert.fail("confirmed exit must not detach");}};
  await closeOwnedResearchChild(child,exit,{graceMs:5,killMs:10});
  assert.deepEqual(signals,["SIGTERM","SIGKILL"]);
});

test("an unconfirmed browser exit fails rather than silently freeing its profile",async()=>{
  const signals=[];
  let detached=false;
  const child={exitCode:null,signalCode:null,kill(signal){signals.push(signal);},unref(){detached=true;}};
  await assert.rejects(closeOwnedResearchChild(child,new Promise(()=>{}),{graceMs:5,killMs:5}),/profile remains locked/);
  assert.deepEqual(signals,["SIGTERM","SIGKILL"]);
  assert.equal(detached,true);
});
