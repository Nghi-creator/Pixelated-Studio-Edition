import { engineAuthHeaders } from "../../../lib/engine/engineAuth";
import { engineEndpoint } from "../../../lib/engine/engineConfig";
import { engineFetch } from "../../../lib/engine/engineRequest";

type RuntimeHealth = { checks?: { runtime?: { activeSessionId?: unknown; retroarchRunning?: unknown; cameraRunning?: unknown } } };
export function classifyResearchReleaseHealth(value: RuntimeHealth, sessionId: string) {
  const runtime = value?.checks?.runtime;
  // Public or incomplete health responses prove nothing. Only the authenticated
  // runtime state can attest that the previous session and its processes ended.
  if (!runtime || typeof runtime.retroarchRunning !== "boolean" || typeof runtime.cameraRunning !== "boolean") return "unknown";
  if (runtime.activeSessionId === null && !runtime.retroarchRunning && !runtime.cameraRunning) return "released";
  if (runtime.activeSessionId === sessionId) return "active";
  return "unknown";
}

export async function waitForResearchSessionRelease(sessionId: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return false;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await engineFetch(engineEndpoint("/health"), { headers: engineAuthHeaders(), cache: "no-store" }, 2000);
      if (response.ok && classifyResearchReleaseHealth(await response.json() as RuntimeHealth, sessionId) === "released") return true;
      if (response.status === 401 || response.status === 403) return false;
    } catch { /* Bounded retry; never assume a network error means release. */ }
    await new Promise(resolve => setTimeout(resolve, 750));
  }
  return false;
}
