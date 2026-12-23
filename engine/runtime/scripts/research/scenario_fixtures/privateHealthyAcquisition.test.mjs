import assert from 'node:assert/strict';
import test from 'node:test';
import {collectPrivateOriginals} from './privateHealthyAcquisition.mjs';
import {preparePrivateHealthyPlayer} from './privateHealthyPlayer.mjs';

test('the private acquisition requires complete same-generation originals before seal', () => {
  for (const fault of ['missing poll','pending poll','missing events','missing end','wrong session',
    'wrong run','revoked before poll','revoked at seal','repeated completion','changed clock']) {
    let current = true;
    const trial = {runId:'run-1',sourceId:'c'.repeat(32),phase:'healthy',
      challenge:{peerId:'peer',bindingId:'a'.repeat(64),offerHash:'b'.repeat(64)}};
    const sessionId = 'session', gameId = 'game';
    const launcher = preparePrivateHealthyPlayer({...trial, gameId});
    const lease = collectPrivateOriginals(launcher.accept(trial,sessionId,()=>current),sessionId,()=>current);
    const cb = lease.props.healthyRecorder;
    const identity = {sessionId,gameId,runId:trial.runId,elapsedMs:0};
    if (fault !== 'missing events') cb.event({...identity,name:'research_recording_started'},0);
    cb.browser(identity,0);
    cb.browser({...identity,elapsedMs:1},fault === 'changed clock' ? 1 : 0);
    cb.engine(['engine_runtime','encoder_pipeline'].map(source => ({...identity,source,available:true})));
    if (fault !== 'missing poll') {
      const finish = cb.beginPoll(0);
      if (fault === 'revoked before poll') current = false;
      if (fault !== 'pending poll') finish({sessionId:fault === 'wrong session' ? 'other' : sessionId});
      if (fault === 'repeated completion') finish({sessionId});
    }
    if (fault !== 'missing events' && fault !== 'missing end')
      cb.event({...identity,runId:fault === 'wrong run' ? 'other' : trial.runId,name:'research_recording_completed'},0);
    cb.complete();
    if (fault === 'revoked at seal') current = false;
    assert.equal(lease.seal(), null, fault);
  }
});

test('the private exporter refuses contained fixtures and live provenance', async () => {
  const {exportPrivatePreflight} = await import('./privateAcquisitionExport.mjs');
  const contained = {trial:{phase:'healthy'}, browser:[{},{}], engine:[{}]};
  assert.throws(() => exportPrivatePreflight(contained, {provenance:'synthetic_preflight'}), /identity required/);
  assert.throws(() => exportPrivatePreflight({...contained, acquisition:{}}, {provenance:'controlled_real'}), /identity required/);
});
