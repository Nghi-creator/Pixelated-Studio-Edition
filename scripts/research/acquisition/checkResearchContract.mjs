#!/usr/bin/env node
// An explicit, offline compatibility check, not a producer dependency on a
// sibling checkout. Never import or execute consumer code or read captures.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import producer from "../../../research/config/protocol.json" with { type: "json" };

export function checkResearchContract(consumerProtocol, consumerConditions, profilePolicy) {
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
}

export async function checkConsumerConfigDirectory(directory) {
  const read = async name => JSON.parse(await fs.readFile(path.join(directory,name),"utf8"));
  checkResearchContract(await read("passive_protocol.json"),await read("conditions.json"),await read("passive_profile_policy.json"));
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length,3,"Usage: npm run research:check-contract -- <consumer-config-directory>");
    await checkConsumerConfigDirectory(path.resolve(process.argv[2]));
    console.log("Producer and consumer acquisition contracts agree.");
  } catch(error) { console.error("Research contract check failed: "+error.message);process.exitCode=1; }
}
