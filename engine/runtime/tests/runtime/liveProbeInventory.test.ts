import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("runtime images ship camera dependencies without disposable trials", () => {
  for (const name of ["Dockerfile", "Dockerfile.native"]) {
    const recipe = fs.readFileSync(name, "utf8");
    assert.match(recipe, /COPY research \/app\/research/);
    assert.doesNotMatch(recipe, /COPY .*legacy/);
  }
  for (const relative of [
    "camera_options.py", "live_probe_control/control/probe_delivery.py",
    "private_journal.py", "live_probe_control/control/controller.py",
    "live_probe_control/peers/camera_workers.py", "live_probe_control/peers/receiver_bridge.py",
    "scenario_harness/browser_receipt.py", "tracing/camera_trace.py",
  ]) assert.ok(fs.existsSync("research/" + relative), relative);
  for (const relative of [
    "trials/live_probe_inventory.py", "trials/live_probe_trial.py", "trials/live_probe_cadence_trial.py",
    "live_probe_control/qualification/qualification_protocol.py",
  ]) assert.ok(!fs.existsSync("research/" + relative), relative);
});
