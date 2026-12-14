import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {PRIVATE_PHASE} from './privateHealthyAcquisition.mjs';
import {bindPrivateCapturePlayerMode} from './privateCapturePlayerMode.mjs';
import {createResearchRunExportArtifacts} from '../../../../../apps/web/src/features/player/research/researchRunExportArtifacts.ts';
import {createResearchRunBundleTar} from '../../../../../apps/web/src/features/player/research/researchRunBundle.ts';
import {createResearchRunSummary} from '../../../../../apps/web/src/features/player/research/researchRunSummary.ts';
import {parseEngineResearchTelemetryResponse, createEngineResearchTelemetrySamples}
  from '../../../../../apps/web/src/features/player/telemetry/engineResearchTelemetry.ts';

export function exportPrivatePreflight(snapshot, inputs) {
  if (inputs.provenance !== 'synthetic_preflight') throw Error('private preflight identity required');
  return serialize(snapshot, inputs);
}

// The independent local admission bridge supplies the scope for this issued
// challenge. Its output remains private and inspection-only, including on disk.
export async function exportIssuedPrivateCapture(snapshot, trial, resolveIssued) {
  const issued = await resolveIssued(trial);
  if (!issued || !same(issued.trial, trial) || issued.scope?.version !== 'n11-private-attempt-v1' ||
      !['synthetic_preflight','private_pending_review'].includes(issued.scope.purpose) ||
      issued.scope.session !== issued.sessionId || issued.scope.plan.trials.length !== 1 ||
      issued.scope.plan.trials[0].run_id !== trial.runId || issued.scope.plan.trials[0].source_id !== trial.sourceId ||
      typeof issued.contextJson !== "string" || !same(JSON.parse(issued.contextJson), issued.context) ||
      issued.scope.context_sha256 !== contextDigest(issued.contextJson) ||
      !same(issued.scope.profile, issued.metadata?.streamProfile)) throw Error('current scoped admission required');
  return serialize(snapshot, {...issued, trial, provenance:issued.scope.purpose});
}

function contextDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function serialize(snapshot, {trial, sessionId, metadata, context, provenance, contextJson = JSON.stringify(context) + "\n"}) {
  const a = snapshot?.acquisition;
  if (a?.version !== PRIVATE_PHASE ||
      !sessionId || sessionId !== a.sessionId || !same(a.trial, trial) || !same(snapshot.trial, trial) ||
      metadata?.runId !== trial.runId || metadata.sessionId !== sessionId ||
      !metadata.game?.id || context?.workloadId !== metadata.game.id ||
      context.versions?.pixelatedBundleSchema !== '2' || context.versions.pixelatedTemporalContract ||
      !same(context.nominalStreamProfile, metadata.streamProfile)) throw Error('private preflight identity required');
  const {browser:samples, engine:engineSamples, originalPolls, events, origins} = a;
  if (!origins || !['eventRunStartedAtMs','browserRecordingStartedAtMs','engineRecordingStartedAtMs']
    .every(key => Number.isSafeInteger(origins[key])) ||
    !Array.isArray(samples) || samples.length < 2 || !Array.isArray(engineSamples) || !engineSamples.length ||
    !Array.isArray(originalPolls) || !originalPolls.length || !Array.isArray(events) || events.length < 2 ||
    !same(samples,snapshot.browser) || !same(engineSamples,snapshot.engine)) throw Error('incomplete private sources');
  const {runId, phase} = trial, gameId = metadata.game.id;
  if (events[0].name !== 'research_recording_started' || events.at(-1).name !== 'research_recording_completed' ||
      events.filter(e => e.name === 'research_recording_started' || e.name === 'research_recording_completed').length !== 2 ||
      !events.every(e => e.sessionId === sessionId && e.runId === runId &&
        Date.parse(e.capturedAt) - origins.eventRunStartedAtMs === e.elapsedMs) ||
      !samples.every(s => s.sessionId === sessionId && s.gameId === gameId &&
        Date.parse(s.capturedAt) - origins.browserRecordingStartedAtMs === s.elapsedMs)) throw Error('private stream identity or clock mismatch');
  const derived = [];
  let lastCapturedAt;
  for (const original of originalPolls) {
    const response = parseEngineResearchTelemetryResponse(original, sessionId);
    if (!response) throw Error('invalid original poll');
    const elapsedMs = Date.parse(response.capturedAt) - origins.engineRecordingStartedAtMs;
    if (elapsedMs < 0 || response.capturedAt === lastCapturedAt) continue;
    lastCapturedAt = response.capturedAt;
    derived.push(...createEngineResearchTelemetrySamples({response, elapsedMs, gameId, runId}));
  }
  if (!same(derived, engineSamples)) throw Error('original polls do not reproduce recorded rows');
  const phaseBytes = Buffer.from(JSON.stringify(a, null, 2) + '\n');
  if (phaseBytes.length > 64 * 1024 * 1024) throw Error('private acquisition exceeds bound');
  const recordedAt = new Date(samples.at(-1).capturedAt);
  const summary = createResearchRunSummary({events, samples, engineSamples, runId, sessionId,
    generatedAt:recordedAt, requiresComputeTelemetry:true});
  const files = createResearchRunExportArtifacts({events, samples, engineSamples, runId, phase,
    comparisonCaseId:runId, recordedAt, graphPng:null, metadataJson:JSON.stringify(bindPrivateCapturePlayerMode(metadata,samples)),
    summaryJson:JSON.stringify(summary)});
  const file = files.find(f => f.name === 'bundle-manifest.json');
  const manifest = JSON.parse(file.data);
  manifest.privateHealthyAcquisition = {version:PRIVATE_PHASE, provenance, contextSha256:"sha256:"+contextDigest(contextJson),
    evidenceSha256:'sha256:'+createHash('sha256').update(phaseBytes).digest('hex')};
  file.data = JSON.stringify(manifest);
  return {binding:trial.challenge, archive:createResearchRunBundleTar(files, recordedAt),
    context, contextJson, phaseBytes, elapsedMs:samples.map(s => s.elapsedMs)};
}
