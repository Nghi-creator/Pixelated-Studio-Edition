import type { WebRTCTelemetry } from "../../../lib/webrtc/telemetry/webrtcTelemetry";

export type StreamTelemetryCsvSample = {
  availableIncomingBitrateKbps: number | null;
  bitrateKbps: number | null;
  capturedAt: string;
  connectionState: string;
  elapsedMs: number;
  decodeTimeMeanMs: number | null;
  fps: number | null;
  framesDecoded: number | null;
  framesDropped: number | null;
  freezeCount: number | null;
  freezeDurationTotalMs: number | null;
  gameId: string | null;
  iceConnectionState: string;
  jitterMs: number | null;
  jitterBufferDelayMeanMs: number | null;
  keyFramesDecoded: number | null;
  lastEngineError: string | null;
  packetsLostDelta: number;
  packetsLostTotal: number;
  packetsReceivedTotal?: number | null;
  packetLossStreamId?: string | null;
  playerMode: "guest" | "host";
  roundTripTimeMs: number | null;
  sessionId: string;
  status: string;
};

export type StreamTelemetryGraphSample = {
  bitrateKbps: number | null;
  elapsedMs: number;
  fps: number | null;
  jitterMs: number | null;
  packetsLostDelta: number;
  packetsLostTotal: number;
};

export const STREAM_TELEMETRY_GRAPH_WINDOW_MS = 60_000;

export const STREAM_TELEMETRY_CSV_HEADERS = [
  "captured_at",
  "elapsed_ms",
  "session_id",
  "game_id",
  "player_mode",
  "status",
  "fps",
  "bitrate_kbps",
  "packets_lost_total",
  "packets_lost_delta",
  "jitter_ms",
  "ice_connection_state",
  "connection_state",
  "last_engine_error",
  "round_trip_time_ms",
  "frames_decoded",
  "frames_dropped",
  "decode_time_mean_ms",
  "jitter_buffer_delay_mean_ms",
  "freeze_count",
  "freeze_duration_total_ms",
  "key_frames_decoded",
  "available_incoming_bitrate_kbps",
  "packets_received_total",
  "packet_loss_stream_id",
] as const;

function csvCell(value: number | string | null) {
  if (value === null) return "";
  const text =
    typeof value === "string" && /^[=+\-@]/.test(value) ? `'${value}` : String(value);
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

export function createTelemetryCsvSample({
  gameId,
  playerMode,
  recordingStartedAt,
  capturedAtMs = Date.now(),
  sessionId,
  status,
  telemetry,
}: {
  gameId: string | undefined;
  playerMode: "guest" | "host";
  recordingStartedAt: number;
  capturedAtMs?: number;
  sessionId: string;
  status: string;
  telemetry: WebRTCTelemetry;
}): StreamTelemetryCsvSample {
  return {
    availableIncomingBitrateKbps: telemetry.availableIncomingBitrateKbps,
    bitrateKbps: telemetry.bitrateKbps,
    capturedAt: new Date(capturedAtMs).toISOString(),
    connectionState: telemetry.connectionState,
    decodeTimeMeanMs: telemetry.decodeTimeMeanMs,
    elapsedMs: Math.max(0, capturedAtMs - recordingStartedAt),
    fps: telemetry.fps,
    framesDecoded: telemetry.framesDecoded,
    framesDropped: telemetry.framesDropped,
    freezeCount: telemetry.freezeCount,
    freezeDurationTotalMs: telemetry.freezeDurationTotalMs,
    gameId: gameId || null,
    iceConnectionState: telemetry.iceConnectionState,
    jitterMs: telemetry.jitterMs,
    jitterBufferDelayMeanMs: telemetry.jitterBufferDelayMeanMs,
    keyFramesDecoded: telemetry.keyFramesDecoded,
    lastEngineError: telemetry.lastEngineError,
    packetsLostDelta: 0,
    packetsLostTotal: telemetry.packetsLost,
    packetsReceivedTotal: telemetry.packetsReceived ?? null,
    packetLossStreamId: telemetry.packetLossStreamId ?? null,
    playerMode,
    roundTripTimeMs: telemetry.roundTripTimeMs,
    sessionId,
    status,
  };
}

export function streamTelemetrySamplesToCsv(
  samples: StreamTelemetryCsvSample[],
) {
  const rows = addPacketLossDeltas(samples).map((sample) =>
    [
      sample.capturedAt,
      sample.elapsedMs,
      sample.sessionId,
      sample.gameId,
      sample.playerMode,
      sample.status,
      sample.fps,
      sample.bitrateKbps,
      sample.packetsLostTotal,
      sample.packetsLostDelta,
      sample.jitterMs,
      sample.iceConnectionState,
      sample.connectionState,
      sample.lastEngineError,
      sample.roundTripTimeMs,
      sample.framesDecoded,
      sample.framesDropped,
      sample.decodeTimeMeanMs,
      sample.jitterBufferDelayMeanMs,
      sample.freezeCount,
      sample.freezeDurationTotalMs,
      sample.keyFramesDecoded,
      sample.availableIncomingBitrateKbps,
      sample.packetsReceivedTotal ?? null,
      sample.packetLossStreamId ?? null,
    ]
      .map(csvCell)
      .join(","),
  );

  return [STREAM_TELEMETRY_CSV_HEADERS.join(","), ...rows].join("\n");
}

/** Require continuous, physically possible cumulative loss reconciliation. */
export function packetLossContinuityError(samples: StreamTelemetryCsvSample[]): string | null {
  let previous: StreamTelemetryCsvSample | undefined;
  for (const sample of samples) {
    const received = sample.packetsReceivedTotal;
    const lost = sample.packetsLostTotal;
    if (received == null || !Number.isSafeInteger(received) || received < 0 ||
        !Number.isSafeInteger(lost) || lost < 0 || !sample.packetLossStreamId) {
      return "Packet-loss validation evidence is missing or invalid.";
    }
    if (previous) {
      if (sample.packetLossStreamId !== previous.packetLossStreamId ||
          received < previous.packetsReceivedTotal!) return "Packet-loss stream or receive counter reset.";
      if (previous.packetsLostTotal - lost > received - previous.packetsReceivedTotal!) {
        return "Packet-loss recovery exceeds received packets.";
      }
    }
    previous = sample;
  }
  return null;
}

export function addPacketLossDeltas(samples: StreamTelemetryCsvSample[]) {
  let previousTotal: number | null = null;

  return samples.map((sample) => {
    const packetsLostDelta =
      previousTotal === null
        ? 0
        : Math.max(0, sample.packetsLostTotal - previousTotal);
    previousTotal = sample.packetsLostTotal;

    return {
      ...sample,
      packetsLostDelta,
    };
  });
}

export function latestStreamTelemetryGraphSamples(
  samples: StreamTelemetryGraphSample[],
  windowMs = STREAM_TELEMETRY_GRAPH_WINDOW_MS,
) {
  const latestElapsedMs = samples.at(-1)?.elapsedMs;
  if (latestElapsedMs === undefined) return [];

  const windowStartMs = Math.max(0, latestElapsedMs - windowMs);
  return samples.filter((sample) => sample.elapsedMs >= windowStartMs);
}

export function createStreamTelemetryGraphFilename({
  gameId,
  recordedAt = new Date(),
  sessionId,
}: {
  gameId: string | undefined;
  recordedAt?: Date;
  sessionId: string;
}) {
  return createStreamTelemetryCsvFilename({ gameId, recordedAt, sessionId })
    .replace(/\.csv$/, ".png")
    .replace("pixelated-stream-telemetry", "pixelated-stream-telemetry-graph");
}

export function createStreamTelemetryCsvFilename({
  gameId,
  recordedAt = new Date(),
  sessionId,
}: {
  gameId: string | undefined;
  recordedAt?: Date;
  sessionId: string;
}) {
  return createPlayerArtifactFilename({
    extension: "csv",
    identity: [gameId || "game", sessionId || "session"],
    prefix: "pixelated-stream-telemetry",
    recordedAt,
  });
}
import { createPlayerArtifactFilename } from "../artifactFilename.ts";
