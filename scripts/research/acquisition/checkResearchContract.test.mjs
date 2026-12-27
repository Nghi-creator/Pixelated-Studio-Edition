import assert from "node:assert/strict";
import test from "node:test";
import {checkResearchContract} from "./checkResearchContract.mjs";

const protocol = {
  warmup_ms:15000,window_count:6,window_duration_ms:10000,
  min_samples_per_window:9,max_samples_per_window:11,min_samples_per_run:60,max_sample_gap_ms:1500,max_finalize_delay_ms:7000,
};
const catalogue = {schema_version:"condition-catalog-v1",conditions:[
  "normal_playback","fixed_relay_delay","client_delay_before_draw","host_frame_production_slowdown",
  "capture_pre_encode_delay","sender_queue_buildup","variable_path_delay",
].map(id=>({id}))};
const policy = {gates:{minimum_training_groups:5}};
test("producer contracts match independent consumer configuration regardless of case ordering",()=>{
 checkResearchContract(protocol,catalogue,policy);
});
test("producer and consumer protocol drift fails closed",()=>{
 for (const key of Object.keys(protocol)) assert.throws(()=>checkResearchContract({...protocol,[key]:protocol[key]+1},catalogue,policy));
 assert.throws(()=>checkResearchContract(protocol,catalogue,{gates:{minimum_training_groups:6}}),/training groups/);
 assert.throws(()=>checkResearchContract(protocol,{...catalogue,conditions:catalogue.conditions.slice(1)},policy),/Condition IDs/);
 assert.throws(()=>checkResearchContract(protocol,{...catalogue,conditions:[...catalogue.conditions,catalogue.conditions[0]]},policy),/Duplicate condition/);
});

test("window count cannot be coerced by multiplication", () => {
  for (const count of ["6", [6]]) {
    assert.throws(() => checkResearchContract({...protocol, window_count: count}, catalogue, policy), /window count/);
  }
});
