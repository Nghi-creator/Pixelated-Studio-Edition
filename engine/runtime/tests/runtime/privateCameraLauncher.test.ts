import assert from "node:assert/strict";
import test from "node:test";

import {
  launchCameraBridge, launchPrivateCameraBridge,
} from "../../src/runtime/launchers/cameraLauncher";
import type { PrivateNativeExecution } from "../../src/runtime/launchers/privateNativeExecution";

function setup(snapshot = () => ({ sessionId: "test" })) {
  const calls: { args: string[]; stdio?: unknown }[] = [];
  const options = {
    cameraPath: "/app/camera.py",
    cameraPeerStatePath: "/tmp/peers.json",
    cameraTelemetryStatePath: "/tmp/telemetry.json",
    engineToken: "fixture",
    sessionId: "test",
    privateExecution: { snapshot } as unknown as PrivateNativeExecution,
    spawnProcess: ((_file: string, args: string[], settings: { stdio?: unknown }) => {
      calls.push({ args, stdio: settings.stdio });
      return { stdio: [] };
    }) as never,
  };
  return { calls, options };
}

test("private camera receives native witness on 3 and only the supplied approval FD on 4", () => {
  const { calls, options } = setup();
  launchPrivateCameraBridge(options, 11);
  assert.deepEqual(calls, [{
    args: ["-u", "/app/private_camera_entry.py"],
    stdio: ["pipe", "pipe", "pipe", "pipe", 11],
  }]);
});

test("ordinary and witness-only camera starts never receive an approval descriptor", () => {
  const { calls, options } = setup();
  launchCameraBridge({ ...options, privateExecution: undefined });
  launchCameraBridge(options);
  assert.deepEqual(calls, [
    { args: ["-u", "/app/camera.py"], stdio: undefined },
    {
      args: ["-u", "/app/camera.py", "--private-native-witness-fd=3"],
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    },
  ]);
});

test("private camera refuses standard I/O and never launches without a pinned native witness", () => {
  const matching = setup();
  for (const invalid of [-1, 0, 1, 2, NaN, 3.5]) {
    assert.throws(() => launchPrivateCameraBridge(matching.options, invalid), /approval descriptor/);
  }
  const missing = setup(() => null as never);
  assert.throws(() => launchPrivateCameraBridge(missing.options, 11), /pinned native execution/);
  assert.equal(matching.calls.length + missing.calls.length, 0);
});
