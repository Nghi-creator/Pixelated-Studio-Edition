import assert from "node:assert/strict";
import test from "node:test";
import { parseEngineStatus, requireIdleEngine } from "../../../research/shared/runtime/engineStatus.mjs";

const idle = {activeSessionId:null,retroarchRunning:false,cameraRunning:false};
test("synthetic incomplete health cannot establish an idle engine",()=>{
  for(const state of [{},null,{...idle,activeSessionId:undefined},{...idle,activeSessionId:""},
    {...idle,cameraRunning:0},{...idle,retroarchRunning:null}]) {
    assert.throws(()=>parseEngineStatus(JSON.stringify(state)));
  }
});
test("synthetic authenticated health needs a null session and both processes stopped",()=>{
  requireIdleEngine(parseEngineStatus(JSON.stringify(idle)));
  for(const state of [{...idle,activeSessionId:"other"},{...idle,cameraRunning:true},
    {...idle,retroarchRunning:true}]) {
    assert.throws(()=>requireIdleEngine(parseEngineStatus(JSON.stringify(state))));
  }
});
