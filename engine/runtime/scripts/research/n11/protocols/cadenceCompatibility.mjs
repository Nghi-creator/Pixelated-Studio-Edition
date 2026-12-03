/** Closed compatibility option: original modes, clocks and controller stay unchanged. */
export const METHOD = "n11-cadence-stage-compatibility-v1";
export const ORDER = Object.freeze(["engineering-game-unchanged-cost-v2", "engineering-game-action-cost-v2"]);
export function compatibilityOptions(value, mode) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== 1 || !/^[a-f0-9]{40}$/.test(value.producerRevision || "") || !ORDER.includes(mode)) {
    throw Error("explicit compatibility mode/revision required");
  }
  return {producerRevision: value.producerRevision};
}
