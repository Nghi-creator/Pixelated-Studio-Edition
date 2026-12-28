import assert from "node:assert/strict";
import test from "node:test";
import {checkResearchContract} from "./checkResearchContract.mjs";
import producer from "../../../research/config/protocol.json" with { type: "json" };

const protocol = {
  warmup_ms:15000,window_count:6,window_duration_ms:10000,
  min_samples_per_window:9,max_samples_per_window:11,min_samples_per_run:60,max_sample_gap_ms:1500,max_finalize_delay_ms:7000,
};
const catalogue = {schema_version:"condition-catalog-v1",conditions:[
  "normal_playback","fixed_relay_delay","client_delay_before_draw","host_frame_production_slowdown",
  "capture_pre_encode_delay","sender_queue_buildup","variable_path_delay",
].map(id=>({id}))};
const policy = {gates:{minimum_training_groups:5},feature_names:producer.scoringInputs.map(input => input.featureName)};
const match = { schema_version:"profile-match-policy-v2", gates:{minimum_common_features:13},
  scoring_feature_names:producer.scoringInputs.map(input => input.featureName) };
const registry = { schemaVersion:"metric-registry-v1",
  definitions:producer.scoringInputs.map(input => ({
    name:input.featureName, source:input.source, rawFields:[input.csvField], canonicalUnit:input.canonicalUnit,
  })) };
const check = (protocol, catalogue, policy, matchPolicy = match, metricRegistry = registry) =>
  checkResearchContract(protocol, catalogue, policy, matchPolicy, metricRegistry);
test("producer contracts match independent consumer configuration regardless of case ordering",()=>{
 check(protocol,catalogue,policy);
});
test("producer and consumer protocol drift fails closed",()=>{
 for (const key of Object.keys(protocol)) assert.throws(()=>check({...protocol,[key]:protocol[key]+1},catalogue,policy));
 assert.throws(()=>check(protocol,catalogue,{gates:{minimum_training_groups:6}}),/training groups/);
 assert.throws(()=>check(protocol,{...catalogue,conditions:catalogue.conditions.slice(1)},policy),/Condition IDs/);
 assert.throws(()=>check(protocol,{...catalogue,conditions:[...catalogue.conditions,catalogue.conditions[0]]},policy),/Duplicate condition/);
});

test("window count cannot be coerced by multiplication", () => {
  for (const count of ["6", [6]]) {
    assert.throws(() => check({...protocol, window_count: count}, catalogue, policy), /window count/);
  }
});

test("drift in scoring fields, source, or ownership fails closed", () => {
  assert.throws(() => check(protocol, catalogue, policy, {
    ...match, scoring_feature_names:match.scoring_feature_names.filter(name => name !== "host.game_rss_mib"),
  }), /scoring features differ/);
  assert.throws(() => check(protocol, catalogue, {...policy, feature_names:policy.feature_names.slice(1)}), /missing from consumer profile policy/);
  assert.throws(() => check(protocol, catalogue, policy, {
    ...match, gates:{minimum_common_features:12},
  }), /minimum common scoring features/);
  for (const changed of [{rawFields:["emulator_rss_bytes"]}, {source:"browser_webrtc"}, {canonicalUnit:"bytes"}]) {
    const definitions = registry.definitions.map(metric => metric.name === "host.game_rss_mib"
      ? {...metric,...changed} : metric);
    assert.throws(() => check(protocol,catalogue,policy,match,{...registry,definitions}), /Metric .* differs?/);
  }
});
