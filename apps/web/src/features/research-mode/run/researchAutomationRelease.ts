import { engineAuthHeaders } from "../../../lib/engine/engineAuth.ts";
import { engineEndpoint } from "../../../lib/engine/engineConfig.ts";
import { engineFetch } from "../../../lib/engine/engineRequest.ts";
import { readBoundedJsonResponse } from "../../../lib/api/boundedJsonResponse.ts";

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

// Header deadlines alone leave a streamed health body free to stall forever.
// Use one monotonic release deadline and bound every individual body read.
const RELEASE_DEADLINE_MS = 15_000;
const HEALTH_REQUEST_MS = 2_000;
const HEALTH_RESPONSE_BYTES = 64 * 1024;
const RETRY_DELAY_MS = 750;

export async function waitForResearchSessionRelease(sessionId: string, timeoutMs = RELEASE_DEADLINE_MS) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId) || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return false;
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const response = await engineFetch(engineEndpoint("/health"), { headers: engineAuthHeaders(), cache: "no-store" },
        Math.min(HEALTH_REQUEST_MS, Math.max(1, deadline - performance.now())));
      if (response.status === 401 || response.status === 403) {
        void response.body?.cancel().catch(() => {});
        return false;
      }
      if (response.ok) {
        const health = await readBoundedJsonResponse(response, {
          timeoutMs: Math.min(HEALTH_REQUEST_MS, deadline - performance.now()),
          maximumBytes: HEALTH_RESPONSE_BYTES,
          timeoutError: () => new Error("Research release health body timed out"),
        });
        if (performance.now() <= deadline && classifyResearchReleaseHealth(health as RuntimeHealth, sessionId) === "released") return true;
      } else {
        void response.body?.cancel().catch(() => {});
      }
    } catch { /* Bounded retry; never assume a network error means release. */ }
    const remaining = deadline - performance.now();
    if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.min(RETRY_DELAY_MS, remaining)));
  }
  return false;
}
