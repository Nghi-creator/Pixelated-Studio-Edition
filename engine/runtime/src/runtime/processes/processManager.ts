import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import { createGamepadBridge } from "../../input/gamepadBridge";
import {
  createKeyboardBridge,
  type KeyAction,
} from "../../input/keyboardBridge";
import { translateKey } from "../../input/translateKey";
import { removeCloudRomStagingArtifact } from "../../roms/cloudRomStaging";
import type { StreamProfile } from "../../signaling/start-game/startGameHandlers";
import { launchCameraBridge } from "../launchers/cameraLauncher";
import { launchLibretroGame } from "../launchers/libretroLauncher";
import {
  launchNativeGame,
  validateNativeGameLaunch,
} from "../launchers/nativeLauncher";
import { bindManagedProcessLifecycle } from "./processLifecycle";
import { startRuntimeHostProcesses } from "./runtimeHostProcesses";
import { getRuntimeDefinition } from "../runtimeRegistry";
import { validateGameArtifact } from "../../roms/artifactValidation";

import type { PrivateNativeExecution } from "../launchers/privateNativeExecution";

type IceServer = {
  credential?: string;
  urls: string | string[];
  username?: string;
};

type ProcessManagerOptions = {
  privateExecution?: PrivateNativeExecution;
  cameraPath: string;
  cameraPeerStatePath: string;
  cameraTelemetryStatePath: string;
  engineToken: string;
  fileExists?: (path: string) => boolean;
  gamepadBridgePath: string;
  keyboardBridgePath: string;
  spawnProcess?: typeof spawn;
};

type BootOptions = {
  iceServers?: IceServer[];
  isCloudRom?: boolean;
  runtimeId?: string;
  streamProfile?: StreamProfile;
};

type RestartStreamOptions = {
  iceServers?: IceServer[];
  streamProfile?: StreamProfile;
};

type LaunchFailure = {
  exitCode?: number | null;
  label: string;
  message: string;
  occurredAt: string;
  runtimeId: string;
  sessionId: string;
  signal?: NodeJS.Signals | null;
  stderrTail?: string;
  stdoutTail?: string;
};

type RuntimeState = {
  activeCloudRomPath: string | null;
  activeSessionId: string | null;
  cameraPeerStatePath: string;
  cameraTelemetryStatePath: string;
  cameraProcess: ChildProcess | null;
  gamepads: ReturnType<ReturnType<typeof createGamepadBridge>["getState"]>;
  keyboard: ReturnType<ReturnType<typeof createKeyboardBridge>["getState"]>;
  lastLaunchFailure: LaunchFailure | null;
  pulseAudioProcess: ChildProcess | null;
  retroarchProcess: ChildProcess | null;
  virtualDisplayProcess: ChildProcess | null;
};

export function createProcessManager(options: ProcessManagerOptions) {
  const {
    cameraPath,
    cameraPeerStatePath,
    cameraTelemetryStatePath,
    engineToken,
    gamepadBridgePath,
    keyboardBridgePath,
  } = options;
  const fileExists = options.fileExists || fs.existsSync;
  const spawnProcess = options.spawnProcess || spawn;
  const gamepads = createGamepadBridge({ gamepadBridgePath });
  const keyboard = createKeyboardBridge({
    keyboardBridgePath,
    spawnProcess,
  });
  let retroarchProcess: ChildProcess | null = null;
  let cameraProcess: ChildProcess | null = null;
  let pulseAudioProcess: ChildProcess | null = null;
  let virtualDisplayProcess: ChildProcess | null = null;
  let activeSessionId: string | null = null;
  let activeCloudRomPath: string | null = null;
  let activeRuntimeId: string | null = null;
  let cameraStartTimer: NodeJS.Timeout | null = null;
  let lastLaunchFailure: LaunchFailure | null = null;

  function startVirtualDisplay(): void {
    const hostProcesses = startRuntimeHostProcesses(spawnProcess);
    virtualDisplayProcess = hostProcesses.virtualDisplayProcess;
    pulseAudioProcess = hostProcesses.pulseAudioProcess;
    gamepads.start();
    keyboard.start();
  }

  function cleanupActiveSession(sessionId?: string | null): void {
    if (sessionId && activeSessionId && sessionId !== activeSessionId) return;

    options.privateExecution?.invalidate();
    if (cameraStartTimer) {
      clearTimeout(cameraStartTimer);
      cameraStartTimer = null;
    }

    if (retroarchProcess) {
      retroarchProcess.kill();
      retroarchProcess = null;
    }

    if (cameraProcess) {
      cameraProcess.kill();
      cameraProcess = null;
    }

    if (activeCloudRomPath) {
      removeCloudRomStagingArtifact(activeCloudRomPath);
      activeCloudRomPath = null;
    }

    activeSessionId = null;
    activeRuntimeId = null;
  }

  function bindGameProcessLifecycle(
    child: ChildProcess,
    sessionId: string,
    label: string,
    runtimeId: string,
  ) {
    bindManagedProcessLifecycle({
      child,
      getActiveSessionId: () =>
        retroarchProcess === child ? activeSessionId : null,
      label,
      onCleanupSession: cleanupActiveSession,
      onLaunchFailure: recordLaunchFailure,
      runtimeId,
      sessionId,
    });
  }

  function bindCameraProcessLifecycle(
    child: ChildProcess,
    sessionId: string,
    runtimeId: string,
  ) {
    bindManagedProcessLifecycle({
      child,
      getActiveSessionId: () =>
        cameraProcess === child ? activeSessionId : null,
      label: "Camera bridge",
      onCleanupSession: cleanupActiveSession,
      onLaunchFailure: recordLaunchFailure,
      runtimeId,
      sessionId,
    });
  }

  function recordLaunchFailure(
    failure: Omit<LaunchFailure, "occurredAt">,
  ): void {
    lastLaunchFailure = {
      ...failure,
      occurredAt: new Date().toISOString(),
    };
  }

  function sendInput(
    action: KeyAction,
    browserKey: unknown,
    playerIndex: number,
  ): boolean {
    if (gamepads.sendInput(action, browserKey, playerIndex)) return true;

    if (playerIndex > 2) return false;

    const linuxKey = translateKey(browserKey, playerIndex);
    if (!linuxKey) return true;

    return keyboard.sendInput(action, linuxKey);
  }

  function bootGame(
    absoluteRomPath: string,
    sessionId: string,
    bootOptions: BootOptions = {},
  ): void {
    const runtimeId = bootOptions.runtimeId || "mesen";
    const runtime = getRuntimeDefinition(runtimeId);
    if (!runtime) {
      throw new Error(`Unsupported runtime: ${runtimeId}`);
    }

    // Validate the replacement before interrupting a healthy active session.
    // Launchers repeat these checks immediately before spawn to retain their
    // standalone safety boundary and reduce filesystem TOCTOU exposure.
    if (runtime.kind === "libretro") {
      validateGameArtifact(absoluteRomPath, {
        fileLabel: "Game artifact",
        runtimeId,
      });
    } else {
      validateNativeGameLaunch({
        fileExists,
        launchManifestId: absoluteRomPath,
        runtime,
      });
    }

    cleanupActiveSession(activeSessionId);
    lastLaunchFailure = null;

    const launch =
      runtime.kind === "libretro"
        ? launchLibretroGame({
            absoluteRomPath,
            isCloudRom: bootOptions.isCloudRom,
            runtime,
            runtimeId,
            sessionId,
            spawnProcess,
          })
        : launchNativeGame({
            privateExecution: options.privateExecution,
            fileExists,
            launchManifestId: absoluteRomPath,
            runtime,
            sessionId,
            spawnProcess,
          });

    activeSessionId = sessionId;
    activeRuntimeId = runtimeId;
    activeCloudRomPath = launch.activeCloudRomPath;
    retroarchProcess = launch.child;
    bindGameProcessLifecycle(retroarchProcess, sessionId, launch.label, runtimeId);

    cameraStartTimer = setTimeout(() => {
      cameraStartTimer = null;
      if (activeSessionId !== sessionId || !retroarchProcess) return;
      cameraProcess = launchCameraBridge({
        privateExecution: options.privateExecution,
        cameraPath,
        cameraPeerStatePath,
        cameraTelemetryStatePath,
        engineToken,
        iceServers: bootOptions.iceServers,
        sessionId,
        spawnProcess,
        streamProfile: bootOptions.streamProfile,
      });

      bindCameraProcessLifecycle(cameraProcess, sessionId, runtimeId);
    }, 1000);
  }

  function restartStream(
    sessionId: string,
    restartOptions: RestartStreamOptions = {},
  ): void {
    if (!activeSessionId || activeSessionId !== sessionId || !retroarchProcess) {
      throw new Error("No active game session is available for stream restart.");
    }

    const runtimeId = activeRuntimeId || "mesen";

    options.privateExecution?.invalidate();
    if (cameraStartTimer) {
      clearTimeout(cameraStartTimer);
      cameraStartTimer = null;
    }

    if (cameraProcess) {
      const oldCameraProcess = cameraProcess;
      cameraProcess = null;
      oldCameraProcess.kill();
    }

    cameraProcess = launchCameraBridge({
      privateExecution: options.privateExecution,
      cameraPath,
      cameraPeerStatePath,
      cameraTelemetryStatePath,
      engineToken,
      iceServers: restartOptions.iceServers,
      sessionId,
      spawnProcess,
      streamProfile: restartOptions.streamProfile,
    });
    bindCameraProcessLifecycle(cameraProcess, sessionId, runtimeId);
  }

  function getActiveSessionId(): string | null {
    return activeSessionId;
  }

  function getRuntimeState(): RuntimeState {
    return {
      activeCloudRomPath,
      activeSessionId,
      cameraProcess,
      pulseAudioProcess,
      retroarchProcess,
      virtualDisplayProcess,
      gamepads: gamepads.getState(),
      keyboard: keyboard.getState(),
      cameraPeerStatePath,
      cameraTelemetryStatePath,
      lastLaunchFailure,
    };
  }

  function shutdown(): void {
    cleanupActiveSession();
    gamepads.stop();
    keyboard.stop();

    if (pulseAudioProcess) {
      pulseAudioProcess.kill();
      pulseAudioProcess = null;
    }
    if (virtualDisplayProcess) {
      virtualDisplayProcess.kill();
      virtualDisplayProcess = null;
    }
  }

  return {
    bootGame,
    cleanupActiveSession,
    getActiveSessionId,
    getRuntimeState,
    restartStream,
    sendInput,
    shutdown,
    startVirtualDisplay,
  };
}
