import assert from "node:assert/strict";
import test from "node:test";
import { parseNativeResearchLaunch } from "../../../src/features/research-mode/run/nativeResearchDestination.ts";

test("a native setup URL waits for desktop pairing to clear its ticket", () => {
  const hash = "#native=54321." + "f".repeat(64);
  assert.equal(parseNativeResearchLaunch(hash, "?repeat=1&launchTicket=fixture&companionUrl=fixture"), null);
  assert.equal(parseNativeResearchLaunch(hash, "?desktopLaunchError=ticket_invalid"), null);
  assert.equal(parseNativeResearchLaunch(hash, "?repeat=1")?.port, 54321);
});

test("native acquisition readiness rejects inconsistent repetition plans", async t => {
  const {connectNativeResearchDestination} = await import("../../../src/features/research-mode/run/nativeResearchDestination.ts");
  const normal = (repetition: number) => ({condition:"normal_playback", repetition, phase:"healthy"});
  const client = (repetition: number) => ({condition:"client_delay_before_draw", repetition, phase:"degraded", presentationHoldMs:80});
  let reply: unknown;
  t.mock.method(globalThis,"fetch",async()=>Response.json(reply));
  const launch={port:54321,token:"f".repeat(64)};
  for(const runs of [[normal(1)], [normal(2),normal(1)], [normal(1),normal(1)], [normal(1),client(2)], [normal(1),normal(2),normal(1),normal(2)]]) {
    reply={ok:true,repeat:2,game:"game",runs};
    await assert.rejects(connectNativeResearchDestination(launch),/Invalid local acquisition plan/);
  }
  reply={ok:true,repeat:2,game:"game",runs:[normal(1),normal(2),client(1),client(2)]};
  const plan=await connectNativeResearchDestination(launch);
  assert.equal(plan.repeat,2);
  assert.equal(plan.runs.length,4);
});
