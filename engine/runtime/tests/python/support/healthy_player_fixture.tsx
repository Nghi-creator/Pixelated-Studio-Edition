// Browser-only preflight entry, bundled with artificial playback and engine I/O.
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { PlayerExperience } from "../../../../../apps/web/src/features/player/components/shell/PlayerExperience";
import { createDefaultResearchRunConfig } from "../../../../../apps/web/src/features/research-mode/run/researchRunConfig";
import { HealthyRecordingGeneration, bindHealthyPlayerRecorder } from "../../../scripts/research/scenario_fixtures/healthyRecordingGeneration.mjs";
import { syntheticObservation } from "../../../scripts/research/observations/export/syntheticObservationFixture.mjs";

import {bindPrivateHealthySocket} from "../../../../../apps/web/src/lib/webrtc/transport/privateHealthySocket";
import {preparePrivateHealthyPlayer} from "../../../scripts/research/scenario_fixtures/privateHealthyPlayer.mjs";

import {mountPrivateHealthyOperator} from "../../../scripts/research/scenario_fixtures/privateHealthyOperator";

const {trial, mode} = window.fixture;
const raw = syntheticObservation().raw_observation;
const {sessionId} = raw.browser_samples[0];
const gameId = mode === "host" ? "frozen-bubble" : raw.browser_samples[0].gameId;
let current = true;
let disconnected = false;
const owner = new HealthyRecordingGeneration();
const arm = () => bindHealthyPlayerRecorder(owner, trial, {sessionId, gameId, isCurrent: () => current});
const lease = arm();
const config = {...createDefaultResearchRunConfig(gameId), phase: mode === "wrong-phase" ? "degraded" : "healthy", runId: trial.runId,
  warmupDurationMs: 0, recordingDurationMs: 60000};
const launcher = mode === "operator" ? preparePrivateHealthyPlayer({...trial, gameId}) : undefined;
let accepted;
let host;
const events = new Map();
const socket = {id:'paired-fixture', connected:true, on:(key, fn) => events.set(key,fn),
  off:key => events.delete(key), emit:(key, value) => window.toRelay(key, value)};
window.deliver = challenge => events.get('n5-browser-challenge')(challenge);

window.accept = () => {
  accepted = launcher.accept(trial, sessionId, () => current);
  window.tick(0);
};
const container = document.getElementById("root");
const root = mode === "host" ? null : createRoot(container);
window.tick = (i) => {
  const row = raw.browser_samples[i];
  window.telemetry = {...row, connectionState: disconnected ? "disconnected" : "connected", lastUpdatedAt: mode === "cached" ? 0 : Date.now(), packetsLost: row.packetsLostTotal};
  if (host) return host.render();
  const props = accepted?.props ?? launcher?.waiting ?? {experience:"research", gameId, researchConfig:config,
    healthyRecorder:mode === "disabled" ? undefined : lease.callbacks};
  root.render(<MemoryRouter><PlayerExperience {...props}/></MemoryRouter>);
};
window.attachFixtureSocket = handler => bindPrivateHealthySocket({
  socket, pc:{remoteDescription:{type:'answer'}}, activeConnectGeneration:1,
  offeredSdp:'synthetic accepted offer', disposed:false,
}, trial.challenge.peerId, sessionId, handler);
window.fixtureSession = mode === "mismatch" ? "other-session" : sessionId;
let pollIndex = 0;
let lastPoll;
window.nextPoll = () => {
  const poll = structuredClone(raw.engine_snapshots[1]);
  // Emit only interior polls, just as the fixed-cadence engine may repeat or
  // return a timestamp from before the recorder started.
  pollIndex++;
  if (pollIndex > 6) return Response.json(lastPoll);
  poll.capturedAt = new Date(Date.now() - (pollIndex <= 2 ? 10000 : 0)).toISOString();
  poll.sampleSequence = pollIndex;
  if (mode === "host") poll.fixtureProbe = {sequence:pollIndex};
  if (launcher || mode === "host") poll.encoder.targetBitrateKbps = 700;
  lastPoll = poll;
  poll.encoder.updatedAt = poll.capturedAt;
  if (mode === "incomplete") throw Error("synthetic poll unavailable");
  return Response.json(poll);
};
window.revoke = () => {
  if (mode === "stale") arm(); // Old callbacks remain queued on the mounted recorder.
  if (mode === "disconnect") disconnected = true;
  if (mode === "expired") current = false;
};
window.seal = async () => {
  if (!launcher) return lease.seal();
  return await accepted.finished ? accepted.seal() : null;
};
if (mode === 'host') {
  host = mountPrivateHealthyOperator(container, {...trial, gameId}, {
    isIssued:window.issuedForPlayer, retain:window.privateRetain,
  });
}
window.tick(0);
