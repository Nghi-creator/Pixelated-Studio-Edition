import type { CertificatePaths } from "./certificate";

export type RuntimeKind = "libretro" | "native_linux";

export type RuntimeSwitchResult =
  | {
      runtimeKind: RuntimeKind;
      status: "restarting";
    }
  | {
      runtimeKind: RuntimeKind;
      status: "unchanged";
    }
  | {
      activeClientCount?: number;
      activeSessionCount?: number;
      code: string;
      error: string;
      status?: "blocked";
    };

export type RuntimeSwitchHandler = (
  runtimeKind: RuntimeKind,
) => Promise<RuntimeSwitchResult> | RuntimeSwitchResult;

export type ResearchMode = "visible"|"background";
export type CalibrationSlot = {batchId:string;sweep:number};
export type ResearchStatus = {state:"running"|"saved"|"failed";folder?:string;condition?:string;runHash?:string;sessionHash?:string;calibration?:CalibrationSlot};
export type ResearchStartHandler = ((request: {game:string;condition:string;mode:ResearchMode;repeat:number;calibration?:CalibrationSlot}) => Promise<{launchUrl:string}|{preparing:true}|{backgroundRunId:string}>) & {status?:(id:string)=>ResearchStatus|undefined};

export type CompanionRequestOptions = {
  engineToken: string;
  launchAllowedOrigins: string[];
  onRuntimeSwitch?: RuntimeSwitchHandler;
  onResearchStart?: ResearchStartHandler;
};

export type CompanionServerOptions = CompanionRequestOptions & {
  certDir: string;
  exposureMode: "local" | "lan";
  inviteCode?: string;
  inviteExpiresAt?: number;
  lanAddresses: string[];
  port: number;
  preserveSecurityState?: boolean;
};

export type CompanionServerResult = CertificatePaths & {
  httpPort: number;
  port: number;
};
