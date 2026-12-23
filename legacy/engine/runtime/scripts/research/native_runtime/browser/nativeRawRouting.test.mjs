/** Execute the real relay handlers with in-memory HTTP/process ports, never a container. */
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {Readable} from 'node:stream';
import {PHYSICAL_RECIPES,physicalChallengeMode} from '../../observations/protocols/physicalChallengeProtocol.mjs';
const require=createRequire(import.meta.url);
const {readAcceptanceOutput}=require('./acceptanceOutput.cjs');
const current=fs.readFileSync(new URL('./nativeBrowserRelay.cjs',import.meta.url),'utf8');

export function probeRelay(source,mode){
  let handler,listen,lines;
  let kills=0;const output=[];
  const camera=new EventEmitter();Object.assign(camera,{pid:2222,exitCode:null,signalCode:null,stdout:new EventEmitter(),kill(){kills++;}});
  const server={listen(_port,_host,callback){listen=callback;}};
  class IO {use(){} on(){} to(){return {emit(){}};} }
  const noop=()=>{};
  const modules={
    'node:http':{createServer:h=>{handler=h;return server;}},
    'node:fs':{readFileSync:()=>Buffer.from('export const fixture=true;')},
    'node:readline':{createInterface:()=>{lines=new EventEmitter();return lines;}},
    'node:child_process':{spawn:()=>camera},'socket.io':{Server:IO},
  };
  function load(name){
    if(modules[name])return modules[name];
    if(name.endsWith('nativeFaultModes.cjs'))return {shouldForwardReconnect:()=>false};
    if(name.endsWith('cameraDeathMonitor.cjs'))return {cameraDeathMonitor:noop};
    if(name.endsWith('nativeBrowserShutdown.cjs'))return {ownRelayShutdown:()=>async()=>{}};
    if(name.endsWith('socketAuth.js'))return {createEngineTokenAuth:()=>({useSocketEngineToken:noop})};
    if(name.endsWith('cameraAuthorization.js'))return {canClaimTrustedCamera:()=>false};
    if(name.endsWith('/lobby/lobby.js'))return {createLobbyManager:()=>({registerLobbyHandlers:noop})};
    if(name.endsWith('signalingRelay.js'))return {registerSignalingRelayHandlers:noop,createSignalingPeerRegistry:()=>({})};
    if(name.endsWith('engineErrorHandlers.js'))return {registerEngineErrorHandlers:noop};
    if(name.endsWith('sessionRooms.js'))return {joinSession:noop};
    if(name.endsWith('researchTelemetrySnapshot.js'))return {createResearchTelemetrySnapshot:()=>Object.assign(()=>({schemaVersion:1}),{stop(){}})};
    if(name.endsWith('linuxProcessCounters.js'))return {readLinuxProcessCounters:()=>({startTimeTicks:1})};
    if(name.endsWith('rawObservationTelemetry.cjs')||name.endsWith('rawObservationModes.cjs')||name.endsWith('physicalChallengeModes.cjs'))return require(name);
    if(name==='./acceptanceOutput.cjs')return require(name);
    throw Error('unexpected relay dependency: '+name);
  }
  vm.runInNewContext(source,{require:load,process:{env:{N10_BROWSER_ACCEPTANCE_MODE:mode,PIXELATED_ENGINE_TOKEN:'fixture-token'},stdout:{write:line=>output.push(line)}},Buffer,URL,console,setTimeout:()=>({unref(){}})});
  listen();
  lines.emit('line','N10_ACCEPTANCE '+JSON.stringify({kind:'n11_raw_identity',game_pid:3333,telemetry_path:'/tmp/tmpfixture/telemetry.json'}));
  function request(url,token='fixture-token',method='GET'){
    let status,body,headers;
    handler({url,method,headers:{authorization:'Bearer '+token}},{writeHead:(s,h)=>{status=s;headers=h;},end:b=>{body=String(b);}});
    return {status,body,headers};
  }
  return {request,sendLine:line=>lines.emit('line',line),output,get kills(){return kills;}};
}

test('the actual relay serves challenge module imports and the token-protected raw route',()=>{
  for(const mode of [...PHYSICAL_RECIPES.map(physicalChallengeMode),'n11-raw-observation','engineering-n11-resource-condition-no_injected_fault']){
    const relay=probeRelay(current,mode);
    for(const asset of ['/raw-stats.js','/raw-stream.js','/raw-artifact.js']){
      const response=relay.request(asset);assert.equal(response.status,200,mode+' '+asset);
      assert.equal(response.headers['Content-Type'],'text/javascript');
    }
    assert.equal(relay.request('/n11-raw-observation').status,200,mode);
    assert.equal(relay.request('/n11-raw-observation','wrong').status,403);
    assert.equal(relay.request('/n11-raw-observation','fixture-token','POST').status,405);
  }
});
test('unknown and ordinary modes do not install the private raw surface',()=>{
  for(const mode of ['engineering-complete','engineering-n11-physical-challenge-unknown','engineering-n11-physical-challenge-mixed_delay_pressure-extra']){
    const relay=probeRelay(current,mode);
    assert.equal(relay.request('/raw-stats.js').status,404);
    assert.equal(relay.request('/n11-raw-observation').status,404);
  }
});

function transcriptLine(recipe,padding=70000){
  // Transport-envelope fixture only; downstream lifecycle validation is separate.
  return 'N10_ACCEPTANCE '+JSON.stringify({kind:'n11_challenge_command_transcript',
    live_authority:false,transcript:{schema_version:'n11-challenge-command-transcript-v1',
      recipe,records:[{command_json:'x'.repeat(padding),ack_json:'{}'}]}});
}
test('the actual relay forwards larger bounded challenge transcripts byte for byte',()=>{
  for(const recipe of PHYSICAL_RECIPES){
    const relay=probeRelay(current,physicalChallengeMode(recipe)),line=transcriptLine(recipe);
    relay.sendLine(line);assert.equal(relay.kills,0,recipe);
    assert.ok(relay.output.includes(line+'\n'));
  }
});
test('the transcript envelope does not widen ordinary logs or accept foreign/unbounded data',()=>{
  const recipe='mixed_delay_pressure';
  for(const [mode,line] of [
    ['engineering-complete',transcriptLine(recipe)],
    [physicalChallengeMode(recipe),transcriptLine('delay_to_pressure')],
    [physicalChallengeMode(recipe),'N10_ACCEPTANCE '+JSON.stringify({kind:'other',padding:'x'.repeat(70000)})],
    [physicalChallengeMode(recipe),transcriptLine(recipe,256*1024)],
    [physicalChallengeMode(recipe),'N10_ACCEPTANCE {'+'x'.repeat(70000)],
    [physicalChallengeMode(recipe),transcriptLine(recipe).replace('"records":[','"records":null,"extra":[')],
    [physicalChallengeMode(recipe),transcriptLine(recipe).replace('"live_authority":false','"live_authority":true')],
  ]){
    const relay=probeRelay(current,mode);relay.sendLine(line);assert.equal(relay.kills,1);
    assert.ok(!relay.output.includes(line+'\n'));
    assert.ok(relay.output.some(s=>s.includes('camera_line_rejected')));
  }
});

test('relay output reaches the real host stream reader without losing larger transcript bytes',async()=>{
  for(const recipe of PHYSICAL_RECIPES){
    const mode=physicalChallengeMode(recipe),relay=probeRelay(current,mode),line=transcriptLine(recipe);
    relay.sendLine(line);assert.equal(relay.kills,0);
    const retained=[],wire=relay.output.join('');
    const chunks=Array.from({length:Math.ceil(wire.length/1023)},(_,i)=>Buffer.from(wire.slice(i*1023,(i+1)*1023)));
    await readAcceptanceOutput(Readable.from(chunks),mode,event=>retained.push(event));
    assert.deepEqual(retained.find(e=>e.kind==='n11_challenge_command_transcript'),JSON.parse(line.slice(15)));
  }
});
test('host stream reader enforces the same recipe, byte, record and authority bounds',async()=>{
  const recipe='mixed_delay_pressure',mode=physicalChallengeMode(recipe);
  const sized=bytes=>transcriptLine(recipe,bytes-transcriptLine(recipe,0).length);
  const retained=[];
  await readAcceptanceOutput(Readable.from([sized(256*1024)+'\n']),mode,e=>retained.push(e));
  assert.equal(retained.length,1);
  const tooMany=JSON.parse(transcriptLine(recipe).slice(15));
  tooMany.transcript.records.push(...Array.from({length:32},()=>({})));
  for(const [selected,line] of [
    [mode,sized(256*1024+1)],['engineering-complete',transcriptLine(recipe)],
    [mode,transcriptLine('delay_to_pressure')],
    [mode,transcriptLine(recipe).replace('"live_authority":false','"live_authority":true')],
    [mode,transcriptLine(recipe).replace('"records":[','"records":null,"extra":[')],
    [mode,'N10_ACCEPTANCE '+JSON.stringify(tooMany)],
    [mode,transcriptLine(recipe).replace('x'.repeat(70000),'é'.repeat(140000))],
  ]){
    let calls=0;
    await assert.rejects(readAcceptanceOutput(Readable.from([line+'\n']),selected,()=>{calls++;}),/line budget/);
    assert.equal(calls,0);
  }
});
