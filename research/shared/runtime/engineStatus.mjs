import { resolveResearchExecutable } from "./executables.mjs";
import { execFileSync } from "node:child_process";

// Resolve lazily: importing offline analyzers or release-smoke tools does not require Docker.
export const dockerExecutable = () => resolveResearchExecutable("docker");
export function hostEngineStatus() {
  // Authentication stays inside the running container; return only session state.
  const script = 'fetch("http://127.0.0.1:8080/health",{headers:{"x-engine-token":process.env.PIXELATED_ENGINE_TOKEN}}).then(r=>{if(!r.ok)throw Error("Health unavailable");return r.json()}).then(d=>{const s=d.checks?.runtime;if(!s)throw Error("Missing runtime");console.log(JSON.stringify({activeSessionId:s.activeSessionId,retroarchRunning:s.retroarchRunning,cameraRunning:s.cameraRunning}))})';
  return parseEngineStatus(execFileSync(dockerExecutable(), ["exec","pixelated-node","node","-e",script],{encoding:"utf8",timeout:5000}));
}

// Missing fields are unknown, never equivalent to idle.
export function parseEngineStatus(raw) {
  const state = JSON.parse(raw);
  if (!state || typeof state.retroarchRunning !== "boolean" ||
      typeof state.cameraRunning !== "boolean" ||
      !(state.activeSessionId === null ||
        (typeof state.activeSessionId === "string" && state.activeSessionId.trim()))) {
    throw Error("Incomplete engine health");
  }
  return state;
}

export function requireIdleEngine(state) {
  if (state.activeSessionId !== null || state.retroarchRunning !== false || state.cameraRunning !== false) {
    throw Error("Engine is busy or release is unverified");
  }
}

// Pin the expected research build independently of the engine under test.
const expectedSamplerMs = 950;
export const samplerPattern =
  `^exports[.]RESEARCH_TELEMETRY_SAMPLE_INTERVAL_MS = ${expectedSamplerMs};[[:space:]]*$`;

export function requireResearchSampler() {
  execFileSync(dockerExecutable(), [
    "exec", "pixelated-node", "grep", "-Eq", samplerPattern,
    "/app/dist/src/telemetry/researchTelemetrySnapshot.js",
  ], {timeout: 5000});
}
