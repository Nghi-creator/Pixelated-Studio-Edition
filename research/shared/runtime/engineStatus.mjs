import { execFileSync } from "node:child_process";

export const docker = "/Applications/Docker.app/Contents/Resources/bin/docker";
export function hostEngineStatus() {
  // Authentication stays inside the running container; return only session state.
  const script = 'fetch("http://127.0.0.1:8080/health",{headers:{"x-engine-token":process.env.PIXELATED_ENGINE_TOKEN}}).then(r=>r.json()).then(d=>{const s=d.checks?.runtime;if(!s)throw Error("Missing runtime");console.log(JSON.stringify({activeSessionId:s.activeSessionId,retroarchRunning:s.retroarchRunning,cameraRunning:s.cameraRunning}))})';
  return JSON.parse(execFileSync(docker, ["exec","pixelated-node","node","-e",script],{encoding:"utf8",timeout:5000}));
}
