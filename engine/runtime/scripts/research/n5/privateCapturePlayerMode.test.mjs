import assert from 'node:assert/strict';
import test from 'node:test';
import {bindPrivateCapturePlayerMode} from './privateCapturePlayerMode.mjs';

test('private export declares the observed guest, not the launcher default', () => {
  const original = Object.freeze({playerMode:'host',runId:'run'});
  const result = bindPrivateCapturePlayerMode(original,[{playerMode:'guest'},{playerMode:'guest'}]);
  assert.deepEqual(result,{playerMode:'guest',runId:'run'});
  assert.equal(original.playerMode,'host');
});

test('consistent host remains host', () => {
  assert.equal(bindPrivateCapturePlayerMode({playerMode:'host'},[{playerMode:'host'}]).playerMode,'host');
});

test('private export refuses unknown, absent or switched receiver roles', () => {
  for (const samples of [[],[{}],[{playerMode:'guest'},{playerMode:'host'}],[{playerMode:'spectator'}]]) {
    assert.throws(()=>bindPrivateCapturePlayerMode({},samples),/role is missing or changed/);
  }
});
