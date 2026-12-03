import test from "node:test";
import assert from "node:assert/strict";
import {compatibilityOptions, ORDER} from "./cadenceCompatibility.mjs";

test("compatibility cannot enable production or old modes", () => {
  assert.equal(compatibilityOptions(undefined, "production-admission"), null);
  const value = {producerRevision:"a".repeat(40)};
  for (const mode of ORDER) assert.deepEqual(compatibilityOptions(value, mode), value);
  for (const mode of ["production-admission", "engineering-game-action-cost", "engineering-n11-pacing-paired"]) {
    assert.throws(() => compatibilityOptions(value, mode));
  }
  for (const bad of [true, {}, {...value, enableProduction:true}, {producerRevision:"HEAD"}]) assert.throws(() => compatibilityOptions(bad, ORDER[0]));
});
