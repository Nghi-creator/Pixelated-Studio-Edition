/** Terminal-only browser stop/receipt and exclusive owned-file publication. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

// Embedded into the disposable receiver page; keep this function self-contained.
export async function quiesceReceiverObservation(scope,snapshot){
  if(!scope||!scope.live||typeof scope.stop!=='function'||!scope.pendingReceipt||
    typeof scope.pendingReceipt.then!=='function')throw Error('receiver receipt unavailable');
  scope.stop();
  await scope.pendingReceipt; // Existing relay receipt has its unchanged 250 ms bound.
  const last=snapshot();
  if(!scope.live||!last||last.peerId!==scope.peerId||last.bindingId!==scope.bindingId||
    !Number.isSafeInteger(last.sequence)||last.sequence<0||last.sequence>=256||
    !/^[a-f0-9]{64}$/.test(scope.bindingId))throw Error('receiver receipt changed');
  return {method:'n11-challenge-receiver-quiescence-v1',binding_id:scope.bindingId,sequence:last.sequence};
}

export async function publishReceiverQuiescence(directory,receipt,{io=fs}={}){
  if(!receipt||Object.keys(receipt).sort().join(',')!=='binding_id,method,sequence'||
    receipt.method!=='n11-challenge-receiver-quiescence-v1'||
    typeof receipt.binding_id!=='string'||!/^[a-f0-9]{64}$/.test(receipt.binding_id)||
    !Number.isSafeInteger(receipt.sequence)||receipt.sequence<0||receipt.sequence>=256)
    throw Error('closed receiver receipt required');
  const temporary=path.join(directory,'.n11-receiver-'+randomUUID()+'.tmp');
  const removeTemporary=async()=>{
    try{await io.unlink(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}
  };
  try{
    await io.writeFile(temporary,JSON.stringify(receipt),{flag:'wx',mode:0o644});
    await io.link(temporary,path.join(directory,'n11-receiver-quiesced.json'));
  }finally{
    await removeTemporary();
  }
}
