import assert from "node:assert/strict";
import test from "node:test";
import { parseNativeResearchLaunch } from "../../../src/features/research-mode/run/nativeResearchDestination.ts";

test("a native setup URL waits for desktop pairing to clear its ticket", () => {
  const hash = "#native=54321." + "f".repeat(64);
  assert.equal(parseNativeResearchLaunch(hash, "?repeat=1&launchTicket=fixture&companionUrl=fixture"), null);
  assert.equal(parseNativeResearchLaunch(hash, "?desktopLaunchError=ticket_invalid"), null);
  assert.equal(parseNativeResearchLaunch(hash, "?repeat=1")?.port, 54321);
});
