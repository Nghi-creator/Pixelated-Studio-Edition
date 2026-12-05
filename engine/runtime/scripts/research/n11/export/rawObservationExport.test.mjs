import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {exportRawObservation,exportObservedPhase} from './rawObservationExport.mjs';

const runtime=fileURLToPath(new URL('../../../../',import.meta.url));
function source(){
  const start=Date.parse('2026-11-02T00:00:00Z');
  const browser_samples=Array.from({length:8},(_,i)=>({capturedAt:new Date(start+i*1000).toISOString(),elapsedMs:i*1000,
    sessionId:'native_acceptance',gameId:'frozen-bubble-fixture',playerMode:'host',status:'playing',fps:30,bitrateKbps:1500,
    packetsLostTotal:0,packetsLostDelta:0,jitterMs:0,iceConnectionState:'connected',connectionState:'connected',lastEngineError:null,
    availableIncomingBitrateKbps:null,roundTripTimeMs:null,decodeTimeMeanMs:1,jitterBufferDelayMeanMs:2,
    framesDecoded:i*30,framesDropped:0,freezeCount:0,freezeDurationTotalMs:0,keyFramesDecoded:1}));
  const engine_snapshots=[-1,1,3,5,8].map((seconds,i)=>({schemaVersion:1,sessionId:'native_acceptance',sampleSequence:i+1,sampleIntervalMs:1000,
    capturedAt:new Date(start+seconds*1000).toISOString(),engine:{nodeRunning:true,cameraRunning:true,emulatorRunning:true,
      nodeCpuPercent:11,nodeRssMb:12,cameraCpuPercent:21,cameraRssMb:22,emulatorCpuPercent:31,emulatorRssMb:32,
      runtimeKind:'native_linux',cpuCapacityCores:2,logicalCpuCount:8,peerCount:1},
    encoder:{available:true,error:null,framesInTotal:i*30,framesOutTotal:i*29,framesDroppedTotal:0,queueLevelBuffers:0,
      targetBitrateKbps:1500,targetFps:30,cpuUsed:6,maxQuantizer:48,pipelineDelayProxyMs:null,updatedAt:new Date(start+seconds*1000).toISOString()}}));
  return {status:'passed',browser:'test-browser',raw_observation:{started_at:new Date(start).toISOString(),browser_samples,engine_snapshots,failure:null}};
}
const plan={acquisition_id:'n11-raw-unit',producer_revision:'a'.repeat(40),source_manifest_hash:'sha256:'+'b'.repeat(64),image:'sha256:'+'c'.repeat(64)};
function members(bytes){
  const files={};
  const text=(offset,length)=>Buffer.from(bytes.slice(offset,offset+length)).toString().replace(/\0.*$/s,'');
  for(let offset=0;offset<bytes.length&&bytes[offset];){const name=text(offset,100),size=parseInt(text(offset+124,12),8);
    files[name]=text(offset+512,size);offset+=512+Math.ceil(size/512)*512;}
  return files;
}

test('raw export preserves process roles, UTC timestamps and excluded source samples',async()=>{
  const result=await exportRawObservation(runtime,source(),plan);
  assert.deepEqual(result.excluded_engine_snapshots,[{sample_sequence:1,reason:'outside_browser_wall_derived_window'},{sample_sequence:5,reason:'outside_browser_wall_derived_window'}]);
  const files=members(result.archive);
  const rows=files['engine-telemetry.csv'].split('\n');
  const columns=rows[0].split(','),values=rows[1].split(',');
  const row=Object.fromEntries(columns.map((name,i)=>[name,values[i]]));
  assert.equal(row.captured_at,'2026-11-02T00:00:01.000Z');assert.equal(row.elapsed_ms,'1000');
  assert.equal(row.node_cpu_percent,'11');assert.equal(row.camera_cpu_percent,'21');assert.equal(row.emulator_cpu_percent,'31');
  assert.equal(row.sample_sequence,'2');assert.equal(row.pipeline_delay_proxy_ms,'');
  const summary=JSON.parse(files['summary.json']);
  assert.equal(summary.recording.durationMs,7000);assert.equal(summary.validity.isValid,true);
  assert.equal(summary.validity.sources.engineRuntime.sampleCount,3);
  assert.equal(JSON.parse(files['bundle-manifest.json']).phase,'healthy');
  assert.equal(result.context.workloadId,'frozen-bubble-fixture');
});

test('missing engine source remains unavailable and failed capture is never exported',async()=>{
  const acquisition=source();acquisition.raw_observation.engine_snapshots=[];
  const files=members((await exportRawObservation(runtime,acquisition,plan)).archive);
  assert.equal(JSON.parse(files['summary.json']).validity.isValid,false);
  assert.equal(JSON.parse(files['bundle-manifest.json']).telemetrySources.engine_runtime,'unavailable');
  await assert.rejects(exportRawObservation(runtime,{...acquisition,status:'failed'},plan),/incomplete/);
  acquisition.raw_observation.engine_snapshots=source().raw_observation.engine_snapshots.reverse();
  await assert.rejects(exportRawObservation(runtime,acquisition,plan),/sequence/);
});

test('source-local export is opt-in and binds the original phase/evidence bytes',async()=>{
  const {createHash}=await import('node:crypto');
  const acquisition=source();
  const ordinary=await exportRawObservation(runtime,acquisition,plan);
  assert.equal(JSON.parse(members(ordinary.archive)['bundle-manifest.json']).sourceLocalPhase,undefined);
  assert.equal(ordinary.context.versions.pixelatedTemporalContract,undefined);
  const result=await exportRawObservation(runtime,acquisition,{...plan,temporal_contract:'source_local_stable_phase_v1'});
  const declaration=JSON.parse(members(result.archive)['bundle-manifest.json']).sourceLocalPhase;
  assert.deepEqual(declaration,{schemaVersion:'source-local-stable-phase-v1',basis:'operator_declared_not_authenticated',
    phase:'healthy',comparisonCaseId:plan.acquisition_id,elapsedStartMs:0,elapsedEndMs:7000,
    evidenceSha256:'sha256:'+createHash('sha256').update(JSON.stringify(acquisition,null,2)+'\n').digest('hex')});
  assert.equal(result.context.versions.pixelatedTemporalContract,'source_local_stable_phase_v1');
});


test('contrast phase exports carry an exact separate acquisition/context partition',async()=>{
  const acquisition=source();acquisition.method='n11-contained-paired-phase-v1';acquisition.role='engineering_pair_phase_no_label';
  Object.assign(acquisition.raw_observation,{version:'n11-contained-raw-samples-v1',phase:'degraded',comparison_case_id:plan.acquisition_id});
  acquisition.raw_observation.browser_samples=acquisition.raw_observation.browser_samples.slice(0,4);
  const contrastPlan={...plan,temporal_contract:'source_local_stable_phase_v1',schema_version:'n11-contained-pacing-contrast-plan-v1',
    mode:'engineering-n11-pacing-contrast',fault:{method:'owned_identity_pacing_contrast_v1',delay_us:37500}};
  const result=await exportObservedPhase(runtime,acquisition,contrastPlan);
  assert.equal(result.context.compatibilityGroup,'contained-native-contrast-source-local-v1');
  assert.equal(result.context.versions.pixelatedAcquisitionProtocol,'n11-contained-contrast-phase-v1');
  assert.equal(result.context.versions.n11ContrastProtocol,'fixed-pacing-37500-cadence-30-24-v1');
  await assert.rejects(()=>exportObservedPhase(runtime,acquisition,{...contrastPlan,fault:{...contrastPlan.fault,delay_us:50000}}));
});

test('capacity grid and confirmation exports share protocol without dose context leakage',async()=>{
 const {CAPACITY_GRID,pacingVariant}=await import('../protocols/pacingVariants.mjs');
 const contexts=[];
 for(const confirmation of [false,true])for(const index of [0,3,7]){
  const variant=pacingVariant({calibrationIndex:index,confirmation}),role=confirmation?'confirmation':'calibration';
  const acquisition=source();acquisition.method='n11-contained-paired-phase-v1';acquisition.role='engineering_pair_phase_no_label';
  Object.assign(acquisition.raw_observation,{version:'n11-contained-raw-samples-v1',phase:'degraded',comparison_case_id:plan.acquisition_id});
  acquisition.raw_observation.browser_samples=acquisition.raw_observation.browser_samples.slice(0,4);
  const capacityPlan={...plan,temporal_contract:'source_local_stable_phase_v1',schema_version:'n11-contained-pacing-capacity-'+role+'-plan-v1',
   capacity:{method:'n11-capacity-calibration-v1',grid_index:index,role},fault:{method:variant.ownedMethod,delay_us:variant.delay}};
  const result=await exportObservedPhase(runtime,acquisition,capacityPlan);contexts.push(result.context);
  assert.equal(result.context.versions.n11CapacityProtocol,'fixed-grid-'+CAPACITY_GRID.join('-')+'-cadence-30-24-v1');
  assert.equal(result.context.compatibilityGroup,'contained-capacity-source-local-v1');
  await assert.rejects(()=>exportObservedPhase(runtime,acquisition,{...capacityPlan,capacity:{...capacityPlan.capacity,grid_index:null}}));
 }
 assert.ok(contexts.every(c=>JSON.stringify(c)===JSON.stringify(contexts[0])));
});

test('condition arms export one common context without active condition leakage',async()=>{
 const {CONDITIONS,CONDITION_PROTOCOL,CONDITION_MARKER,conditionVariant}=await import('../protocols/conditionProtocol.mjs');
 const contexts=[];
 for(const condition of CONDITIONS){
  const v=conditionVariant(condition),acquisition=source();acquisition.method='n11-contained-paired-phase-v1';acquisition.role='engineering_pair_phase_no_label';
  Object.assign(acquisition.raw_observation,{version:'n11-contained-raw-samples-v1',phase:'degraded',comparison_case_id:plan.acquisition_id});
  acquisition.raw_observation.browser_samples=acquisition.raw_observation.browser_samples.slice(0,4);
  const conditionPlan={...plan,temporal_contract:'source_local_stable_phase_v1',schema_version:'n11-contained-condition-plan-v1',mode:'engineering-n11-condition-'+condition,
   condition:{method:CONDITION_PROTOCOL,name:condition,recipe:CONDITION_MARKER},fault:{method:'fixed_owned_condition_v1',delay_us:v.delay,workers:v.pressureWorkers}};
  const result=await exportObservedPhase(runtime,acquisition,conditionPlan);contexts.push(result.context);
  assert.equal(result.context.versions.n11ConditionProtocol,CONDITION_MARKER);assert.equal(result.context.compatibilityGroup,'contained-condition-witness-source-local-v1');
  assert.ok(!JSON.stringify(result.context).includes(condition));
  await assert.rejects(()=>exportObservedPhase(runtime,acquisition,{...conditionPlan,fault:{...conditionPlan.fault,workers:1}}));
 }
 assert.ok(contexts.every(c=>JSON.stringify(c)===JSON.stringify(contexts[0])));
});

test('resource phase exports have their own common context and fixed source declaration',async()=>{
 const {CONDITIONS,CONDITION_PROTOCOL,CONDITION_MARKER,conditionVariant}=await import('../protocols/conditionProtocol.mjs');
 const {resourceMode,resourceDeclaration,RESOURCE_METHOD}=await import('../protocols/resourceProtocol.mjs');
 const contexts=[];
 for(const condition of CONDITIONS){
  const v=conditionVariant(condition),acquisition=source();acquisition.method='n11-contained-paired-phase-v1';acquisition.role='engineering_pair_phase_no_label';
  Object.assign(acquisition.raw_observation,{version:'n11-contained-raw-samples-v1',phase:'degraded',comparison_case_id:plan.acquisition_id});
  acquisition.raw_observation.browser_samples=acquisition.raw_observation.browser_samples.slice(0,4);
  const p={...plan,temporal_contract:'source_local_stable_phase_v1',schema_version:'n11-contained-resource-condition-plan-v1',mode:resourceMode(condition),resources:resourceDeclaration(),condition:{method:CONDITION_PROTOCOL,name:condition,recipe:CONDITION_MARKER},fault:{method:'fixed_owned_condition_v1',delay_us:v.delay,workers:v.pressureWorkers}};
  const result=await exportObservedPhase(runtime,acquisition,p);contexts.push(result.context);
  assert.equal(result.context.compatibilityGroup,'contained-resource-condition-source-local-v1');assert.equal(result.context.versions.n11ResourceProtocol,RESOURCE_METHOD);assert.ok(!JSON.stringify(result.context).includes(condition));
  await assert.rejects(exportObservedPhase(runtime,acquisition,{...p,resources:{...p.resources,maximum_samples:129}}));
 }
 assert.ok(contexts.every(c=>JSON.stringify(c)===JSON.stringify(contexts[0])));
});

// Test-only receipt verifier. Inputs are immutable synthetic producer bytes and
// independently supplied fixtures for the proposed runner and browser records.
async function checkHealthyReceipt({trial, opened, completed, receipt, archive}) {
  const {createHash} = await import('node:crypto');
  const files = members(archive); // trusted tar emitted by the fixture writer
  const manifest = JSON.parse(files['bundle-manifest.json']);
  const meta = JSON.parse(files['run-metadata.json']);
  const rows = name => {
    const [header, ...data] = files[name].trimEnd().split('\n');
    const keys = header.split(',');
    // Only for these generated fixtures, which contain no quoted CSV fields.
    return data.map(line => Object.fromEntries(line.split(',').map((v,i) => [keys[i],v])));
  };
  const browser = rows('stream-telemetry.csv');
  const encoder = rows('engine-telemetry.csv').filter(r => r.source === 'encoder_pipeline' && r.available === 'true');
  assert.ok(encoder.length && browser.length >= 2);
  for (const r of encoder) {
    assert.equal(r.target_fps, String(trial.target_fps));
    assert.equal(r.target_bitrate_kbps, String(trial.target_bitrate_kbps));
  }
  for (const r of browser) {
    assert.equal(r.session_id, trial.session_id);
    assert.equal(r.game_id, trial.workload_id);
  }
  assert.equal(meta.sessionId, trial.session_id);
  assert.equal(meta.game.id, trial.workload_id);
  assert.deepEqual(meta.streamProfile, trial.profile);
  assert.equal(manifest.producerVersion, trial.producer_revision);
  assert.equal(meta.runId, trial.run_id);
  assert.equal(manifest.runId, trial.run_id);
  assert.equal(manifest.phase, 'healthy');
  assert.equal(trial.phase, 'healthy');
  assert.equal(trial.state, 'complete');
  for (const key of ['campaign_id','run_id','peer_generation','challenge','session_id','workload_id'])
    assert.ok(typeof trial[key] === 'string' && trial[key].trim().length > 0);
  assert.match(trial.source_id, /^[a-f0-9]{32}$/);
  for (const rev of [trial.core_revision,trial.producer_revision]) assert.match(rev,/^[a-f0-9]{40}$/);
  for (const n of [trial.start_ns,trial.end_ns]) assert.ok(Number.isSafeInteger(n) && n >= 0);
  const digest = 'sha256:' + createHash('sha256').update(archive).digest('hex');
  const binding = {
    campaign_id: trial.campaign_id, source_id: trial.source_id, run_id: trial.run_id,
    core_revision: trial.core_revision, producer_revision: trial.producer_revision,
    workload_id: trial.workload_id, profile: trial.profile, target_fps: trial.target_fps,
    target_bitrate_kbps: trial.target_bitrate_kbps, session_id: trial.session_id,
    peer_generation: trial.peer_generation, challenge: trial.challenge, phase: 'healthy',
  };
  for (const event of [opened, completed]) {
    assert.ok(event);
    assert.deepEqual(event.binding, binding);
    assert.ok(Number.isSafeInteger(event.runner_ns));
  }
  assert.equal(opened.kind, 'challenge_issued');
  assert.equal(completed.kind, 'completion_observed');
  assert.equal(completed.bundle_sha256, digest);
  assert.ok(trial.start_ns <= opened.runner_ns && opened.runner_ns < completed.runner_ns &&
    completed.runner_ns <= trial.end_ns);
  const bounds = browser.map(r => Number(r.elapsed_ms));
  assert.ok(bounds.every((v,i) => Number.isFinite(v) && v >= 0 && (!i || v > bounds[i-1])));
  assert.deepEqual(receipt, {
    schema_version: 'n5-healthy-browser-receipt-draft-v1', evidence_kind: 'synthetic',
    binding, bundle_sha256: digest, browser_elapsed_ms: [bounds[0], bounds.at(-1)],
  });
}

test('prospective N5 healthy receipt validates only a bound synthetic capture', async t => {
  const {createHash} = await import('node:crypto');
  const {archive} = await exportRawObservation(runtime, source(), plan);
  const digest = 'sha256:' + createHash('sha256').update(archive).digest('hex');
  const binding = {
    campaign_id:'campaign-1', source_id:'c'.repeat(32), run_id:plan.acquisition_id,
    core_revision:'d'.repeat(40), producer_revision:plan.producer_revision,
    workload_id:'frozen-bubble-fixture', profile:{id:'balanced',fps:30,bitrateKbps:1500},
    target_fps:30, target_bitrate_kbps:1500, session_id:'native_acceptance',
    peer_generation:'fixture-peer-generation-1', challenge:'fixture-single-use-1', phase:'healthy',
  };
  const fixture = {
    archive, trial:{...binding, state:'complete', start_ns:10000000000, end_ns:40000000000},
    opened:{kind:'challenge_issued', runner_ns:11000000000, binding},
    completed:{kind:'completion_observed', runner_ns:21000000000, binding, bundle_sha256:digest},
    receipt:{schema_version:'n5-healthy-browser-receipt-draft-v1', evidence_kind:'synthetic',
      binding, bundle_sha256:digest, browser_elapsed_ms:[0,7000]},
  };
  await checkHealthyReceipt(fixture);
  for (const [name, mutate] of Object.entries({
    wrong_trial: f => { f.trial.run_id = 'other'; },
    wrong_phase: f => { f.trial.phase = 'recovery'; },
    wrong_digest: f => { f.receipt.bundle_sha256 = 'sha256:'+'0'.repeat(64); },
    missing_open: f => { delete f.opened; },
    missing_completion: f => { delete f.completed; },
    replaced_peer: f => { f.trial.peer_generation = 'reconnected'; },
    late_completion: f => { f.completed.runner_ns = f.trial.end_ns+1; },
    wrong_native_interval: f => { f.receipt.browser_elapsed_ms[1]--; },
    wrong_settings: f => { f.trial.target_fps = 60; },
    wrong_source: f => { f.trial.source_id = 'e'.repeat(32); },
    wrong_revision: f => { f.trial.producer_revision = 'f'.repeat(40); },
  })) {
    await t.test(name, async () => {
      const changed = structuredClone(fixture);
      mutate(changed);
      await assert.rejects(checkHealthyReceipt(changed), {code:'ERR_ASSERTION'});
    });
  }
});

test('healthy campaign owner retains a single challenge-bound producer archive', async t => {
  const {mkdtemp, readFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {createHash} = await import('node:crypto');
  const {retainHealthyBrowserCapture} = await import('../../n5/healthyBrowserCapture.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'n5-healthy-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const challenge = {peerId:'fixture', bindingId:'1'.repeat(64), offerHash:'2'.repeat(64)};
  let expected;
  const options = {
    directory, challenge, phase:'healthy', isCurrent: binding => binding.offerHash === challenge.offerHash,
    async recordFresh(binding) {
      const acquisition = source();
      expected = await exportRawObservation(runtime, acquisition,
        {...plan, temporal_contract:'source_local_stable_phase_v1'});
      return {...expected, binding, elapsedMs:acquisition.raw_observation.browser_samples.map(s => s.elapsedMs)};
    },
  };
  const reply = await retainHealthyBrowserCapture(options);
  const slot = join(directory, challenge.bindingId);
  const bytes = await readFile(join(slot, 'bundle.tar'));
  assert.deepEqual(bytes, Buffer.from(expected.archive));
  assert.deepEqual(JSON.parse(await readFile(join(slot, 'context.json'))), expected.context);
  const {browserBundleReceipt} = await import('../../../../src/signaling/receiverObservations.ts');
  assert.deepEqual(browserBundleReceipt(reply), reply);
  assert.deepEqual(JSON.parse(await readFile(join(slot, 'browser-capture.json'))),
    {phase:'healthy', challenge, provisionalReply:reply});
  assert.deepEqual(reply, {peerId:challenge.peerId, bindingId:challenge.bindingId, bundleSha256:createHash('sha256').update(bytes).digest('hex'),
    elapsedStartMs:0, elapsedEndMs:7000});
  await assert.rejects(retainHealthyBrowserCapture(options), {code:'EEXIST'});

  for (const [i, mode] of ['missing_archive', 'wrong_binding', 'replaced_offer'].entries()) {
    let current = true;
    const next = {...challenge, bindingId:String(i + 3).repeat(64)};
    await assert.rejects(retainHealthyBrowserCapture({...options, challenge:next, isCurrent:() => current,
      async recordFresh(binding) {
        const captured = await options.recordFresh(binding);
        if (mode === 'wrong_binding') captured.binding = challenge;
        if (mode === 'missing_archive') delete captured.archive;
        if (mode === 'replaced_offer') current = false;
        return captured;
      },
    }), /bound browser export|no longer current/);
    await assert.rejects(readFile(join(directory, next.bindingId, 'bundle.tar')), {code:'ENOENT'});
  }
});
