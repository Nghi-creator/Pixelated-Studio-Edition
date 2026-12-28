import protocol from "../../config/protocol.json" with { type: "json" };
import assert from "node:assert/strict";
import { scoringCsvFields } from "./scoringInputs.mjs";

// Required v2 structural columns accepted by the independent analyzer. A
// diagnostic cell may be unavailable, but its column must still be present.
const browserRequiredColumns = [
  "captured_at", "elapsed_ms", "session_id", "game_id", "player_mode", "status",
  "fps", "bitrate_kbps", "packets_lost_total", "packets_lost_delta", "jitter_ms",
  "ice_connection_state", "connection_state", "last_engine_error",
];
const engineRequiredColumns = [
  "captured_at", "elapsed_ms", "schema_version", "run_id", "session_id", "game_id",
  "source", "available", "error", "node_cpu_percent", "node_rss_mb", "emulator_cpu_percent",
  "emulator_rss_mb", "camera_cpu_percent", "camera_rss_mb", "logical_cpu_count",
  "cpu_capacity_cores", "runtime_kind", "node_running", "emulator_running", "camera_running",
  "peer_count", "frames_in_total", "frames_out_total", "frames_dropped_total",
  "queue_level_buffers", "pipeline_delay_proxy_ms", "target_bitrate_kbps", "target_fps",
  "cpu_used", "max_quantizer",
];

// Native v2 success rows are single-line CSV. Handle quoted cells (including
// commas in stream IDs) without treating arbitrary error text as observations.
export function nativeCsvRows(text, limit, requiredColumns = []) {
  assert(text.length <= 2_000_000, "Oversized fixed-run telemetry");
  const lines = text.trimEnd().split(/\r?\n/);
  assert(lines.length > 1 && lines.length <= limit + 1, "Invalid telemetry length");
  const names = lines.shift().split(",");
  assert(names.length <= 128 && new Set(names).size === names.length &&
    names.every(name => /^[a-z][a-z0-9_]*$/.test(name)), "Invalid telemetry columns");
  const missingColumns = requiredColumns.filter(name => !names.includes(name));
  assert(missingColumns.length === 0, "Missing required telemetry columns: " + missingColumns.join(", "));
  return lines.map(line => {
    const cell = /(?:"((?:[^"]|"")*)"|([^",]*)),/y;
    const input = line + ",";
    const row = Object.create(null);
    for (const name of names) {
      const match = cell.exec(input);
      assert(match, "Malformed telemetry row");
      row[name] = match[2] ?? match[1].replaceAll('""','"');
    }
    assert.equal(cell.lastIndex, input.length, "Extra telemetry cells");
    return row;
  });
}

function number(value) {
  assert(typeof value === "string" && /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)
    && Number.isFinite(Number(value)), "Missing or invalid scoring input");
  return Number(value);
}

// Date.parse accepts and normalizes impossible calendar dates such as February
// 30. The independent analyzer rejects them rather than changing the instant.
function verifiedUtc(value) {
  const match = typeof value === "string" &&
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(?:Z|\+00:00)$/.exec(value);
  assert(match && !match[1].startsWith("0000"), "Invalid UTC sample timestamp");
  const wall = Date.parse(value);
  assert(Number.isFinite(wall) && new Date(wall).toISOString().slice(0, 19) ===
    `${match[1]}T${match[2]}`, "Invalid UTC sample timestamp");
  return wall;
}

// Compare source-local elapsed clocks against UTC without requiring their offsets
// to match the recording clock. The analyzer uses the same 1ms tolerance.
export function verifyNativeClock(rows, { allowEqual = false, relativeTolerance = 0 } = {}) {
  let firstWall, firstElapsed, previousWall, previousElapsed;
  for (const row of rows) {
    const wall = verifiedUtc(row.captured_at);
    const elapsed = number(row.elapsed_ms);
    if (firstWall === undefined) {
      firstWall = wall;
      firstElapsed = elapsed;
    } else {
      assert(allowEqual ? wall >= previousWall && elapsed >= previousElapsed :
        wall > previousWall && elapsed > previousElapsed, "Nonmonotonic source clock");
      const wallDelta = wall - firstWall;
      const elapsedDelta = elapsed - firstElapsed;
      assert(Math.abs(wallDelta - elapsedDelta) <= Math.max(1,
        relativeTolerance * Math.max(Math.abs(wallDelta), Math.abs(elapsedDelta))), "Source clocks disagree");
    }
    previousWall = wall;
    previousElapsed = elapsed;
  }
}

function safeCounter(value) {
  assert(typeof value === "string" && /^[0-9]{1,16}$/.test(value) &&
    Number.isSafeInteger(Number(value)), "Invalid integer counter");
  return Number(value);
}

function verifyMonotonicCounter(rows, field) {
  let previous;
  for (const row of rows) {
    const value = safeCounter(row[field]);
    assert(previous === undefined || value >= previous, "Counter reset: " + field);
    previous = value;
  }
}

function coverage(samples, identity, fields, relativeTolerance = 0) {
  verifyNativeClock(samples, { relativeTolerance });
  const counts = Array(protocol.recordingMs / protocol.windowMs).fill(0);
  let previous;
  for (const row of samples) {
    assert(row.session_id === identity.sessionId && row.game_id === identity.game, "Foreign telemetry");
    const time = Date.parse(row.captured_at) - identity.recordingStart;
    assert(time >= 0 && time < protocol.recordingMs && (previous === undefined ? time <= protocol.maximumSampleGapMs :
      time > previous && time - previous <= protocol.maximumSampleGapMs), "Invalid sample time or gap");
    counts[Math.floor(time / protocol.windowMs)]++;
    previous = time;
    for (const field of fields) number(row[field]);
  }
  assert(samples.length >= protocol.minimumRunSamples && protocol.recordingMs - previous <= protocol.maximumSampleGapMs &&
    counts.every(n => n >= protocol.minimumWindowSamples && n <= protocol.maximumWindowSamples), "Incomplete fixed windows");
}

// Mirror the analyzer's validate_engine_window_alignment. This margin
// relates different sources and is separate from the within-source gap.
function verifyEngineSpan(browser, engine) {
  const marginMs = 1000;
  const first = browser[0];
  const last = browser.at(-1);
  const wallStart = Date.parse(first.captured_at) - marginMs;
  const wallEnd = Date.parse(last.captured_at) + marginMs;
  const elapsedStart = Number(first.elapsed_ms) - marginMs;
  const elapsedEnd = Number(last.elapsed_ms) + marginMs;
  for (const row of engine) {
    const wall = Date.parse(row.captured_at);
    const elapsed = Number(row.elapsed_ms);
    assert(wall >= wallStart && wall <= wallEnd, "Engine timestamp outside browser sample span");
    assert(elapsed >= elapsedStart && elapsed <= elapsedEnd, "Engine elapsed time outside browser sample span");
  }
}

// Match engine_effective_settings in the analyzer. Nullable settings may be
// absent from either source. Compare observed CSV values before conversion.
function verifyEngineSettings(rows) {
  for (const field of ["cpu_capacity_cores", "logical_cpu_count", "runtime_kind",
    "cpu_used", "max_quantizer", "target_bitrate_kbps", "target_fps"]) {
    let observed;
    for (const row of rows) {
      const value = row[field]?.trim();
      if (!value) continue;
      if (field !== "runtime_kind") {
        assert(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) &&
          Number.isFinite(Number(value)) && Number(value) >= 0, "Invalid engine setting: " + field);
      }
      assert(observed === undefined || observed === value, "Engine setting changed: " + field);
      observed = value;
    }
  }
}

// Existing 12-input qualification archives remain inspectable; new receipts
// opt into the current 13-input gate before declaring a capture saved.
export function verifyNativeTelemetry(browserCsv, engineCsv, identity, { requireGameRss = false } = {}) {
  const maximumSourceRows = protocol.recordingMs / protocol.windowMs * protocol.maximumWindowSamples;
  const browser = nativeCsvRows(browserCsv, maximumSourceRows, browserRequiredColumns);
  assert.equal(browser.length, identity.sampleCount, "Browser count mismatch");
  if (identity.summaryDurationMs !== undefined) {
    assert(Math.abs(Date.parse(browser.at(-1).captured_at)-Date.parse(browser[0].captured_at)-
      identity.summaryDurationMs) <= 1, "Summary recording duration disagrees with telemetry");
  }
  coverage(browser, identity, scoringCsvFields("browser_webrtc", { requireGameRss }), 1e-6);
  verifyMonotonicCounter(browser, "frames_dropped");
  let previous;
  for (const row of browser) {
    assert(row.player_mode === "host" && row.status === "playing" && row.connection_state === "connected" &&
      ["connected","completed"].includes(row.ice_connection_state) && row.last_engine_error === "", "Inactive browser");
    const stream = row.packet_loss_stream_id;
    const received = safeCounter(row.packets_received_total);
    const lost = safeCounter(row.packets_lost_total);
    assert(stream && stream.trim() === stream && [...stream].length <= 128,
      "Invalid packet evidence");
    if (previous) assert(stream === previous.stream && received >= previous.received &&
      previous.lost - lost <= received - previous.received, "Packet continuity failed");
    previous = { stream, received, lost };
  }
  const engine = nativeCsvRows(engineCsv, maximumSourceRows * 2, engineRequiredColumns);
  for (const row of engine) {
    assert(row.schema_version === "1" && row.run_id === identity.runId &&
      ["engine_runtime","encoder_pipeline"].includes(row.source) &&
      row.available === "true" && row.error === "", "Invalid engine source");
  }
  const runtime = engine.filter(row => row.source === "engine_runtime");
  const encoder = engine.filter(row => row.source === "encoder_pipeline");
  coverage(runtime, identity, scoringCsvFields("engine_runtime", { requireGameRss }));
  coverage(encoder, identity, scoringCsvFields("encoder_pipeline", { requireGameRss }));
  verifyEngineSpan(browser, engine);
  verifyEngineSettings(engine);
  verifyMonotonicCounter(encoder, "frames_dropped_total");
  if (identity.sourceCounts !== undefined) {
    for (const [name, rows] of [["browserWebrtc",browser],["engineRuntime",runtime],["encoderPipeline",encoder]]) {
      assert.equal(identity.sourceCounts[name].sampleCount, rows.length, "Summary source count disagrees with telemetry");
    }
  }
  // Both engine sources are emitted by the same poll, not independent clocks.
  assert.deepEqual(runtime.map(row => [row.captured_at, row.elapsed_ms]),
    encoder.map(row => [row.captured_at, row.elapsed_ms]), "Engine poll identities disagree");
}
