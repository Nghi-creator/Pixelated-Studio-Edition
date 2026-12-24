import crypto from "crypto";
import type { IpcMainEvent } from "electron";
import type { EngineRuntimeKind } from "../runtime/config";
import {
  revokeCompanionInvite,
  startCompanionServer,
  stopCompanionServer,
  updateCompanionInvite,
} from "../companion/server";
import {
  execFileCommand,
  getSafeEnv,
  isSafeDockerImageRef,
  prepareEngineImage,
} from "../docker/client";
import { removeEngineContainerArgs } from "../docker/commands";
import { diagnoseDocker } from "../docker/diagnostics";
import { withDockerStartCapability } from "../docker/recovery";
import { waitForEngineHealth } from "../runtime/health";
import { emitEngineState } from "../runtime/state";
import {
  createCompanionWebLaunchUrl,
  emitCompanionInvite,
} from "./companionLifecycle";
import {
  getEngineHealth as getEngineHealthControl,
  listEngineClients as listEngineClientsControl,
  revokeEngineClient as revokeEngineClientControl,
  stopActiveEngineSession as stopActiveEngineSessionControl,
} from "./controlClient";
import type { EngineControllerDependencies } from "./controllerTypes";
import {
  createEngineControllerState,
  resetEngineControllerState,
} from "./controllerState";
import { emitDockerDiagnostic } from "./diagnosticEvents";
import {
  createEngineLaunchContext,
  createLanInvite,
  type StartEngineOptions,
} from "./launch";
import {
  cancelDockerRecoveryWorkflow,
  runDockerRecovery,
} from "./workflows/recoveryWorkflow";
import { runRuntimeSwitch } from "./workflows/runtimeSwitchWorkflow";
import {
  buildEngineImageWorkflow,
  continueEngineStartup,
  rejectInvalidImage,
} from "./workflows/startupWorkflow";

export type { EngineClientPayload } from "./controllerTypes";

const defaultDependencies: EngineControllerDependencies = {
  diagnoseDocker,
  execFileCommand,
  getSafeEnv,
  getUserDataPath: () => {
    throw new Error("Electron user-data access has not been configured.");
  },
  openPath: async () => {
    throw new Error("Electron path opening has not been configured.");
  },
  prepareEngineImage,
  startCompanionServer,
  stopCompanionServer,
  waitForEngineHealth,
};
const state = createEngineControllerState(defaultDependencies);

export function configureEngineControllerRuntime(
  dependencies: Pick<
    EngineControllerDependencies,
    "getUserDataPath" | "openPath"
  >,
) {
  state.dependencies.getUserDataPath = dependencies.getUserDataPath;
  state.dependencies.openPath = dependencies.openPath;
}

export function resetEngineControllerForTest(
  overrides: Partial<EngineControllerDependencies> = {},
) {
  resetEngineControllerState(state, {
    ...defaultDependencies,
    ...overrides,
  });
}

export function createWebLaunchUrl() {
  if (!state.activeCompanion || !state.engineToken) {
    throw new Error("Start the engine before launching the web app.");
  }
  return createCompanionWebLaunchUrl(state.activeCompanion);
}

export function regenerateLanInvite(event: IpcMainEvent) {
  if (!state.engineToken || !state.activeCompanion) {
    event.reply("engine-companion", {
      enabled: false,
      error: "Start the engine in LAN mode before changing invite codes.",
      urls: [],
    });
    return;
  }

  const { inviteCode, inviteExpiresAt } = createLanInvite();
  updateCompanionInvite(inviteCode, inviteExpiresAt);
  emitCompanionInvite(event, state.activeCompanion, {
    inviteCode,
    inviteExpiresAt,
    inviteRevoked: false,
    inviteStatus: "Invite code regenerated. Previous codes no longer work.",
  });
  event.reply("server-log", "LAN invite code regenerated.");
}

export function revokeLanInvite(event: IpcMainEvent) {
  if (!state.activeCompanion) {
    event.reply("engine-companion", {
      enabled: false,
      error: "Start the engine in LAN mode before revoking invite codes.",
      urls: [],
    });
    return;
  }

  revokeCompanionInvite();
  emitCompanionInvite(event, state.activeCompanion, {
    inviteRevoked: true,
    inviteStatus:
      "Invite code revoked. Regenerate a code before inviting more guests.",
  });
  event.reply("server-log", "LAN invite code revoked.");
}

const getEngineToken = () => state.engineToken;

export async function listEngineClients() {
  return listEngineClientsControl(getEngineToken);
}

async function getEngineHealth() {
  return getEngineHealthControl(getEngineToken);
}

async function stopActiveEngineSession() {
  return stopActiveEngineSessionControl(getEngineToken);
}

export async function revokeEngineClient(clientId: string) {
  return revokeEngineClientControl(getEngineToken, clientId);
}

async function requestEngineRuntimeSwitch(
  event: IpcMainEvent,
  runtimeKind: EngineRuntimeKind,
) {
  return runRuntimeSwitch({
    event,
    getEngineHealth,
    listEngineClients,
    runtimeKind,
    startEngine,
    state,
    stopActiveEngineSession,
  });
}

const researchImageAllowlist = new Set(["pixelated-engine:research-cadence-20261224","pixelated-research:host-frame-production","pixelated-research:capture-pre-encode"]);
let researchSwitchPending = false;
async function requestResearchImageSwitch(event:IpcMainEvent,image:string) {
  if (!researchImageAllowlist.has(image) || state.activeCompanion?.exposureMode!=="local") throw Error("Invalid research runtime");
  if (researchSwitchPending || state.startupInProgress || state.recoveryInProgress) throw Error("Engine preparation is already in progress");
  researchSwitchPending=true;
  try {
    const health=await getEngineHealth();
    if (health.checks?.runtime?.activeSessionId!==null) throw Error("Engine is not confirmed idle");
    const {clients}=await listEngineClients();
    if(clients.some(client=>client.sessionId&&client.socketCount>0))throw Error("An active session prevents research runtime switch");
    const result=await state.dependencies.execFileCommand("docker",["image","inspect","--format","{{.Id}}",image],{env:state.dependencies.getSafeEnv(),timeout:5000});
    if(!/^sha256:[a-f0-9]{64}$/.test(result.stdout.trim()))throw Error("Research image missing");
    // Finish the 202 response before restarting the companion. Pairing token and
    // security state survive. No running game is intentionally stopped.
    setTimeout(()=>{
      try {startEngine(event,{exposureMode:"local",preserveEngineToken:true,preserveCompanionSecurity:true,runtimeKind:"libretro",skipImagePreparation:true},image);}
      finally {researchSwitchPending=false;}
    },100);
  }catch(error){researchSwitchPending=false;throw error;}
}

export function startEngine(
  event: IpcMainEvent,
  options: StartEngineOptions = {},
  researchImage?: string,
) {
  if (state.startupInProgress || state.recoveryInProgress) {
    event.reply("server-log", "Engine initialization is already in progress.");
    return;
  }

  const launchContext = createEngineLaunchContext(options);
  if(researchImage){
    if(!researchImageAllowlist.has(researchImage))throw Error("Invalid research image");
    launchContext.runtimeConfig={...launchContext.runtimeConfig,engineImage:researchImage};
  }
  if (!isSafeDockerImageRef(launchContext.runtimeConfig.engineImage)) {
    rejectInvalidImage(event);
    return;
  }

  emitEngineState(event, "CHECKING_DOCKER");
  event.reply("server-log", "Checking Docker daemon...");
  const safeEnv = state.dependencies.getSafeEnv();
  const attempt = ++state.activeStartupAttempt;
  state.startupInProgress = true;

  if (options.preserveEngineToken !== true || !state.engineToken) {
    state.engineToken = crypto.randomBytes(24).toString("base64url");
  }
  state.dependencies.stopCompanionServer({
    preserveSecurityState: launchContext.preserveCompanionSecurity,
  });
  state.activeCompanion = null;

  void state.dependencies.diagnoseDocker(safeEnv).then((diagnostic) => {
    if (attempt !== state.activeStartupAttempt) return;
    if (diagnostic.code !== "ready") {
      state.startupInProgress = false;
      emitDockerDiagnostic(event, withDockerStartCapability(diagnostic));
      return;
    }
    void continueEngineStartup({
      attempt,
      event,
      launchContext,
      onRuntimeSwitch: requestEngineRuntimeSwitch,
      onResearchImageSwitch: requestResearchImageSwitch,
      safeEnv,
      skipImagePreparation: options.skipImagePreparation === true,
      state,
    });
  });
}

export function buildEngineImageAndResume(
  event: IpcMainEvent,
  options: StartEngineOptions = {},
) {
  if (state.startupInProgress || state.recoveryInProgress) {
    event.reply("server-log", "Engine initialization is already in progress.");
    return;
  }

  const launchContext = createEngineLaunchContext(options);
  if (!isSafeDockerImageRef(launchContext.runtimeConfig.engineImage)) {
    rejectInvalidImage(event);
    return;
  }

  void buildEngineImageWorkflow({
    event,
    launchContext,
    options,
    startEngine,
    state,
  });
}

export function startDockerAndResume(
  event: IpcMainEvent,
  options: StartEngineOptions = {},
) {
  if (state.startupInProgress || state.recoveryInProgress) {
    event.reply("server-log", "Docker startup is already in progress.");
    return;
  }
  void runDockerRecovery({ event, options, startEngine, state });
}

export function cancelDockerRecovery(event: IpcMainEvent) {
  cancelDockerRecoveryWorkflow(state, event);
}

function resetEngineForShutdown() {
  state.activeStartupAttempt += 1;
  state.startupInProgress = false;
  state.recoveryInProgress = false;
}

function stopCompanionForShutdown() {
  const safeEnv = state.dependencies.getSafeEnv();
  state.dependencies.stopCompanionServer();
  state.activeCompanion = null;
  return safeEnv;
}

function removeEngineContainer(safeEnv: NodeJS.ProcessEnv) {
  return state.dependencies.execFileCommand("docker", removeEngineContainerArgs, {
    env: safeEnv,
  });
}

export function stopEngine(event: IpcMainEvent) {
  resetEngineForShutdown();
  emitEngineState(event, "STOPPING");
  event.reply("server-log", "Initiating shutdown sequence...");
  const safeEnv = stopCompanionForShutdown();

  void removeEngineContainer(safeEnv)
    .then(() => {
      event.reply("server-log", "Engine successfully terminated.");
    })
    .catch(() => {
      event.reply(
        "server-log",
        '<span class="text-red-500">Warning: Could not gracefully stop node.</span>',
      );
    })
    .finally(() => {
      emitEngineState(event, "STOPPED");
      event.reply("engine-stopped");
    });
}

export function rotateEngineToken(
  event: IpcMainEvent,
  options: StartEngineOptions = {},
) {
  if (!state.engineToken) {
    event.reply("server-log", "Start the engine before rotating the token.");
    return;
  }

  resetEngineForShutdown();
  emitEngineState(event, "STOPPING", "Rotating pairing token");
  event.reply("server-log", "Rotating host-local pairing token...");
  const safeEnv = stopCompanionForShutdown();

  void removeEngineContainer(safeEnv)
    .catch(() => undefined)
    .finally(() => {
      event.reply("server-log", "Restarting engine with a fresh pairing token.");
      startEngine(event, options);
    });
}

export async function cleanupEngine() {
  resetEngineForShutdown();
  const safeEnv = stopCompanionForShutdown();
  await removeEngineContainer(safeEnv).catch(() => undefined);
}
