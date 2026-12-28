import assert from "node:assert/strict";
import test from "node:test";
import { classifyResearchReleaseHealth, waitForResearchSessionRelease } from "../../../src/features/research-mode/run/researchAutomationRelease.ts";

Object.assign(globalThis, { window: {localStorage: {getItem: () => null}} });

const idle = { checks: { runtime: { activeSessionId: null, retroarchRunning: false, cameraRunning: false } } };

test("release polling cancels a stalled response body and respects its total deadline", async t => {
  let cancelled = false, called = 0;
  t.mock.method(globalThis, "fetch", async () => { called++; return new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode("{")); },
    cancel() { cancelled = true; },
  })); });
  const result = await Promise.race([
    waitForResearchSessionRelease("fixture-session", 25),
    new Promise<"hung">(resolve => setTimeout(() => resolve("hung"), 200)),
  ]);
  assert.equal(called, 1);
  assert.equal(result, false);
  assert.equal(cancelled, true);
});

test("only a complete, idle runtime proves release", async t => {
  assert.equal(classifyResearchReleaseHealth(idle, "fixture-session"), "released");
  assert.equal(classifyResearchReleaseHealth({checks:{runtime:{activeSessionId:"fixture-session",retroarchRunning:false,cameraRunning:false}}}, "fixture-session"), "active");
  assert.equal(classifyResearchReleaseHealth({checks:{runtime:{activeSessionId:"other-session",retroarchRunning:false,cameraRunning:false}}}, "fixture-session"), "unknown");
  assert.equal(classifyResearchReleaseHealth({}, "fixture-session"), "unknown");
  t.mock.method(globalThis, "fetch", async () => Response.json(idle));
  assert.equal(await waitForResearchSessionRelease("fixture-session", 100), true);
});

test("authorization failure returns immediately without treating a stalled body as release", async t => {
  let called = 0;
  t.mock.method(globalThis, "fetch", async () => {
    called++;
    return new Response(new ReadableStream(), {status:403});
  });
  assert.equal(await waitForResearchSessionRelease("fixture-session", 100), false);
  assert.equal(called, 1);
});
