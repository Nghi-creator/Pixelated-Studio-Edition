import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultResearchRunConfig } from "../../../src/features/research-mode/run/researchRunConfig.ts";
import {
  createResearchRunMetadata,
  createResearchRunMetadataFilename,
  researchRunMetadataToJson,
  sanitizeResearchRunMetadata,
  sanitizedResearchRunMetadataToJson,
  type ResearchRunMetadataForm,
} from "../../../src/features/player/research/researchRunMetadata.ts";

const form: ResearchRunMetadataForm = {
  coldStart: true,
  networkType: "Wi-Fi",
  notes: "LAN client beside host",
  scenario: "lan",
};

test("research run metadata captures stable experiment fields", () => {
  const metadata = createResearchRunMetadata({
    capturedAt: new Date("2026-07-04T02:03:04.000Z"),
    form,
    gameId: "beat-beast",
    gameTitle: "Beat Beast",
    playerMode: "host",
    runId: "edge-run-1",
    sessionId: "session-1",
    shareUrl: "https://example.test/session",
    status: "playing",
    streamProfile: {
      bitrateKbps: 1000,
      fps: 60,
      id: "balanced",
    },
    userAgent: "unit-test-browser",
  });

  assert.deepEqual(metadata, {
    capturedAt: "2026-07-04T02:03:04.000Z",
    client: {
      userAgent: "unit-test-browser",
    },
    game: {
      id: "beat-beast",
      title: "Beat Beast",
    },
    networkType: "Wi-Fi",
    notes: "LAN client beside host",
    playerMode: "host",
    runId: "edge-run-1",
    scenario: "lan",
    schemaVersion: 1,
    sessionId: "session-1",
    shareUrl: "https://example.test/session",
    status: "playing",
    streamProfile: {
      bitrateKbps: 1000,
      fps: 60,
      id: "balanced",
    },
    trial: {
      coldStart: true,
    },
  });
});

test("research run metadata trims optional notes and network fields", () => {
  const metadata = createResearchRunMetadata({
    capturedAt: new Date("2026-07-04T02:03:04.000Z"),
    form: {
      coldStart: false,
      networkType: "   ",
      notes: "   ",
      scenario: "localhost",
    },
    gameId: undefined,
    gameTitle: "",
    playerMode: "guest",
    runId: "edge-run-2",
    sessionId: "session-2",
    shareUrl: "",
    status: "connecting",
    streamProfile: {},
    userAgent: "unit-test-browser",
  });

  assert.equal(metadata.game.id, null);
  assert.equal(metadata.game.title, null);
  assert.equal(metadata.networkType, null);
  assert.equal(metadata.notes, null);
  assert.equal(metadata.shareUrl, null);
  assert.deepEqual(metadata.streamProfile, {
    bitrateKbps: null,
    fps: null,
    id: null,
  });
});

test("research run metadata JSON is pretty printed with trailing newline", () => {
  const json = researchRunMetadataToJson(
    createResearchRunMetadata({
      capturedAt: new Date("2026-07-04T02:03:04.000Z"),
      form,
      gameId: "beat-beast",
      gameTitle: "Beat Beast",
      playerMode: "host",
      runId: "edge-run-1",
      sessionId: "session-1",
      shareUrl: "",
      status: "playing",
      streamProfile: { id: "balanced" },
      userAgent: "unit-test-browser",
    }),
  );

  assert.match(json, /\n {2}"schemaVersion": 1,\n/);
  assert.equal(json.endsWith("\n"), true);
});

test("bundle metadata omits free text and active sharing data", () => {
  const sanitized = sanitizeResearchRunMetadata(
    createResearchRunMetadata({
      capturedAt: new Date("2026-07-04T02:03:04.000Z"),
      form,
      gameId: "beat-beast",
      gameTitle: "Beat Beast",
      playerMode: "host",
      runId: "edge-run-1",
      sessionId: "session-1",
      shareUrl: "https://private-host.test/join?token=secret",
      status: "playing",
      streamProfile: { id: "balanced" },
      userAgent: "unit-test-browser",
    }),
  );
  const json = sanitizedResearchRunMetadataToJson(sanitized);

  assert.equal("shareUrl" in sanitized, false);
  assert.equal("notes" in sanitized, false);
  assert.doesNotMatch(json, /private-host|secret|LAN client/);
});

test("research run metadata filenames are filesystem-safe", () => {
  assert.equal(
    createResearchRunMetadataFilename({
      gameId: "Beat Beast / edge study",
      recordedAt: new Date("2026-07-04T02:03:04.000Z"),
      runId: "edge:run:1",
    }),
    "pixelated-research-run-Beat-Beast-edge-study-edge-run-1-2026-07-04T02-03-04-000Z.json",
  );
});

test("formal metadata preserves experiment configuration while excluding private notes", () => {
  const researchConfig = { ...createDefaultResearchRunConfig("game-1"),
    nodeLabel: "anonymous-node-a", runtimeLabel: "docker-libretro-v2",
    interventionLabel: "bounded_cpu_pressure", coldStart: false, audioMuted: true, audioVolume: 0.25,
    notes: "/Users/private/research secret", recordingDurationMs: 120000 };
  const metadata = sanitizeResearchRunMetadata(createResearchRunMetadata({
    researchConfig, form, gameId: "game-1", gameTitle: "Test", playerMode: "host",
    runId: researchConfig.runId, sessionId: "session-1", shareUrl: "", status: "playing",
    streamProfile: { id: "balanced" }, userAgent: "test",
  }));
  const roundTrip = JSON.parse(sanitizedResearchRunMetadataToJson(metadata));
  assert.deepEqual(roundTrip.runConfiguration, {
    schemaVersion: 1, nodeLabel: "anonymous-node-a", runtimeLabel: "docker-libretro-v2",
    interventionLabel: "bounded_cpu_pressure", audioMuted: true, audioVolume: 0.25,
    warmupDurationMs: 10000, recordingDurationMs: 120000, streamProfileId: "balanced",
    coldStart: false, phase: "healthy",
  });
  assert.doesNotMatch(JSON.stringify(roundTrip), /private|secret|notes|shareUrl/);
});


test("new independent run metadata omits legacy comparison inputs and intervention/cold-start configuration labels", () => {
  const researchConfig = createDefaultResearchRunConfig("game-1");
  const metadata = sanitizeResearchRunMetadata(createResearchRunMetadata({
    researchConfig, form, gameId: "game-1", gameTitle: "Test", playerMode: "host",
    runId: researchConfig.runId, sessionId: "session-1", shareUrl: "", status: "playing",
    streamProfile: { id: "balanced" }, userAgent: "test",
  }));
  const roundTrip = JSON.parse(sanitizedResearchRunMetadataToJson(metadata));
  for (const field of ["comparisonCaseId", "interventionLabel", "coldStart"]) {
    assert.equal(Object.hasOwn(roundTrip.runConfiguration, field), false);
  }
});
