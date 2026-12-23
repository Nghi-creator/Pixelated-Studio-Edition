// Explicit isolated browser regression; never launches a game or uses a real account.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const server = await createServer({ root: path.join(repo, "apps/web"), server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  assert(address && typeof address === "object");
  browser = await chromium.launch({ headless: true, ...(process.argv.includes("--chrome") ? { channel: "chrome" } : {}) });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/tests/interaction/nativeAcquisitionHarness.html`);
  await page.getByRole("button", { name: "Capture state: 0" }).click();
  await page.getByRole("button", { name: "Capture state: 1" }).waitFor();
  for (const name of ["Health probe failed", "Checking engine", "Health recovered"]) {
    await page.getByRole("button", { name }).click();
    await page.getByRole("button", { name: "Capture state: 1" }).waitFor();
  }
  await page.getByRole("button", { name: "Verify native file write" }).click();
  await page.getByText("Native file write verified", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Access rejected" }).click();
  await page.getByText("Engine access required", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Capture state: 1" }).count(), 0);
  console.log("Browser verified: capture state survives transient health failure; access rejection redirects; native file write and readback match.");
} finally {
  await browser?.close();
  await server.close();
}
