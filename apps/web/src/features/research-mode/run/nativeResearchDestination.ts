import { isNativeCaseRun, type NativeCaseRun, type NativeResearchDestination } from "./automaticResearchExport";

export function parseNativeResearchLaunch(hash: string) {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("native");
  if (!token) return null;
  const match = /^(\d{1,5})\.([a-f0-9]{64})$/.exec(token);
  if (!match || Number(match[1]) < 1024 || Number(match[1]) > 65535) return null;
  return { port: Number(match[1]), token: match[2]! };
}

export async function connectNativeResearchDestination(launch: { port: number; token: string }) {
  const base = `http://127.0.0.1:${launch.port}`;
  const headers = { Authorization: `Bearer ${launch.token}` };
  const ready = await fetch(base + "/ready", { headers, credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000) });
  if (!ready.ok) throw new Error("Local acquisition receiver not available.");
  const proof = await ready.json() as { ok?: boolean; repeat?: number; game?: string; runs?: NativeCaseRun[] };
  if (proof.ok !== true || !Number.isInteger(proof.repeat) || !proof.game || (!Array.isArray(proof.runs) || !proof.runs.length || proof.runs.length > 56 || !proof.runs.every(isNativeCaseRun))) throw new Error("Invalid local acquisition plan.");
  const destination: NativeResearchDestination = {
    name: "local/acquisitions",
    async saveArtifact(artifact, runId, invalidReason, witness) {
      const response = await fetch(base + (invalidReason ? "/diagnostic" : "/tar"), { method: "POST", credentials: "omit", cache: "no-store", headers: {
        ...headers, "Content-Type": "application/x-tar", "X-Research-Run-Id": runId,
        "X-Research-Filename": artifact.filename,
        ...(witness ? { "X-Research-Presentation-Witness": JSON.stringify(witness) } : {}),
        ...(invalidReason ? { "X-Research-Invalid-Reason": invalidReason.slice(0,300).replace(/[^\x20-\x7e]/g,"?") } : {}),
      }, body: artifact.blob, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error("Local acquisition receiver rejected the TAR.");
      return await response.json() as Awaited<ReturnType<NativeResearchDestination["saveArtifact"]>>;
    },
    async confirmRelease(runId, released) {
      const response = await fetch(base + "/released", {
        method: "POST", credentials: "omit", cache: "no-store",
        headers: { ...headers, "Content-Type": "application/json", "X-Research-Run-Id": runId },
        body: JSON.stringify({ released }), signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Local receiver did not acknowledge session release.");
    },
  };
  return { destination, repeat: proof.repeat!, game: proof.game, runs: proof.runs! };
}
