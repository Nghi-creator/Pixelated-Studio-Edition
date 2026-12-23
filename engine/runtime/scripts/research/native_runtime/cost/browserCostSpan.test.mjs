import assert from "node:assert/strict";
import test from "node:test";
import { BrowserCostSpan } from "./browserCostSpan.mjs";
import { createHash } from "node:crypto";

const sha = (value) => createHash("sha256").update(value).digest("hex");
export function processCpuSample(info, atNs) {
  if (!Array.isArray(info) || info.length > 128 || !info.length) throw new Error("process inventory unavailable");
  let cpu = 0;
  const identities = [];
  for (const item of info) {
    if (!Number.isSafeInteger(item.id) || item.id < 1 || typeof item.type !== "string"
        || !Number.isFinite(item.cpuTime) || item.cpuTime < 0 || item.cpuTime > Number.MAX_SAFE_INTEGER) throw new Error("process counter unavailable");
    identities.push([item.id, item.type]);
    cpu += item.cpuTime;
  }
  if (new Set(identities.map((item) => item[0])).size !== identities.length)
    throw new Error("duplicate browser process identity");
  identities.sort((a, b) => a[0] - b[0]);
  return { host_at_ns: atNs, cpu_seconds: cpu, process_count: identities.length,
    inventory_hash: sha(JSON.stringify(identities)) };
}

const sample = async (session) => processCpuSample((await session.send("SystemInfo.getProcessInfo")).processInfo, Number(process.hrtime.bigint()));

test("browser CPU span retains failed prefix and finishes idempotently", async () => {
  let count = 0, detached = 0;
  const session = { send: async () => ({ processInfo: [{ id: 1, type: "browser", cpuTime: ++count }] }), detach: async () => { detached++; } };
  const span = new BrowserCostSpan({ newBrowserCDPSession: async () => session }, { sample });
  await span.start();
  const result = await span.finish("failed_prefix");
  assert.equal(result.before.cpu_seconds, 1);
  assert.equal(result.after.cpu_seconds, 2);
  assert.equal(result.outcome, "failed_prefix");
  assert.equal(await span.finish("completed"), result);
  assert.equal(detached, 1);
});

test("missing final browser observation never fabricates zero cost", async () => {
  let count = 0;
  const session = { send: async () => { if (count++) throw new Error("closed"); return { processInfo: [{ id: 1, type: "browser", cpuTime: 3 }] }; }, detach: async () => {} };
  const span = new BrowserCostSpan({ newBrowserCDPSession: async () => session }, { sample });
  await span.start();
  const result = await span.finish("failed_prefix");
  assert.equal(result.after, null);
  assert.equal(result.before.cpu_seconds, 3);
  assert.equal(result.failure, "browser_process_observation_unavailable");
});

test("browser process counters retain stable inventory identity without native IDs", () => {
  const info = [{ id: 2, type: "renderer", cpuTime: .2 }, { id: 1, type: "browser", cpuTime: .3 }];
  const sample = processCpuSample(info, 100);
  assert.equal(sample.cpu_seconds, .5);
  assert.equal(sample.process_count, 2);
  assert.equal(sample.inventory_hash, processCpuSample(info.toReversed(), 200).inventory_hash);
  assert.notEqual(sample.inventory_hash, processCpuSample([{ ...info[0], id: 3 }, info[1]], 100).inventory_hash);
  assert.equal("id" in sample, false);
  for (const invalid of [[], [info[0], info[0]], [{ id: 1, type: "browser", cpuTime: NaN }],
    [{ id: 0, type: "browser", cpuTime: 0 }], [{ id: 1, type: "browser", cpuTime: -1 }], [{ id: 1, type: "browser", cpuTime: Number.MAX_VALUE }]])
    assert.throws(() => processCpuSample(invalid, 100));
});
