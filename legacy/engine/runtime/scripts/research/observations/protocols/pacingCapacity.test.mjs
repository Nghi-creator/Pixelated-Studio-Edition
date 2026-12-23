/** Synthetic capacity vectors, never acquired data. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture as defaultFixture} from '../receipts/pacingReceiptFixture.mjs';
import {CAPACITY_GRID,pacingVariant} from './pacingVariants.mjs';
import {inspectPacingAcquisition} from '../receipts/pacingReceipt.mjs';
function fixture(index,confirmation=false){
 const run=defaultFixture(),variant=pacingVariant({calibrationIndex:index,confirmation});
 Object.assign(run,{method:variant.method,role:variant.role});
 for(const e of run.events)if(e.observation){
  e.observation.method=variant.ownedMethod;e.observation.started=true;
  if(!e.observation.stopped)e.observation.sleep_time_us=variant.delay;
 }
 const gen=run.events.find(e=>e.kind==='n11_pair_dispatched').request.generation;
 const clock='worker-monotonic-'+createHash('sha256').update(JSON.stringify({owner:gen.owner,peer:gen.peer,pipeline:gen.pipeline})).digest('hex');
 const references=phase=>run.events.find(e=>e.kind==='n11_pacing_reference'&&e.phase===phase).samples;
 const rows=[...references('healthy'),...run.events.filter(e=>e.kind==='n11_pair_native'),...references('post')];
 for(const [i,row] of rows.entries()){
  row.sequence=i+1;row.native_read={method:'native-counter-read-brackets-v1',clock_id:clock,basis:'worker_elapsed_monotonic_ns',read_start_ns:row.at_ns-1e8,read_end_ns:row.at_ns-1e8+1e6};
 }
 return run;
}
test('capacity has only eight fixed indices, separate identities and no arbitrary delay',()=>{
 assert.deepEqual(CAPACITY_GRID,[0,30000,32000,34000,36000,37500,40000,50000]);
 for(const [i,delay] of CAPACITY_GRID.entries()){
  assert.equal(pacingVariant({calibrationIndex:i}).delay,delay);
  const receipt=inspectPacingAcquisition(fixture(i),{calibrationIndex:i});
  assert.equal(receipt.native_counter_reads.reference_reads,true);
  assert.equal(receipt.native_counter_reads.read_count,19);
  assert.equal(receipt.accepted_diagnostic_groups,0);assert.equal(receipt.diagnostic_label,null);
  assert.equal(receipt.contrast,undefined);
 }
 for(const calibrationIndex of [-1,8,true,1.5,'1',NaN])assert.throws(()=>pacingVariant({calibrationIndex}));
 assert.throws(()=>pacingVariant({calibrationIndex:1,contrast:true}));
 assert.throws(()=>pacingVariant({confirmation:true}));
 assert.throws(()=>inspectPacingAcquisition(fixture(1)));
});
test('capacity requires healthy/post worker brackets and zero-delay start acknowledgement',()=>{
 for(const phase of ['healthy','post']){
  const run=fixture(0);delete run.events.find(e=>e.kind==='n11_pacing_reference'&&e.phase===phase).samples[0].native_read;
  assert.throws(()=>inspectPacingAcquisition(run,{calibrationIndex:0}));
 }
 for(const change of [r=>delete r.started,r=>r.started=false,r=>r.sleep_time_us=30000]){
  const run=fixture(0);change(run.events.find(e=>e.kind==='n11_pacing_started').observation);
  assert.throws(()=>inspectPacingAcquisition(run,{calibrationIndex:0}));
 }
 const run=fixture(1);run.events.find(e=>e.kind==='n11_pacing_reference'&&e.phase==='post').samples[0].native_read.clock_id='worker-monotonic-'+'f'.repeat(64);
 assert.throws(()=>inspectPacingAcquisition(run,{calibrationIndex:1}));
});
test('confirmation retains separate role and actual-contrast indicators',()=>{
 const run=fixture(3,true);
 const result=inspectPacingAcquisition(run,{calibrationIndex:3,confirmation:true});
 assert.equal(result.capacity.role,'confirmation');assert.equal(result.contrast.delay_us,34000);
 assert.equal(result.indicators.initial_native_above_target,false);
 assert.equal(result.contrast.independent_n3_check,'required_unavailable_in_producer');
 assert.throws(()=>inspectPacingAcquisition(run,{calibrationIndex:3}));
});
