import assert from "node:assert/strict";
import test from "node:test";
import { syntheticTelemetry } from "./telemetryFixture.mjs";
import { nativeCsvRows, verifyNativeTelemetry } from "../../../research/shared/runtime/verifyNativeTelemetry.mjs";

const identity = {sessionId:"fixture-session",game:"game",runId:"fixture-run",recordingStart:16001,sampleCount:60};
test("synthetic real CSV exporters preserve all three sources across fixed windows", () => {
  const {browser,engine}=syntheticTelemetry();
  verifyNativeTelemetry(browser,engine,identity);
});
for (const [label,edit] of Object.entries({
  "browser counter reset": (b)=>{b[15].framesDropped=0;},
  "browser counter reset across window boundary": (b)=>{b[10].framesDropped=0;},
  "encoder counter reset": (_,e)=>{e[31].framesDroppedTotal=0;},
  "encoder counter reset across window boundary": (_,e)=>{e[21].framesDroppedTotal=0;},
  "fractional browser count": (b)=>{b[15].framesDropped=15.25;},
  "unsafe encoder count": (_,e)=>{e[31].framesDroppedTotal=2**53;},
  "browser elapsed-clock mismatch": (b)=>{b[15].elapsedMs=14900;},
  "encoder elapsed-clock mismatch": (_,e)=>{e[31].elapsedMs=14900;},
  "engine poll mismatch": (_,e)=>{e[31].elapsedMs+=50;e[31].capturedAt=new Date(Date.parse(e[31].capturedAt)+50).toISOString();},
  "long stream identity": (b)=>{b.forEach(row=>row.packetLossStreamId="x".repeat(129));},
  "stream boundary": (b)=>{b[10].packetLossStreamId="replacement";},
  "impossible recovery": (b)=>{b[9].packetsLostTotal=500;},
  "missing jitter": (b)=>{b[20].jitterMs=null;},
  "unavailable encoder": (_,e)=>{e[1].available=false;},
  "wrong engine session": (_,e)=>{e[3].sessionId="other";},
  "wrong game": (b)=>{b[0].gameId="other";},
  "exclusive end": (b)=>{b[59].capturedAt=new Date(76001).toISOString();},
  "engine gap": (_,e)=>{e[18].capturedAt=new Date(25800).toISOString();},
  "missing CPU": (_,e)=>{e[0].nodeCpuPercent=null;},
  "missing queue": (_,e)=>{e[1].queueLevelBuffers=null;},
  "short run": b=>b.pop(),
})) {
  test("strict native receiver rejects synthetic "+label,()=>{
    const {browser,engine}=syntheticTelemetry(edit);
    assert.throws(()=>verifyNativeTelemetry(browser,engine,identity));
  });
}

// Both streams pass their own gap and window checks. The analyzer also
// requires engine samples to stay within 1 s of the browser sample span.
for (const edge of ["start", "end"]) {
  for (const clock of ["wall", "elapsed"]) {
    test(`native engine ${clock} alignment at browser ${edge}`, () => {
      function verify(offset) {
        const { browser, engine } = syntheticTelemetry((browserRows, engineRows) => {
          for (const [i, row] of browserRows.entries()) {
            const t = (edge === "start" ? 1200 : 200) + i * 990;
            row.elapsedMs = t;
            row.capturedAt = new Date(identity.recordingStart + t).toISOString();
          }
          for (const [i, row] of engineRows.entries()) {
            const t = (edge === "start" ? 200 : 1200) + Math.floor(i / 2) * 990;
            const delta = edge === "start" ? -offset : offset;
            row.elapsedMs = t + (clock === "elapsed" ? delta : 0);
            row.capturedAt = new Date(identity.recordingStart + t + (clock === "wall" ? delta : 0)).toISOString();
          }
        });
        verifyNativeTelemetry(browser, engine, { ...identity, summaryDurationMs: 58410 });
      }
      verify(0);
      assert.throws(() => verify(1), /outside browser sample span/);
    });
  }
}

for (const [field, initial, changed] of [
  ["cpuCapacityCores", 4, 2], ["logicalCpuCount", 8, 4],
  ["runtimeKind", "libretro", "native_linux"], ["cpuUsed", 0, 1],
  ["targetFps", 60, 30], ["targetBitrateKbps", 1400, 1000], ["maxQuantizer", 32, 30],
]) {
  test(`controlled engine setting ${field} must be stable when present`, () => {
    function verify(last) {
      const { browser, engine } = syntheticTelemetry((_, rows) => {
        for (const row of rows) row[field] = null;
        rows[0][field] = initial;
        rows.at(-1)[field] = last;
      });
      verifyNativeTelemetry(browser, engine, identity);
    }
    verify(initial);
    verify(null);
    assert.throws(() => verify(changed), /Engine setting changed/);
  });
}

test("controlled numeric settings must be finite and nonnegative", () => {
  for (const value of [-1, "invalid", "Infinity"]) {
    const { browser, engine } = syntheticTelemetry((_, rows) => {
      for (const row of rows) row.targetFps = value;
    });
    assert.throws(() => verifyNativeTelemetry(browser, engine, identity), /Invalid engine setting/);
  }
});

test("new native acquisitions require valid game RSS while historical inspection retains the 12-input path", () => {
  for (const value of [null, -1, NaN, Infinity]) {
    const { browser, engine } = syntheticTelemetry((_, rows) => {
      rows[0].emulatorRssMb = value;
    });
    verifyNativeTelemetry(browser, engine, identity, { requireGameRss: false });
    assert.throws(() => verifyNativeTelemetry(browser, engine, identity, { requireGameRss: true }),
      /Missing or invalid scoring input/);
  }
});

test("native source clocks reject invalid calendar dates, not just invalid UTC suffixes", () => {
  const { browser, engine } = syntheticTelemetry((browserRows, engineRows) => {
    for (const row of [...browserRows, ...engineRows]) {
      row.capturedAt = row.capturedAt.replace("1970-01-01", "2026-02-30");
    }
  });
  const shifted = { ...identity, recordingStart: Date.parse("2026-02-30T00:00:16.001Z") };
  assert.throws(() => verifyNativeTelemetry(browser, engine, shifted, { requireGameRss: true }),
    /Invalid UTC sample timestamp/);
});

test("native captures require the complete v2 structural schema even when diagnostics are blank", () => {
  const { browser, engine } = syntheticTelemetry();
  const omitColumn = (csv, column) => {
    const rows = nativeCsvRows(csv, 150);
    const names = Object.keys(rows[0]).filter(name => name !== column);
    return [names.join(","), ...rows.map(row => names.map(name =>
      '"' + row[name].replaceAll('"', '""') + '"').join(","))].join("\n");
  };
  for (const [source, fields] of [["browser", ["fps", "packets_lost_delta"]],
    ["engine", ["node_rss_mb", "node_running", "sample_interval_ms", "frames_in_total"]]]) {
    for (const field of fields) {
      // Extra fields added after the v2 contract remain optional.
      if (field === "sample_interval_ms") {
        verifyNativeTelemetry(browser, omitColumn(engine, field), identity, { requireGameRss: true });
        continue;
      }
      const args = source === "browser" ? [omitColumn(browser, field), engine] : [browser, omitColumn(engine, field)];
      assert.throws(() => verifyNativeTelemetry(...args, identity, { requireGameRss: true }),
        new RegExp("Missing required telemetry columns: " + field));
    }
  }
  // Blank diagnostics are not promoted to scoring inputs.
  verifyNativeTelemetry(browser, engine, identity, { requireGameRss: true });
});
