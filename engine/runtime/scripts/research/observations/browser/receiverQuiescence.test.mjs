/** Delayed/in-flight terminal receipt regression; no browser, container or media. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {quiesceReceiverObservation,publishReceiverQuiescence} from './receiverQuiescence.mjs';

const receipt={method:'n11-challenge-receiver-quiescence-v1',binding_id:'a'.repeat(64),sequence:109};
function scope(pendingReceipt){return {live:true,peerId:'first',bindingId:receipt.binding_id,pendingReceipt,stop(){this.stopped=true;}};}
function snapshot(){return {peerId:'first',bindingId:receipt.binding_id,sequence:109};}

test('stop emission before waiting for the final existing relay ACK',async()=>{
  let acknowledge;const pending=new Promise(resolve=>{acknowledge=resolve;});const s=scope(pending);
  let finished=false;const done=quiesceReceiverObservation(s,snapshot).then(value=>{finished=true;return value;});
  assert.equal(s.stopped,true);await Promise.resolve();assert.equal(finished,false);
  acknowledge();assert.deepEqual(await done,receipt);
});
test('lost receipt, changed scope or invalid final counter cannot publish completion',async()=>{
  await assert.rejects(quiesceReceiverObservation(scope(Promise.reject(Error('receipt timeout'))),snapshot),/timeout/);
  const s=scope(Promise.resolve());s.live=false;await assert.rejects(quiesceReceiverObservation(s,snapshot));
  await assert.rejects(quiesceReceiverObservation(scope(Promise.resolve()),()=>({...snapshot(),sequence:256})));
  await assert.rejects(quiesceReceiverObservation(scope(Promise.resolve()),()=>({...snapshot(),bindingId:'b'.repeat(64)})));
});
test('owned marker publication is complete, exclusive and never replaces an earlier receipt',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'n11-quiesce-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await publishReceiverQuiescence(dir,receipt);
  const target=path.join(dir,'n11-receiver-quiesced.json'),bytes=await fs.readFile(target,'utf8');
  assert.deepEqual(JSON.parse(bytes),receipt);
  await assert.rejects(publishReceiverQuiescence(dir,{...receipt,sequence:110}),{code:'EEXIST'});
  assert.equal(await fs.readFile(target,'utf8'),bytes);
  assert.deepEqual(await fs.readdir(dir),['n11-receiver-quiesced.json']);
});
test('invalid receipt shape never creates a marker',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'n11-quiesce-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const value of [{...receipt,sequence:-1},{...receipt,sequence:true},{...receipt,extra:true},{...receipt,binding_id:'x'}]){
    await assert.rejects(publishReceiverQuiescence(dir,value));
  }
  assert.deepEqual(await fs.readdir(dir),[]);
});
test('the exact page-embedded helper is self-contained in a separate JavaScript realm',async()=>{
  const embedded=vm.runInNewContext('('+quiesceReceiverObservation.toString()+')');
  const s=scope(Promise.resolve());
  assert.equal(JSON.stringify(await embedded(s,snapshot)),JSON.stringify(receipt));
  assert.equal(s.stopped,true);
});
