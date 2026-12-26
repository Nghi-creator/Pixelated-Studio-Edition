import assert from "node:assert/strict";
import test from "node:test";
import { shouldClearEnginePairingAfterProbe, shouldRetainResearchRoute } from "../../../src/lib/engine/engineConnectionMonitorPolicy.ts";

test("engine connection monitor only clears pairing after explicit access rejection", () => {
  assert.equal(shouldClearEnginePairingAfterProbe(401), true);
  assert.equal(shouldClearEnginePairingAfterProbe(403), true);
  assert.equal(shouldClearEnginePairingAfterProbe(0), false);
  assert.equal(shouldClearEnginePairingAfterProbe(404), false);
  assert.equal(shouldClearEnginePairingAfterProbe(502), false);
  assert.equal(shouldClearEnginePairingAfterProbe(503), false);
});

test("transient health failures retain only already admitted research routes", () => {
  for (const status of ["offline", "checking"]) {
    assert.equal(shouldRetainResearchRoute(status, "run", "run", "/research/play/game"), true);
    assert.equal(shouldRetainResearchRoute(status, null, "run", "/research/play/game"), false);
    assert.equal(shouldRetainResearchRoute(status, "old", "run", "/research/play/game"), false);
    assert.equal(shouldRetainResearchRoute(status, "run", "run", "/research/games/game/setup"), true);
    assert.equal(shouldRetainResearchRoute(status, null, "run", "/research/games/game/setup"), false);
    assert.equal(shouldRetainResearchRoute(status, "old", "run", "/research/games/game/setup"), false);
    assert.equal(shouldRetainResearchRoute(status, "run", "run", "/play/game"), false);
  }
  for (const status of ["rejected", "unpaired", "online"]) {
    assert.equal(shouldRetainResearchRoute(status, "run", "run", "/research/play/game"), false);
    assert.equal(shouldRetainResearchRoute(status, "run", "run", "/research/games/game/setup"), false);
  }
});
