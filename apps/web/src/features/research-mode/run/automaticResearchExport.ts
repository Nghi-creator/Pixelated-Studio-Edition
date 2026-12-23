// One explicitly selected local directory, held only for the active run in memory.
// Never read login information or bypass the browser's file permission prompt.
export type ResearchOutputDirectory = Pick<FileSystemDirectoryHandle, "getFileHandle" | "name">;
export type ResearchExportArtifact = { filename: string; blob: Blob };

let destination: { runId: string; directory: ResearchOutputDirectory } | null = null;

export function armAutomaticResearchExport(runId: string, directory: ResearchOutputDirectory) {
  destination = { runId, directory };
}

export function getAutomaticResearchExport(runId: string) {
  return destination?.runId === runId ? destination.directory : null;
}

export function clearAutomaticResearchExport(runId: string) {
  if (destination?.runId === runId) destination = null;
}

export function shouldExportCompletedResearchRun(stage: string, completionKind: string | null | undefined, canExport: boolean) {
  return stage === "completed" && completionKind === "automatic" && canExport;
}

export async function saveAutomaticResearchExport(directory: ResearchOutputDirectory, artifact: ResearchExportArtifact) {
  if (!/^[A-Za-z0-9_.-]+\.tar$/.test(artifact.filename) || artifact.blob.size <= 0) {
    throw new Error("Invalid research bundle artifact.");
  }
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
