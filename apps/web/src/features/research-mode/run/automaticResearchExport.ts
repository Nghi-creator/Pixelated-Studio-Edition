import protocol from "../../../../../../research/config/protocol.json" with { type: "json" };
import type { PresentationWitness } from "../../../../../../research/cases/client-delay/presentationHold";
import { freshIndependentResearchRun, type ResearchRunConfig } from "./researchRunConfig.ts";
// One explicitly selected local directory, held only for the active run in memory.
// Never read login information or bypass the browser's file permission prompt.
export type ResearchOutputDirectory = Pick<FileSystemDirectoryHandle, "getFileHandle" | "name">;
export type ResearchExportArtifact = { filename: string; blob: Blob };
type SavedArtifact = { filename: string; size: number; folder: string; sha256: string };
export type NativeResearchDestination = { relay?: import("../../../lib/webrtc/transport/researchRelay").ResearchRelay; reportStage?: (stage:string,runId:string,sessionId:string)=>void; name: string; saveArtifact: (artifact: ResearchExportArtifact, runId: string, invalidReason?: string, witness?: PresentationWitness) => Promise<SavedArtifact>; confirmRelease?: (runId: string, released: boolean) => Promise<void> };
export type ResearchDestination = ResearchOutputDirectory | NativeResearchDestination;

let destination: { runId: string; directory: ResearchDestination } | null = null;

export function armAutomaticResearchExport(runId: string, directory: ResearchDestination) {
  destination = { runId, directory };
}

export function getAutomaticResearchExport(runId: string) {
  return destination?.runId === runId ? destination.directory : null;
}

export function clearAutomaticResearchExport(runId: string) {
  if (destination?.runId === runId) destination = null;
}

// A bounded native normal-playback sequence. Never claim a fault case by
// changing a UI label; fault controls must be independently qualified first.
let sequence: { configs: ResearchRunConfig[]; index: number; directory: ResearchDestination } | null = null;

export type NativeCaseRun = {condition: string; repetition: number; phase: "healthy" | "degraded"; presentationHoldMs?: 0 | 80; relayMode?: "fixed_relay_delay" | "variable_path_delay" | "sender_queue_buildup"};

export function beginAutomaticResearchSequence(base: ResearchRunConfig, count: number, directory: ResearchDestination, presentationHoldMs?: 0 | 80) {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new Error("Choose 1–8 normal runs.");
  return beginAutomaticResearchPlan(base, Array.from({length:count},(_,i)=>({
    condition:presentationHoldMs === 80 ? "client_delay_before_draw" : "normal_playback",
    repetition:i+1, phase:presentationHoldMs === 80 ? "degraded" : "healthy", presentationHoldMs
  })),directory);
}

export function isNativeCaseRun(run: unknown): run is NativeCaseRun {
  if (!run || typeof run !== "object") return false;
  const value = run as Partial<NativeCaseRun>;
  if (!Number.isInteger(value.repetition) || value.repetition! < 1 || value.repetition! > 8) return false;
  if (value.relayMode !== undefined) return ["fixed_relay_delay","variable_path_delay","sender_queue_buildup"].includes(value.relayMode) &&
    value.condition === value.relayMode && value.phase === "degraded" && value.presentationHoldMs === 0 && value.repetition === 1;
  if (value.condition === "capture_pre_encode_delay") return value.phase === "degraded" && value.presentationHoldMs === undefined && value.repetition === 1;
  if (value.condition === "host_frame_production_slowdown") return value.phase === "degraded" && value.presentationHoldMs === undefined && value.repetition === 1;
  if (value.condition === "normal_playback") return value.phase === "healthy" && (value.presentationHoldMs === undefined || value.presentationHoldMs === 0);
  if (value.condition === "client_delay_before_draw") return value.phase === "degraded" && value.presentationHoldMs === 80;
  return false;
}

export function beginAutomaticResearchPlan(base: ResearchRunConfig, runs: NativeCaseRun[], directory: ResearchDestination) {
  if (!Array.isArray(runs) || runs.length < 1 || runs.length > 56 || !runs.every(isNativeCaseRun)) throw new Error("Invalid or unsupported native case plan.");
  if (runs.some(run => run.relayMode) && (runs.length !== 1 || !("relay" in directory) || !directory.relay)) throw Error("Missing isolated relay");
  if (sequence || destination) throw new Error("Another automatic capture is active.");
  const configs = runs.map(run => ({...freshIndependentResearchRun({
    ...base, phase: run.phase, scenario: "localhost", networkType: "Localhost",
    audioMuted: true, audioVolume: 0, streamProfileId: "balanced", warmupDurationMs: protocol.warmupMs, recordingDurationMs: protocol.recordingMs,
  }), ...(run.presentationHoldMs !== undefined ? { nativePresentationHoldMs: run.presentationHoldMs } : {}) }));
  sequence = { configs, index: 0, directory };
  armAutomaticResearchExport(configs[0]!.runId, directory);
  return configs[0]!;
}

export function automaticResearchProgress(runId: string) {
  if (sequence?.configs[sequence.index]?.runId !== runId) return null;
  return { current: sequence.index + 1, total: sequence.configs.length };
}

export function cancelAutomaticResearchSequence(runId: string) {
  if (sequence?.configs[sequence.index]?.runId === runId) sequence = null;
  clearAutomaticResearchExport(runId);
}

// Advance only after the caller verifies the saved archive and old session release.
export function advanceAutomaticResearchSequence(runId: string, verified: boolean) {
  if (sequence?.configs[sequence.index]?.runId !== runId) return null;
  clearAutomaticResearchExport(runId);
  if (!verified || sequence.index + 1 >= sequence.configs.length) {
    sequence = null;
    return null;
  }
  sequence.index += 1;
  const next = sequence.configs[sequence.index]!;
  armAutomaticResearchExport(next.runId, sequence.directory);
  return next;
}

export function shouldExportCompletedResearchRun(stage: string, completionKind: string | null | undefined, canExport: boolean) {
  return stage === "completed" && completionKind === "automatic" && canExport;
}

export async function saveAutomaticResearchExport(directory: ResearchDestination, artifact: ResearchExportArtifact, runId = "", invalidReason?: string, witness?: PresentationWitness) {
  if (!/^[A-Za-z0-9_.-]+\.tar$/.test(artifact.filename) || artifact.blob.size <= 0) {
    throw new Error("Invalid research bundle artifact.");
  }
  if ("saveArtifact" in directory) {
    if (!runId) throw new Error("Native export requires run identity.");
    const result = await directory.saveArtifact(artifact, runId, invalidReason, witness);
    const expected = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await artifact.blob.arrayBuffer())), value => value.toString(16).padStart(2, "0")).join("");
    if (result.size !== artifact.blob.size || result.sha256 !== expected) throw new Error("Saved research bundle did not match.");
    return result;
  }
  if (invalidReason) artifact = { ...artifact, filename: `invalid-${artifact.filename}` };
  // Never overwrite a prior capture, even if an earlier interrupted run used the ID.
  try {
    await directory.getFileHandle(artifact.filename);
    throw new Error("Research bundle already exists.");
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  }
  const file = await directory.getFileHandle(artifact.filename, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(artifact.blob);
    await writer.close();
  } catch (error) {
    try { await writer.abort(); } catch { /* Preserve the initial failure. */ }
    throw error;
  }
  const saved = await file.getFile();
  if (saved.size !== artifact.blob.size) throw new Error("Saved research bundle size did not match.");
  const digest = async (blob: Blob) => Array.from(new Uint8Array(
    await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
  ), value => value.toString(16).padStart(2, "0")).join("");
  const expectedHash = await digest(artifact.blob);
  const savedHash = await digest(saved);
  if (savedHash !== expectedHash) throw new Error("Saved research bundle contents did not match.");
  return { filename: artifact.filename, size: saved.size, folder: directory.name, sha256: savedHash };
}
