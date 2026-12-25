import assert from "node:assert/strict";

// Native v2 success rows are single-line CSV. Handle quoted cells (including
// commas in stream IDs) without treating arbitrary error text as observations.
export function nativeCsvRows(text, limit) {
  assert(text.length <= 2_000_000, "Oversized fixed-run telemetry");
  const lines = text.trimEnd().split(/\r?\n/);
  assert(lines.length > 1 && lines.length <= limit + 1, "Invalid telemetry length");
  const names = lines.shift().split(",");
  assert(names.length <= 128 && new Set(names).size === names.length &&
    names.every(name => /^[a-z][a-z0-9_]*$/.test(name)), "Invalid telemetry columns");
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

function coverage(samples, identity, fields) {
  const counts = Array(6).fill(0);
  let previous;
  for (const row of samples) {
    assert(row.session_id === identity.sessionId && row.game_id === identity.game, "Foreign telemetry");
    const time = Date.parse(row.captured_at) - identity.recordingStart;
    assert(time >= 0 && time < 60000 && (previous === undefined ? time <= 1500 :
      time > previous && time - previous <= 1500), "Invalid sample time or gap");
    counts[Math.floor(time / 10000)]++;
    previous = time;
    for (const field of fields) number(row[field]);
  }
  assert(samples.length >= 60 && 60000 - previous <= 1500 &&
    counts.every(n => n >= 9 && n <= 11), "Incomplete fixed windows");
}

export function verifyNativeTelemetry(browserCsv, engineCsv, identity) {
  const browser = nativeCsvRows(browserCsv, 66);
  assert.equal(browser.length, identity.sampleCount, "Browser count mismatch");
  coverage(browser, identity, ["round_trip_time_ms", "jitter_ms", "packets_lost_total",
    "decode_time_mean_ms", "jitter_buffer_delay_mean_ms", "frames_dropped", "bitrate_kbps"]);
  let previous;
  for (const row of browser) {
    assert(row.player_mode === "host" && row.status === "playing" && row.connection_state === "connected" &&
      ["connected","completed"].includes(row.ice_connection_state) && row.last_engine_error === "", "Inactive browser");
    const stream = row.packet_loss_stream_id;
    const received = number(row.packets_received_total);
    const lost = number(row.packets_lost_total);
    assert(stream && stream.trim() === stream && Number.isSafeInteger(received) && Number.isSafeInteger(lost),
      "Invalid packet evidence");
    if (previous) assert(stream === previous.stream && received >= previous.received &&
      previous.lost - lost <= received - previous.received, "Packet continuity failed");
    previous = { stream, received, lost };
  }
  const engine = nativeCsvRows(engineCsv, 132);
  for (const row of engine) {
    assert(row.schema_version === "1" && row.run_id === identity.runId &&
      ["engine_runtime","encoder_pipeline"].includes(row.source) &&
      row.available === "true" && row.error === "", "Invalid engine source");
  }
  coverage(engine.filter(row => row.source === "engine_runtime"), identity,
    ["emulator_cpu_percent","camera_cpu_percent","node_cpu_percent"]);
  coverage(engine.filter(row => row.source === "encoder_pipeline"), identity,
    ["queue_level_buffers","frames_dropped_total"]);
}
