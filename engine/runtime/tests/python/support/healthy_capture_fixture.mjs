// Child of the offline custody test. All rows and context are artificial.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync, readSync, writeSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {HealthyRecordingGeneration} from '../../../scripts/research/n5/healthyRecordingGeneration.mjs';
import {bindPrivateHealthyWriter, retainHealthyBrowserCapture} from '../../../scripts/research/n5/healthyBrowserCapture.mjs';
import {syntheticObservation} from '../../../scripts/research/n11/export/syntheticObservationFixture.mjs';
import {createEngineResearchTelemetrySamples, parseEngineResearchTelemetryResponse}
  from '../../../../../apps/web/src/features/player/telemetry/engineResearchTelemetry.ts';
import {createResearchRunExportArtifacts}
  from '../../../../../apps/web/src/features/player/research/researchRunExportArtifacts.ts';
import {createResearchRunBundleTar} from '../../../../../apps/web/src/features/player/research/researchRunBundle.ts';
import {createResearchRunSummary} from '../../../../../apps/web/src/features/player/research/researchRunSummary.ts';

const trial = JSON.parse(readFileSync(0, 'utf8'));
const {runId, phase, challenge} = trial;
function syntheticSnapshot(binding) {
  const owner = new HealthyRecordingGeneration();
  const token = owner.begin({...trial, challenge: binding});
  const append = source => row => assert.ok(owner.append(token, source, row));
  const browserCallback = append('browser'), engineCallback = append('engine');
  const raw = syntheticObservation().raw_observation;
  raw.browser_samples.forEach(browserCallback);
  const sessionId = raw.browser_samples[0].sessionId, gameId = raw.browser_samples[0].gameId;
  // Use the three interior synthetic polls with an independent engine elapsed origin.
  raw.engine_snapshots.slice(1, 4).forEach((poll, i) => {
    const response = parseEngineResearchTelemetryResponse(poll, sessionId);
    createEngineResearchTelemetrySamples({response, elapsedMs: 250 + 2000*i, gameId, runId})
      .forEach(engineCallback);
  });
  const frozen = owner.seal(token);
  assert.equal(owner.seal(token), null);
  return frozen;
}
let writerBytes;
function exportSnapshot(frozen) {
  const samples = frozen.browser, engineSamples = frozen.engine;
  const {sessionId, gameId} = samples[0];
  const recordedAt = new Date(samples.at(-1).capturedAt);
  const events = [];
  const summary = createResearchRunSummary({samples, engineSamples, events, runId, sessionId,
    generatedAt: recordedAt, requiresComputeTelemetry: true});
  const streamProfile = ['operator','host'].includes(process.argv[3])
    ? {id:'performance', fps:30, bitrateKbps:700}
    : {id:'balanced', fps:30, bitrateKbps:1500};
  const metadata = {schemaVersion: 1, runId, sessionId, game: {id: gameId}, scenario: 'localhost',
    playerMode: 'host', status: 'playing', streamProfile};
  const files = createResearchRunExportArtifacts({samples, engineSamples, events, runId, phase,
    comparisonCaseId: runId, recordedAt, graphPng: null, metadataJson: JSON.stringify(metadata),
    summaryJson: JSON.stringify(summary)});
  const file = files.find(f => f.name === 'bundle-manifest.json');
  const manifest = JSON.parse(file.data);
  manifest.sourceLocalPhase = {schemaVersion:'source-local-stable-phase-v1',
    basis:'operator_declared_not_authenticated', phase, comparisonCaseId:runId,
    elapsedStartMs:samples[0].elapsedMs, elapsedEndMs:samples.at(-1).elapsedMs,
    evidenceSha256:'sha256:'+createHash('sha256').update(JSON.stringify(frozen)).digest('hex')};
  file.data = JSON.stringify(manifest);
  const archive = createResearchRunBundleTar(files, recordedAt);
  writerBytes = Buffer.from(archive);
  return {binding: frozen.trial.challenge, archive,
    context: process.argv[3] ? {
      contextId:'synthetic-player', workloadId:gameId, clientClass:'synthetic-browser',
      compatibilityGroup:'synthetic-player', connectionMode:'localhost-webrtc',
      edgeNodeClass:'synthetic-engine', encoderFamily:'vp8', encoderProfile:streamProfile.id,
      networkScenario:'synthetic', nodeId:'synthetic-node', operatingSystem:'synthetic-linux',
      runtimeClass:'synthetic-runtime', captureImplementation:'synthetic-player',
      transportImplementation:'synthetic', nominalStreamProfile:metadata.streamProfile,
      versions:{pixelatedBundleSchema:'2', pixelatedTemporalContract:'source_local_stable_phase_v1'},
    } : {scope:'synthetic_writer_fixture', versions:{pixelatedTemporalContract:'source_local_stable_phase_v1'}},
    elapsedMs: samples.map(row => row.elapsedMs)};
}
let reply;
if (process.argv[3] === 'host') {
  const descriptor = Number(process.argv[4]);
  function runnerCurrent(binding) {
    writeSync(descriptor, JSON.stringify(binding) + '\n');
    const answer = Buffer.alloc(1);
    return readSync(descriptor, answer, 0, 1, null) === 1 && answer[0] === 49;
  }
  const install = async (page, url) => {
    const sessionId = 'native_acceptance', gameId = 'frozen-bubble-fixture';
    const streamProfile = {id:'performance', fps:30, bitrateKbps:700};
    const metadata = {schemaVersion:1, runId, sessionId, game:{id:gameId}, scenario:'localhost',
      playerMode:'host', status:'playing', streamProfile};
    const context = {contextId:'synthetic-player', workloadId:gameId, clientClass:'synthetic-browser',
      compatibilityGroup:'synthetic-player', connectionMode:'localhost-webrtc', edgeNodeClass:'synthetic-engine',
      encoderFamily:'vp8', encoderProfile:streamProfile.id, networkScenario:'synthetic', nodeId:'synthetic-node',
      operatingSystem:'synthetic-linux', runtimeClass:'synthetic-runtime', captureImplementation:'synthetic-player',
      transportImplementation:'synthetic', nominalStreamProfile:streamProfile, versions:{pixelatedBundleSchema:'2'}};
    await bindPrivateHealthyWriter(page, url, {directory:process.argv[2], trial, isCurrent:runnerCurrent,
      acquisitionInputs:{provenance:'synthetic_preflight', sessionId, metadata, context}});
  };
  const {playerSnapshot} = await import('./healthy_player_preflight.mjs');
  reply = await playerSnapshot(trial, 'host', install);
} else {
  reply = await retainHealthyBrowserCapture({
    directory: process.argv[2], phase, challenge,
    isCurrent: binding => Object.keys(challenge).every(k => binding[k] === challenge[k]),
    async recordFresh(binding) {
      const frozen = process.argv[3]
        ? await (await import('./healthy_player_preflight.mjs')).playerSnapshot(trial, process.argv[3])
        : syntheticSnapshot(binding);
      if (!frozen) throw Error('player generation did not complete');
      return exportSnapshot(frozen);
    },
  });
}
if (writerBytes) assert.deepEqual(readFileSync(join(process.argv[2], challenge.bindingId, 'bundle.tar')), writerBytes);
process.stdout.write(JSON.stringify(reply));
