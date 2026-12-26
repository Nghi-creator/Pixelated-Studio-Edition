// Isolated setup page with synthetic desktop replies. No engine or evidence.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { qualificationCases } from "../../../research/cases/registry.mjs";

const server = await createServer({
  root: fileURLToPath(new URL("../../../apps/web", import.meta.url)),
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  plugins: [{
    name: "synthetic-metadata",
    enforce: "pre",
    load(id) {
      if (id.endsWith("/useGameMetadata.ts")) return 'export function useGameMetadata(){return {gameTitle:"Synthetic"}}';
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error.message));
  const starts = [];
  const prepared = new Set();
  let active = "";
  let interrupted = false;
  await page.route("http://127.0.0.1:8091/**", async route => {
    const request = route.request();
    const headers = {"Access-Control-Allow-Origin":"http://127.0.0.1:5173"};
    if (request.method() === "POST") {
      assert.equal(active, "");
      const {game,condition,mode,repeat} = request.postDataJSON();
      assert.deepEqual([game,mode,repeat],["synthetic","background",1]);
      if (!prepared.has(condition)) {
        prepared.add(condition);
        return route.fulfill({status:202,headers,json:{preparing:true}});
      }
      starts.push(condition);
      active = String(starts.length).padStart(32,"0");
      return route.fulfill({headers,json:{backgroundRunId:active}});
    }
    const id = new URL(request.url()).searchParams.get("id");
    if (id === "0".repeat(32)) return route.fulfill({headers,status:404});
    assert.equal(id,active);
    if (starts.length === 2 && !interrupted) {
      interrupted = true;
      // A live sweep must keep its checkpoint during the status GET, not just POST preparation.
      await page.getByRole("button", {name:"Health probe failed"}).click();
      // Allow the route update to render before the next poll.
      await page.waitForTimeout(100);
      assert.equal(await page.getByText("Engine access required").count(), 0);
      return route.fulfill({headers,json:{state:"running"}});
    }
    if (starts.length === 2 && interrupted) {
      await page.getByRole("button", {name:"Checking engine"}).click();
      await page.getByRole("button", {name:"Health recovered"}).click();
    }
    active = "";
    await route.fulfill({headers,json:{state:"saved",condition:starts.at(-1),
      runHash:String(starts.length).padStart(64,"a"),sessionHash:String(starts.length).padStart(64,"b"),
      folder:"native-synthetic-"+starts.length}});
  });
  await page.goto("http://127.0.0.1:5173/tests/interaction/qualificationSweep.html");
  await page.getByRole("button",{name:"Qualify all seven in background"}).click();
  await page.getByText("All seven qualification runs saved and released.").waitFor({timeout:90000});
  assert.equal(interrupted,true);
  await page.getByRole("button",{name:"Access rejected"}).click();
  await page.getByText("Engine access required").waitFor();
  assert.deepEqual(starts,qualificationCases);
  console.log("Synthetic setup sweep passed",starts);
} finally {
  await browser?.close();
  await server.close();
}
