#!/usr/bin/env node
// An explicit, offline compatibility check, not a producer dependency on a
// sibling checkout. Never import or execute consumer code or read captures.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import producer from "../../../research/config/protocol.json" with { type: "json" };

export function checkResearchContract(consumerProtocol, consumerConditions, profilePolicy, matchPolicy, metricRegistry) {
  assert.equal(producer.schemaVersion,1,"Unknown producer protocol version");
  assert.equal(consumerConditions.schema_version,"condition-catalog-v1","Unknown consumer condition catalogue");
  const ids = rows => {
    assert(Array.isArray(rows) && rows.every(row=>typeof row?.id==="string" && row.id),"Invalid condition catalogue");
    const list=rows.map(row=>row.id);
    assert.equal(list.length,new Set(list).size,"Duplicate condition ID");
    return list.sort();
  };
  // Scheduling order is deliberately independent of the analyzer's catalogue.
  assert.deepEqual(ids(producer.cases),ids(consumerConditions.conditions),"Condition IDs differ");
  assert(Number.isSafeInteger(consumerProtocol.window_count) && consumerProtocol.window_count > 0, "Invalid consumer window count");
  for (const [label,actual,expected] of [
    ["warmup",producer.warmupMs,consumerProtocol.warmup_ms],
    ["window duration",producer.windowMs,consumerProtocol.window_duration_ms],
    ["recording duration",producer.recordingMs,consumerProtocol.window_duration_ms*consumerProtocol.window_count],
    ["min samples per window",producer.minimumWindowSamples,consumerProtocol.min_samples_per_window],
    ["max samples per window",producer.maximumWindowSamples,consumerProtocol.max_samples_per_window],
    ["min samples per run",producer.minimumRunSamples,consumerProtocol.min_samples_per_run],
    ["max sample gap",producer.maximumSampleGapMs,consumerProtocol.max_sample_gap_ms],
    ["max finalize delay",producer.maximumFinalizeDelayMs,consumerProtocol.max_finalize_delay_ms],
    ["training groups",producer.calibrationSweeps,profilePolicy.gates?.minimum_training_groups],
  ]) {
    assert(Number.isSafeInteger(expected) && expected>0,`Invalid consumer ${label}`);
    assert.equal(actual, expected, `Producer/consumer ${label} differs`);
  }
  assert.equal(matchPolicy?.schema_version, "profile-match-policy-v2", "Unknown consumer match policy");
  assert.equal(metricRegistry?.schemaVersion, "metric-registry-v1", "Unknown consumer metric registry");
  const features = producer.scoringInputs.map(input => input.featureName);
  assert(Array.isArray(matchPolicy.scoring_feature_names), "Invalid scoring feature names");
  assert(Array.isArray(profilePolicy.feature_names) && features.every(name => profilePolicy.feature_names.includes(name)),
    "Producer scoring features missing from consumer profile policy");
  assert.equal(new Set(features).size, features.length, "Duplicate producer scoring feature");
  assert.deepEqual([...matchPolicy.scoring_feature_names].sort(), [...features].sort(),
    "Producer/consumer scoring features differ");
  assert.equal(matchPolicy.gates?.minimum_common_features, features.length,
    "Consumer minimum common scoring features differ");
  assert(Array.isArray(metricRegistry.definitions), "Invalid consumer metric registry definitions");
  for (const input of producer.scoringInputs) {
    const matches = metricRegistry.definitions.filter(metric => metric?.name === input.featureName);
    assert.equal(matches.length, 1, `Missing or duplicate metric definition: ${input.featureName}`);
    const [metric] = matches;
    assert.equal(metric.source, input.source, `Metric source differs: ${input.featureName}`);
    assert.deepEqual(metric.rawFields, [input.csvField], `Metric raw fields differ: ${input.featureName}`);
    assert.equal(metric.canonicalUnit, input.canonicalUnit, `Metric unit differs: ${input.featureName}`);
  }

}

export async function checkConsumerConfigDirectory(directory) {
  const read = async name => JSON.parse(await fs.readFile(path.join(directory,name),"utf8"));
  checkResearchContract(await read("passive_protocol.json"),await read("conditions.json"),await read("passive_profile_policy.json"),
    await read("passive_match_policy.json"), await read("metric_registry.json"));
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length,3,"Usage: npm run research:check-contract -- <consumer-config-directory>");
    await checkConsumerConfigDirectory(path.resolve(process.argv[2]));
    console.log("Producer and consumer acquisition contracts agree.");
  } catch(error) { console.error("Research contract check failed: "+error.message);process.exitCode=1; }
}
