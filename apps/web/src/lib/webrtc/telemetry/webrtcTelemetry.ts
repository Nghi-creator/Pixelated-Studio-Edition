export type WebRTCTelemetry = {
  availableIncomingBitrateKbps: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  decodeTimeMeanMs: number | null;
  framesDecoded: number | null;
  framesDropped: number | null;
  freezeCount: number | null;
  freezeDurationTotalMs: number | null;
  jitterBufferDelayMeanMs: number | null;
  keyFramesDecoded: number | null;
  packetsLost: number;
  packetsReceived?: number | null;
  packetLossStreamId?: string | null;
  jitterMs: number | null;
  roundTripTimeMs: number | null;
  iceConnectionState: RTCIceConnectionState;
  connectionState: RTCPeerConnectionState;
  lastEngineError: string | null;
  lastUpdatedAt: number | null;
  lastStatsSampleAt?: number | null;
};

export const INITIAL_WEBRTC_TELEMETRY: WebRTCTelemetry = {
  availableIncomingBitrateKbps: null,
  fps: null,
  bitrateKbps: null,
  decodeTimeMeanMs: null,
  framesDecoded: null,
  framesDropped: null,
  freezeCount: null,
  freezeDurationTotalMs: null,
  jitterBufferDelayMeanMs: null,
  keyFramesDecoded: null,
  packetsLost: 0,
  packetsReceived: null,
  packetLossStreamId: null,
  jitterMs: null,
  roundTripTimeMs: null,
  iceConnectionState: "new",
  connectionState: "new",
  lastEngineError: null,
  lastUpdatedAt: null,
  lastStatsSampleAt: null,
};

import {
  createWebRTCStatsParserState,
  parseWebRTCStats,
  type WebRTCStatsRecord,
} from "./webrtcStatsParser.ts";

export const FORMAL_RESEARCH_POLL_INTERVAL_MS = 950;

export const startWebRTCTelemetry = (
  peerConnection: RTCPeerConnection,
  onTelemetry: (telemetry: Partial<WebRTCTelemetry>) => void,
  formalResearch = false,
) => {
  let parserState = createWebRTCStatsParserState();
  const connectionIdentity = crypto.randomUUID();
  let pollInFlight = false;
  let stopped = false;

  const publishConnectionState = () => {
    if (stopped) return;
    onTelemetry({
      iceConnectionState: peerConnection.iceConnectionState,
      connectionState: peerConnection.connectionState,
      lastUpdatedAt: Date.now(),
    });
  };

  const pollStats = async () => {
    if (pollInFlight || stopped) return;
    pollInFlight = true;
    let stats: RTCStatsReport;
    try {
      stats = await peerConnection.getStats();
    } finally {
      pollInFlight = false;
    }
    if (stopped) return;
    const reports: WebRTCStatsRecord[] = [];
    stats.forEach((report) => {
      reports.push(report as WebRTCStatsRecord);
    });
    const parsed = parseWebRTCStats(reports, parserState);
    parserState = parsed.state;

    const sampledAt = Date.now();
    const { packetLossEpoch, ...metrics } = parsed.metrics;
    onTelemetry({
      ...metrics,
      packetLossStreamId: packetLossEpoch === null ? null : `${connectionIdentity}:${packetLossEpoch}`,
      iceConnectionState: peerConnection.iceConnectionState,
      connectionState: peerConnection.connectionState,
      lastUpdatedAt: sampledAt,
      lastStatsSampleAt: sampledAt,
    });
  };

  peerConnection.addEventListener(
    "iceconnectionstatechange",
    publishConnectionState,
  );
  peerConnection.addEventListener("connectionstatechange", publishConnectionState);

  publishConnectionState();
  const intervalId = window.setInterval(() => {
    pollStats().catch((err) => {
      if (!stopped) {
        console.error("[WebRTC] Failed to collect stream telemetry:", err);
      }
    });
  }, formalResearch ? FORMAL_RESEARCH_POLL_INTERVAL_MS : 1000);

  return () => {
    stopped = true;
    window.clearInterval(intervalId);
    peerConnection.removeEventListener(
      "iceconnectionstatechange",
      publishConnectionState,
    );
    peerConnection.removeEventListener(
      "connectionstatechange",
      publishConnectionState,
    );
  };
};
