import protocol from "../config/protocol.json" with { type: "json" };
import { hostCondition } from "./host-frame-production/runtime.mjs";
import { captureCondition } from "./capture-pre-encode/runtime.mjs";

export const qualificationCases = protocol.cases.map(item => item.id);

export function caseAdapters(values, repeat) {
  // Only qualified local actuators may enter the execution list. Future
  // cases extend this mapping; the ordered run/receiver protocol is unchanged.
  const adapters = new Map([
    ["normal_playback", {phase:"healthy", ...(values.qualify ? {presentationHoldMs:0} : {})}],
    ...(values.qualify ? [["client_delay_before_draw", {phase:"degraded",presentationHoldMs:80}]] : []),
  ]);
  if (values.qualify && ["fixed_relay_delay","variable_path_delay","sender_queue_buildup"].includes(values.case) && repeat === 1 && values.url === protocol.origins.localPreview) {
    adapters.set(values.case, { phase:"degraded", presentationHoldMs:0, relayMode:values.case });
  }
  if (values.qualify && values.case === hostCondition && repeat === 1 && values.url === protocol.origins.localPreview) {
    adapters.set(hostCondition, {phase:"degraded"});
  }
  if (values.qualify && values.case === captureCondition && repeat === 1 && values.url === protocol.origins.localPreview) {
    adapters.set(captureCondition,{phase:"degraded"});
  }
  return adapters;
}
