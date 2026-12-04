/** Fixture-only coexistence selection; no dose, source or timeout options. */
export const METHOD = "n11-owned-fault-cadence-binding-v1";
export function faultCadenceOptions(value, mode) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).sort().join(",") !== "condition,producerRevision" ||
      !["host_contention", "stage_pacing"].includes(value.condition) ||
      !["engineering-game-unchanged-cost-v2", "engineering-game-action-cost-v2"].includes(mode) ||
      typeof value.producerRevision !== "string" || !/^[a-f0-9]{40}$/.test(value.producerRevision)) throw Error("closed fault-cadence fixture required");
  return {...value};
}
