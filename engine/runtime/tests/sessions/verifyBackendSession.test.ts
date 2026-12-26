import assert from "node:assert/strict";
import test from "node:test";
import { verifyBackendSession } from "../../src/sessions/verifyBackendSession";

const options = { apiUrl: "https://example.invalid", sessionId: "session", sessionToken: "token" };

test("slow verification can finish after five seconds, without skipping authorization", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  let resolve!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    signal = init?.signal;
    return new Promise<Response>((done, reject) => {
      resolve = done;
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  });
  const result = verifyBackendSession(options);
  const observed = result.catch(error => error);
  t.mock.timers.tick(6000);
  assert.equal(signal?.aborted, false);
  resolve(new Response(JSON.stringify({ boot: { romFilename: "game.zip" }, mode: "host" })));
  assert.equal((await observed).romTarget, "game.zip");
});

test("backend rejection is not retried or bypassed", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 401 }));
  await assert.rejects(verifyBackendSession(options), /Backend rejected cloud session \(401\)/);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("verification still terminates at a bounded deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  );
  const rejected = assert.rejects(verifyBackendSession(options), /timed out/);
  t.mock.timers.tick(15000);
  await rejected;
});
