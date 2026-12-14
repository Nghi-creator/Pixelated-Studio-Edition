import type { spawn, StdioOptions } from "child_process";
import type { StreamProfile } from "../../signaling/start-game/startGameHandlers";

import { dirname, join } from "node:path";
import { Duplex } from "node:stream";
import type { PrivateNativeExecution } from "./privateNativeExecution";

type IceServer = {
  credential?: string;
  urls: string | string[];
  username?: string;
};

type LaunchCameraBridgeOptions = {
  privateExecution?: PrivateNativeExecution;
  cameraPath: string;
  cameraPeerStatePath: string;
  cameraTelemetryStatePath: string;
  engineToken: string;
  iceServers?: IceServer[];
  sessionId: string;
  spawnProcess: typeof spawn;
  streamProfile?: StreamProfile;
};

export function launchCameraBridge(options: LaunchCameraBridgeOptions) {
  return spawnCameraBridge(options);
}

// Only the isolated owner launcher supplies this already-connected Linux FD.
// The ordinary process manager cannot opt in through an environment variable.
export function launchPrivateCameraBridge(
  options: LaunchCameraBridgeOptions & { privateExecution: PrivateNativeExecution },
  approvalFd: number,
) {
  if (!Number.isSafeInteger(approvalFd) || approvalFd < 3) {
    throw new Error("private camera requires a dedicated inherited approval descriptor");
  }
  if (!options.privateExecution.snapshot()) {
    throw new Error("private camera requires a pinned native execution");
  }
  return spawnCameraBridge(options, approvalFd);
}

function spawnCameraBridge(options: LaunchCameraBridgeOptions, approvalFd?: number) {
  const {
    cameraPath,
    cameraPeerStatePath,
    cameraTelemetryStatePath,
    engineToken,
    iceServers,
    sessionId,
    spawnProcess,
    streamProfile,
  } = options;

  console.log("[Engine] Starting Python WebRTC Camera Bridge...");
  const tracker = options.privateExecution;
  const pinned = tracker?.snapshot();
  const privateEntry = approvalFd !== undefined;
  const entry = privateEntry ? join(dirname(cameraPath), "private_camera_entry.py") : cameraPath;
  const args = ["-u", entry];
  if (tracker && !privateEntry) args.push("--private-native-witness-fd=3");
  const stdio: StdioOptions | undefined = privateEntry
    ? ["pipe", "pipe", "pipe", "pipe", approvalFd]
    : tracker ? ["pipe", "pipe", "pipe", "pipe"] : undefined;
  const child = spawnProcess("python3", args, {
    ...(stdio ? { stdio } : {}),
    env: {
      ...process.env,
      ...(process.env.PIXELATED_N5_CAMPAIGN_DIRECTORY
        ? { PIXELATED_N5_NODE_VERSION: process.versions.node }
        : {}),
      PULSE_SERVER: "127.0.0.1",
      PIXELATED_SESSION_ID: sessionId,
      PIXELATED_ENGINE_TOKEN: engineToken,
      PIXELATED_CAMERA_PEER_STATE_PATH: cameraPeerStatePath,
      PIXELATED_CAMERA_TELEMETRY_STATE_PATH: cameraTelemetryStatePath,
      PIXELATED_ICE_SERVERS: JSON.stringify(iceServers || []),
      PIXELATED_STREAM_PROFILE: JSON.stringify(streamProfile || {}),
    },
  });
  if (tracker) {
    const channel = child.stdio[3];
    if (channel instanceof Duplex) {
      channel.on("error", () => channel.destroy());
      channel.on("data", (request: Buffer) => {
        if (request.length !== 1 || request[0] !== 1) { channel.destroy(); return; }
        const current = tracker.snapshot();
        channel.write(JSON.stringify(current === pinned ? current : null) + "\n");
      });
    }
  }
  return child;
}
