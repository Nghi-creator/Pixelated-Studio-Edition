import { researchRunEventsToCsv } from "../../../apps/web/src/features/player/research/researchRunEvents.ts";
import { syntheticTelemetry } from "./telemetryFixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createResearchBundleManifest, RESEARCH_BUNDLE_V2_REQUIRED_FILES } from "../../../apps/web/src/features/player/research/researchBundleManifest.ts";
import { createResearchRunBundleTar } from "../../../apps/web/src/features/player/research/researchRunBundle.ts";
import { nativePlan, serveNativeAcquisition, verifyHostPublicationWindows, verifyCaptureDelayWindows, serveNativeCasePicker } from "./nativeRun.mjs";
const catalog = { schema_version: "condition-catalog-v1", conditions: [{id:"normal_playback"},{id:"fixed_relay_delay"},{id:"client_delay_before_draw"}] };
test("one supported case opens native research setup only on explicit execute", () => {
 const plan = nativePlan(["--game","game","--case","normal_playback","--repeat","2"],catalog);
 assert.equal(plan.execute,false);
 assert.deepEqual(plan.cases,["normal_playback"]);
 assert.equal(new URL(plan.url).searchParams.get("repeat"),"2");
 assert.equal(nativePlan(["--game","game","--case","normal_playback","--execute"],catalog).execute,true);
});
test("sweep plan reports missing fault adapters and refuses unqualified acquisition", () => {
 const plan=nativePlan(["--game","game","--sweep"],catalog);
 assert.deepEqual(plan.cases,catalog.conditions.map(c=>c.id));
 assert.deepEqual(plan.unsupported,["fixed_relay_delay","client_delay_before_draw"]);
 assert.throws(()=>nativePlan(["--game","game","--sweep","--execute"],catalog),/not yet qualified/);
 assert.throws(()=>nativePlan(["--game","game","--case","unknown"],catalog),/Unknown/);
 assert.throws(()=>nativePlan(["--game","game","--case","normal_playback","--sweep"],catalog),/exactly one/);
});


test("local receiver rejects foreign origins and retains invalid evidence without accepting it", async () => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-native-test-"));
 try {
  const plan=nativePlan(["--game","game","--case","normal_playback","--url","http://127.0.0.1:5173"],catalog);
  const output=path.join(temp,"capture");
  const session=await serveNativeAcquisition(plan,output,{timeoutMs:5000});
  const capability=new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const url="http://127.0.0.1:"+capability[0];
  const headers={Origin:plan.origin,Authorization:"Bearer "+capability[1]};
  assert.equal((await fetch(url+"/ready",{headers:{...headers,Origin:"https://example.com"}})).status,403);
  assert.equal((await fetch(url+"/ready",{headers:{...headers,Authorization:"Bearer invalid"}})).status,401);
  assert.equal((await fetch(url+"/ready",{headers})).status,200);
  const failed=assert.rejects(session.completed,/Capture rejected: browser: only 59 of 60 required samples/);
  const body=createResearchRunBundleTar(["bundle-manifest.json","run-metadata.json","summary.json","stream-events.csv","stream-telemetry.csv","engine-telemetry.csv"].map(name=>({name,data:name==="bundle-manifest.json"?JSON.stringify({bundleType:"pixelated_research_run",schemaVersion:2,runId:"fixture"}):name==="summary.json"?JSON.stringify({runId:"fixture",validity:{isValid:false,reasons:["browser: only 59 of 60 required samples"]}}):name.endsWith(".json")?"{}":"header\n"})));
  const response=await fetch(url+"/diagnostic",{method:"POST",headers:{...headers,"Content-Type":"application/x-tar","X-Research-Run-Id":"fixture","X-Research-Filename":"pixelated-research-bundle-fixture.tar","X-Research-Invalid-Reason":"browser: only 59 of 60 required samples"},body});
  assert.equal(response.status,200);
  assert.deepEqual(await fs.readFile(path.join(output,"invalid-pixelated-research-bundle-01.tar")),Buffer.from(body));
  await failed;
  const rejection=JSON.parse(await fs.readFile(path.join(output,"rejection.json"),"utf8"));
  assert.equal(rejection.status,"capture_rejected");
  assert.equal(rejection.runId,"fixture");
  assert.equal(rejection.filename,"invalid-pixelated-research-bundle-01.tar");
 } finally { await fs.rm(temp,{recursive:true,force:true}); }
});


for (const completionKind of ["automatic","preliminary_session","archive_changed_before_release","archive_replaced_with_symlink","session_switch","extra_source","private_marker","private_metadata","private_manifest","private_summary","private_event","bad_event","duplicate_metadata_key","nonfinite_metadata","deep_metadata","duplicate_event_key","nonfinite_event","engine_lead","manual","duplicate_completion","browser_count","compute_count","clock_mismatch","unsupported_metric","unsupported_rss","missing_rss","source_count","duration","metadata_schema","file_declaration"]) test(`native TAR requires automatic completion and matching release (${completionKind})`, async () => {
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-native-valid-test-"));
 try {
  const plan=nativePlan(["--game","game","--case","normal_playback","--url","http://127.0.0.1:5173"],catalog);
  const output=path.join(temp,"capture");
  const runId="fixture-run",sessionId="fixture-session";
  const manifest=createResearchBundleManifest({runId,comparisonCaseId:runId,phase:"healthy",
    files:RESEARCH_BUNDLE_V2_REQUIRED_FILES.map(name=>({name,required:true,mediaType:name.endsWith(".json")?"application/json":"text/csv"})),
    measurementSupport:{"browser_webrtc.jitterMs":"supported"},
    telemetrySources:{browser_webrtc:"supported",engine_runtime:"supported",encoder_pipeline:"supported"}});
  const metadata={schemaVersion:1,runId,sessionId,game:{id:"game"},streamProfile:{id:"balanced",fps:60,bitrateKbps:1400},playerMode:"host",scenario:"localhost",runConfiguration:{audioMuted:true,audioVolume:0,warmupDurationMs:15000,recordingDurationMs:60000,phase:"healthy",streamProfileId:"balanced"}};
  const summary={schemaVersion:2,runId,sessionId,eventCount:4,validity:{isValid:true,reasons:[],
    sources:Object.fromEntries(["browserWebrtc","engineRuntime","encoderPipeline"].map(name=>[name,{sampleCount:60,availableSampleCount:60}]))},
    recording:{durationMs:59000,sampleCount:60}};
  if (completionKind === "extra_source") manifest.telemetrySources.extra = "supported";
  if (completionKind === "private_marker") manifest.privateHealthyAcquisition = true;
  if (completionKind === "private_metadata") metadata.game.extra = [{"user_name":"fixture"}];
  if (completionKind === "private_manifest") manifest.extra = [{"user_name":"synthetic"}];
  if (completionKind === "private_summary") summary.extra = [{"notes":"synthetic"}];
  if(completionKind==="unsupported_metric")manifest.measurementSupport["browser_webrtc.jitterMs"]="unsupported";
  if(completionKind==="unsupported_rss")manifest.measurementSupport["engine_runtime.emulatorRssMb"]="unavailable";
  if(completionKind==="source_count")summary.validity.sources.engineRuntime={sampleCount:61,availableSampleCount:61};
  if(completionKind==="duration")summary.recording.durationMs=59500;
  if(completionKind==="metadata_schema")delete metadata.schemaVersion;
  if(completionKind==="file_declaration")manifest.files.pop();
  const {browser,engine}=syntheticTelemetry((browserRows, engineRows) => {
    if (completionKind === "missing_rss") engineRows[0].emulatorRssMb = null;
    if (completionKind !== "engine_lead") return;
    summary.recording.durationMs = 58410;
    for (const [i, row] of browserRows.entries()) {
      row.elapsedMs = 1300 + i * 990;
      row.capturedAt = new Date(16001 + row.elapsedMs).toISOString();
    }
    for (const row of engineRows) row.elapsedMs += 200;
  });
  let events=researchRunEventsToCsv([
    [1000,"first_non_black_frame",null],
    [1001,"research_warmup_started",{durationMs:15000}],
    [16001,"research_recording_started",{durationMs:60000}],
    [76001,"research_recording_completed",{completionKind,sampleCount:completionKind==="browser_count"?59:60,computeSampleCount:completionKind==="compute_count"?120:60}],
  ].map(([elapsedMs,name,details])=>({elapsedMs,capturedAt:new Date(elapsedMs+(completionKind==="clock_mismatch"&&name==="research_recording_completed"?100:0)).toISOString(),name,details:completionKind!=="manual"&&name==="research_recording_completed"?{...details,completionKind:"automatic"}:details,runId,sessionId})));
  if (completionKind === "session_switch" || completionKind === "preliminary_session") {
    const early = completionKind === "preliminary_session";
    const elapsedMs = early ? 500 : 17000;
    const extra = researchRunEventsToCsv([{
      runId, sessionId: "other-session", elapsedMs, capturedAt: new Date(elapsedMs).toISOString(),
      name: early ? "backend_session_requested" : "retry_started", details: null,
    }]).trimEnd().split(/\r?\n/)[1];
    const lines = events.split(/\r?\n/);
    lines.splice(early ? 1 : 4, 0, extra);
    events = lines.join("\n");
  }
  if (completionKind === "private_event" || completionKind === "bad_event") {
    const cell = completionKind === "private_event" ? '"{""peerId"":""fixture""}"' : "[]";
    events = events.replace("first_non_black_frame,", "first_non_black_frame," + cell);
  }
  if(completionKind==="duplicate_completion") {
    events=events.replace('""completionKind"":""automatic""','""completionKind"":""manual"",""completionKind"":""automatic""');
  }
  let metadataJson=JSON.stringify(metadata);
  if (completionKind === "duplicate_metadata_key") {
    metadataJson=metadataJson.replace('"id":"game"','"id":"wrong","id":"game"');
  }
  if (completionKind === "nonfinite_metadata") metadataJson=metadataJson.replace('"game":{','"extra":1e400,"game":{');
  if (completionKind === "deep_metadata") {
    metadataJson=metadataJson.replace('"game":{','"extra":'+"[".repeat(130)+"null"+"]".repeat(130)+',"game":{');
  }
  if (completionKind === "duplicate_event_key" || completionKind === "nonfinite_event") {
    const cell=completionKind === "duplicate_event_key" ? '"{""nested"":{""key"":1,""key"":2}}"' : '"{""value"":1e400}"';
    events=events.replace("first_non_black_frame,","first_non_black_frame,"+cell);
  }
  const tar=createResearchRunBundleTar([["bundle-manifest.json",JSON.stringify(manifest)],["run-metadata.json",metadataJson],["summary.json",JSON.stringify(summary)],["stream-events.csv",events],["stream-telemetry.csv",browser],["engine-telemetry.csv",engine]].map(([name,data])=>({name,data})));
  const session=await serveNativeAcquisition(plan,output,{timeoutMs:5000});
  const [port,token]=new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const url="http://127.0.0.1:"+port;
  const headers={Origin:plan.origin,Authorization:"Bearer "+token,"X-Research-Run-Id":runId};
  const rejection=!["automatic","preliminary_session","archive_changed_before_release","archive_replaced_with_symlink"].includes(completionKind) ? assert.rejects(session.completed,/did not validate/) : null;
  const response=await fetch(url+"/tar",{method:"POST",headers:{...headers,"Content-Type":"application/x-tar","X-Research-Filename":"pixelated-research-bundle-fixture.tar"},body:tar});
  if(rejection){
    try {
      assert.equal(response.status,422);
      await rejection;
      assert.deepEqual(await fs.readdir(output),["pixelated-research-bundle-01.tar"]);
    } finally { session.close(); }
    return;
  }
  assert.equal(response.status,200);
  assert.equal((await response.json()).filename,"pixelated-research-bundle-01.tar");
  assert.deepEqual(await fs.readFile(path.join(output,"pixelated-research-bundle-01.tar")),Buffer.from(tar));
  const pending=await Promise.race([session.completed.then(()=>false),new Promise(resolve=>setTimeout(()=>resolve(true),30))]);
  assert.equal(pending,true);
  if (completionKind === "archive_changed_before_release" || completionKind === "archive_replaced_with_symlink") {
    const archive = path.join(output,"pixelated-research-bundle-01.tar");
    if (completionKind === "archive_changed_before_release") await fs.appendFile(archive, "changed");
    else {
      const matching = path.join(temp,"matching.tar");
      await fs.rename(archive, matching);
      await fs.symlink(matching, archive);
    }
    const refused = assert.rejects(session.completed,/Could not verify engine session release/);
    try {
      assert.equal((await fetch(url+"/released",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({released:true})})).status,400);
      await refused;
      assert.deepEqual(await fs.readdir(output),["pixelated-research-bundle-01.tar"]);
    } finally { session.close(); }
    return;
  }
  assert.equal((await fetch(url+"/released",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({released:true})})).status,200);
  const result=await session.completed;
  assert.equal(result.accepted,1);
  assert.equal(result.released,1);
  const receipt=JSON.parse(await fs.readFile(path.join(output,"case-01-receipt.json"),"utf8"));
  assert.equal(receipt.runId,runId);
  assert.equal(receipt.filename,"pixelated-research-bundle-01.tar");
 } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test("mixed qualification list expands ordered cases and blocks unsupported ones", () => {
 const plan=nativePlan(["--game","game","--cases","normal_playback,client_delay_before_draw","--repeat","2","--qualify","--execute"],catalog);
 assert.deepEqual(plan.runs.map(r=>[r.condition,r.repetition,r.phase,r.presentationHoldMs]),[
 ["normal_playback",1,"healthy",0],["normal_playback",2,"healthy",0],
 ["client_delay_before_draw",1,"degraded",80],["client_delay_before_draw",2,"degraded",80]]);
 assert.throws(()=>nativePlan(["--game","game","--cases","normal_playback,fixed_relay_delay","--qualify","--execute"],catalog),/not yet qualified/);
 assert.throws(()=>nativePlan(["--game","game","--cases","normal_playback,normal_playback"],catalog),/Duplicate case/);
});


test("receiver rejects arbitrary payloads and unsafe filenames before writing", async () => {
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-native-security-test-"));
 try {
  const plan=nativePlan(["--game","game","--case","normal_playback","--url","http://127.0.0.1:5173"],catalog);
  const output=path.join(temp,"capture");
  const session=await serveNativeAcquisition(plan,output,{timeoutMs:5000});
  const [port,token]=new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const url="http://127.0.0.1:"+port;
  const headers={Origin:plan.origin,Authorization:"Bearer "+token,"X-Research-Run-Id":"fixture","Content-Type":"application/x-tar"};
  assert.equal((await fetch(url+"/diagnostic",{method:"POST",headers:{...headers,"X-Research-Filename":"../escape.tar"},body:Buffer.alloc(2048,42)})).status,400);
  const failed=assert.rejects(session.completed,/Native TAR did not validate/);
  assert.equal((await fetch(url+"/diagnostic",{method:"POST",headers:{...headers,"X-Research-Filename":"pixelated-research-bundle-fixture.tar"},body:Buffer.alloc(2048,42)})).status,422);
  await failed;
  assert.deepEqual(await fs.readdir(output),[]);
 } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test("fixed relay can only enter a single explicitly requested engineering trial", () => {
  const args = ["--url","http://127.0.0.1:5173","--game","game","--case","fixed_relay_delay","--qualify","--execute"];
  assert.throws(()=>nativePlan([...args,"--repeat","2"],catalog));
  assert.throws(()=>nativePlan(args.filter(arg=>arg!=="--qualify"),catalog));
  assert.equal(nativePlan(args,catalog).runs[0].relayMode,"fixed_relay_delay");
});

test("relay setup diagnostics retain only known stages without signaling payloads", async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-signaling-test-"));
  const output = path.join(temp,"capture");
  const plan = nativePlan(["--url","http://127.0.0.1:5173","--game","game","--case","fixed_relay_delay","--qualify"],catalog);
  const session = await serveNativeAcquisition(plan,output,{relay:{mode:"fixed_relay_delay"}});
  t.after(async()=>{session.close();await session.completed.catch(()=>{});await fs.rm(temp,{recursive:true,force:true});});
  const [port,token] = new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const post = stage => fetch("http://127.0.0.1:"+port+"/relay-stage",{
    method:"POST", headers:{Origin:plan.origin, Authorization:"Bearer "+token},
    body:JSON.stringify({stage,sdp:"unexpected"}),
  });
  assert.equal((await post("offer_sent")).status,200);
  assert.equal((await post("arbitrary")).status,422);
  const trace = JSON.parse(await fs.readFile(path.join(output,"relay-stages.jsonl"),"utf8"));
  assert.deepEqual(Object.keys(trace).sort(),["receivedAt","stage"]);
  assert.equal(trace.stage,"offer_sent");
});


test("explicit Chrome tab reuse is local and rejects invalid identifiers", () => {
  const args=["--game","game","--case","normal_playback","--reuse-tab","156909327"];
  assert.equal(nativePlan(args,catalog).reuseTab,"156909327");
  assert.throws(()=>nativePlan([...args.slice(0,-1),"1; quit"],catalog),/Invalid Chrome research tab ID/);
});

test("host qualification is local, single-case, explicit and physically witnessed", () => {
 const hostCatalog={...catalog,conditions:[...catalog.conditions,{id:"host_frame_production_slowdown"}]};
 const args=["--game","game","--case","host_frame_production_slowdown","--qualify","--execute"];
 assert.throws(()=>nativePlan(args,hostCatalog),/not yet qualified/);
 assert.equal(nativePlan([...args,"--url","http://127.0.0.1:5173"],hostCatalog).runs[0].phase,"degraded");
 assert.throws(()=>nativePlan([...args,"--url","http://127.0.0.1:5173","--repeat","2"],hostCatalog),/not yet qualified/);
 const start=1798110000000;
 const witness=(gap,count)=>Array.from({length:count},(_,i)=>
   [BigInt(start)*1000000n+BigInt(i)*gap,100000000000n+BigInt(i)*gap,i+1].join(",")).join("\n");
 assert.equal(verifyHostPublicationWindows(witness(33333334n,1801),start).length,6);
 assert.throws(()=>verifyHostPublicationWindows(witness(16666667n,3601),start),/cadence/);
 assert.throws(()=>verifyHostPublicationWindows(witness(33333334n,1200),start));
 // Each adjacent window still has normal cadence and boundary coverage, but
 // the publication gap straddling the boundary exceeds the existing limit.
 const times=Array.from({length:1500},(_,i)=>i*40).filter(t=>t<9800||t>10160);
 const interrupted=times.map((t,i)=>[BigInt(start+t)*1000000n,
   100000000000n+BigInt(t)*1000000n,i+1].join(",")).join("\n");
 assert.throws(()=>verifyHostPublicationWindows(interrupted,start),/publication gap/);
});

test("capture hold requires a local qualified runtime and measured pre-encode delay", () => {
 const captureCatalog={...catalog,conditions:[...catalog.conditions,{id:"capture_pre_encode_delay"}]};
 const args=["--game","game","--case","capture_pre_encode_delay","--qualify","--execute"];
 assert.throws(()=>nativePlan(args,captureCatalog),/not yet qualified/);
 assert.equal(nativePlan([...args,"--url","http://127.0.0.1:5173"],captureCatalog).runs[0].phase,"degraded");
 assert.throws(()=>nativePlan([...args,"--url","http://127.0.0.1:5173","--repeat","2"],captureCatalog),/not yet qualified/);
 const start=1798110000000;
 const witness=(hold,flag)=>Array.from({length:3601},(_,i)=>
   [BigInt(start)*1000000n+BigInt(i)*16666667n,hold,BigInt(i)*16666667n,flag].join(",")).join("\n");
 assert.equal(verifyCaptureDelayWindows(witness(81.5,0),start).length,6);
 assert.throws(()=>verifyCaptureDelayWindows(witness(79,0),start),/hold/);
 assert.throws(()=>verifyCaptureDelayWindows(witness(81,1),start),/failure/);
 const burst=Array.from({length:3600},(_,i)=>{
   const w=Math.floor(i/600), f=i%600;
   const wall=start+w*10000+(f<300?f:9700+f-300);
   return [BigInt(wall)*1000000n,81,i+1,0].join(",");
 }).join("\n");
 assert.throws(()=>verifyCaptureDelayWindows(burst,start),/admission gap/);
});

test("authenticated local case selector chooses only a ready known actuator", async () => {
 const ids=["normal_playback","client_delay_before_draw","fixed_relay_delay","variable_path_delay","sender_queue_buildup","host_frame_production_slowdown","capture_pre_encode_delay"];
 const all={schema_version:"condition-catalog-v1",conditions:ids.map(id=>({id}))};
 const plan=nativePlan(["--game","game","--url","http://127.0.0.1:5173","--choose","--execute"],all);
 assert.equal(plan.selectorOnly,true);
 assert.throws(()=>nativePlan(["--game","game","--choose","--execute"],all),/local/);
 const selections=[];
 const picker=await serveNativeCasePicker(plan,{timeoutMs:5000,available:()=>ids.map(condition=>({condition,available:condition==="client_delay_before_draw",reason:"test"})),
   prepare:async condition=>{selections.push(condition);return {launchUrl:plan.url+"#native=12345."+"a".repeat(64)};}});
 const [port,token]=new URLSearchParams(new URL(picker.launchUrl).hash.slice(1)).get("picker").split(".");
 const url="http://127.0.0.1:"+port,headers={Origin:plan.origin,Authorization:"Bearer "+token,"Content-Type":"application/json"};
 try{
   assert.equal((await fetch(url+"/cases",{headers:{...headers,Origin:"https://outside.invalid"}})).status,403);
   assert.equal((await fetch(url+"/cases",{headers:{...headers,Authorization:"Bearer bad"}})).status,401);
   const list=await (await fetch(url+"/cases",{headers})).json();assert.equal(list.cases.length,7);
   for(const body of [{condition:"capture_pre_encode_delay"},{condition:"arbitrary"},{condition:"client_delay_before_draw",command:"bad"}]){
     assert.equal((await fetch(url+"/select",{method:"POST",headers,body:JSON.stringify(body)})).status,422);
   }
   assert.deepEqual(selections,[]);
   const response=await fetch(url+"/select",{method:"POST",headers,body:JSON.stringify({condition:"client_delay_before_draw"})});
   assert.equal(response.status,200); assert.equal((await response.json()).launchUrl,(await picker.completed).launchUrl);
   assert.deepEqual(selections,["client_delay_before_draw"]);
 }finally{picker.close();}
});


test("browser progress records allowlisted milestones and the owned session, not arbitrary payload",async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-browser-progress-"));const output=path.join(temp,"capture");
  const plan=nativePlan(["--url","http://127.0.0.1:5173","--game","game","--case","normal_playback","--qualify"],catalog);
  const session=await serveNativeAcquisition(plan,output);t.after(async()=>{session.close();await session.completed.catch(()=>{});await fs.rm(temp,{recursive:true,force:true});});
  const [port,token]=new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const post=(stage,authorization=token)=>fetch("http://127.0.0.1:"+port+"/stage",{method:"POST",headers:{Origin:plan.origin,Authorization:"Bearer "+authorization},body:JSON.stringify({stage,runId:"run-1",sessionId:"session-1",ignored:"secret"})});
  assert.equal((await post("backend_session_created","wrong")).status,401);assert.equal((await post("arbitrary")).status,422);assert.equal((await post("backend_session_created")).status,200);assert.equal((await post("backend_session_created")).status,200);assert.deepEqual([...session.ownedSessions],["session-1"]);
  const trace=JSON.parse(await fs.readFile(path.join(output,"browser-stages.jsonl"),"utf8"));assert.deepEqual(Object.keys(trace).sort(),["receivedAt","runId","sessionId","stage"]);
});

test("cancellation closes a stalled synthetic TAR upload without issuing a receipt",async t=>{
  const {request}=await import("node:http");
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"synthetic-stalled-"));
  const plan=nativePlan(["--game","game","--case","normal_playback"],catalog);
  const output=path.join(temp,"capture");
  const session=await serveNativeAcquisition(plan,output,{timeoutMs:5000});
  const [port,token]=new URLSearchParams(new URL(session.launchUrl).hash.slice(1)).get("native").split(".");
  const upload=request({hostname:"127.0.0.1",port,path:"/tar",method:"POST",headers:{
    Origin:plan.origin,Authorization:"Bearer "+token,"X-Research-Run-Id":"synthetic",
    "X-Research-Filename":"pixelated-research-bundle-synthetic.tar","Content-Type":"application/x-tar"}});
  t.after(async()=>{upload.destroy();session.close();await fs.rm(temp,{recursive:true,force:true});});
  const closed=new Promise(resolve=>upload.on("error",resolve));
  const failed=assert.rejects(session.completed,/cancelled/);
  await new Promise(resolve=>upload.write("unfinished",resolve));
  session.close();
  await failed;
  const timeout=AbortSignal.timeout(2000);
  await Promise.race([closed,new Promise((_,reject)=>timeout.addEventListener("abort",()=>reject(Error("Open upload"))))]);
  assert.deepEqual(await fs.readdir(output),[]);
});

test("owned startup engine error stops promptly and preserves the trace", async () => {
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-native-startup-test-"));
 try {
  const plan=nativePlan(["--game","game","--case","normal_playback","--url","http://127.0.0.1:5173"],catalog);
  const output=path.join(temp,"capture");
  const receiver=await serveNativeAcquisition(plan,output,{timeoutMs:1000});
  const [port,token]=new URLSearchParams(new URL(receiver.launchUrl).hash.slice(1)).get("native").split(".");
  const url="http://127.0.0.1:"+port;
  const headers={Origin:plan.origin,Authorization:"Bearer "+token,"Content-Type":"application/json"};
  const failure=assert.rejects(receiver.completed,/Engine rejected research startup/);
  const post=async(stage,sessionId="research-session")=>fetch(url+"/stage",{method:"POST",headers,body:JSON.stringify({stage,runId:"research-run",sessionId})});
  assert.equal((await post("backend_session_created")).status,200);
  assert.equal((await post("start_game_emitted")).status,200);
  assert.equal((await post("engine_error")).status,200);
  await failure;
  assert.equal(receiver.ownedSessions.has("research-session"),true);
  const stages=(await fs.readFile(path.join(output,"browser-stages.jsonl"),"utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(stages.at(-1).stage,"engine_error");
  assert.equal(await fs.readdir(output).then(names=>names.some(name=>name.endsWith("-receipt.json"))),false);
 } finally {await fs.rm(temp,{recursive:true,force:true});}
});

test("unowned errors and recording-stage errors do not trigger the startup abort", async t => {
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),"pixelated-native-ownership-test-"));
 const plan=nativePlan(["--game","game","--case","normal_playback","--url","http://127.0.0.1:5173"],catalog);
 const receiver=await serveNativeAcquisition(plan,path.join(temp,"capture"),{timeoutMs:5000});
 const rejected=assert.rejects(receiver.completed,/cancelled/);
 t.after(async()=>{receiver.close();await rejected;await fs.rm(temp,{recursive:true,force:true});});
 const [port,token]=new URLSearchParams(new URL(receiver.launchUrl).hash.slice(1)).get("native").split(".");
 const url="http://127.0.0.1:"+port;
 const headers={Origin:plan.origin,Authorization:"Bearer "+token,"Content-Type":"application/json"};
 const post=(stage,runId="owned",sessionId="session")=>fetch(url+"/stage",{method:"POST",headers,body:JSON.stringify({stage,runId,sessionId})});
 assert.equal((await post("backend_session_created")).status,200);
 assert.equal((await post("start_game_emitted")).status,200);
 assert.equal((await post("engine_error","unowned","session")).status,200);
 assert.equal((await fetch(url+"/ready",{headers})).status,200);
 assert.equal((await post("research_recording_started")).status,200);
 assert.equal((await post("engine_error")).status,200);
 assert.equal((await fetch(url+"/ready",{headers})).status,200);
 receiver.close();
 await rejected;
});
