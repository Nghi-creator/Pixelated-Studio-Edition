import fs from "fs";
import http from "http";
import https from "https";
import { type Socket } from "net";
import { createCompanionCertificate } from "./certificate";
import { proxyWebSocket } from "./engine/proxy";
import {
  resetCompanionSecurityState,
  revokeCompanionInvite,
  updateCompanionInvite,
} from "./invite/inviteState";
import { handleCompanionRequest } from "./requestRouter";
import type {
  CompanionRequestOptions,
  CompanionServerOptions,
  CompanionServerResult,
} from "./types";

export type {
  CompanionServerOptions,
  CompanionServerResult,
  RuntimeSwitchResult,
} from "./types";

export { getCompanionStatusPage } from "./statusPage";
export { canProxyCompanionRequest, shouldProxy } from "./engine/proxy";
export {
  companionSecretsEqual,
  consumeCompanionRequestLimit,
  matchesCompanionRequestPath,
} from "./httpUtils";
export { canUseRuntimeSwitchToken } from "./engine/runtimeSwitchRoutes";
export {
  createCompanionLaunchTicket,
  getCompanionInviteStatus,
  hasValidCompanionLaunchTicket,
  recordCompanionInviteFailure,
  redeemCompanionLaunchTicket,
  revokeCompanionInvite,
  updateCompanionInvite,
} from "./invite/inviteState";

let companionServer: https.Server | null = null;
let companionHttpServer: http.Server | null = null;

export const COMPANION_SERVER_LIMITS = Object.freeze({
  headersTimeoutMs: 10_000,
  keepAliveTimeoutMs: 5_000,
  maxConnections: 128,
  maxConnectionsPerAddress: 16,
  maxHeadersCount: 100,
  maxRequestsPerSocket: 100,
  requestTimeoutMs: 120_000,
  tlsHandshakeTimeoutMs: 10_000,
});

export function getCompanionListenHost(exposureMode: "local" | "lan") {
  return exposureMode === "lan" ? "0.0.0.0" : "127.0.0.1";
}

export function hardenCompanionServer(server: http.Server | https.Server) {
  server.headersTimeout = COMPANION_SERVER_LIMITS.headersTimeoutMs;
  server.keepAliveTimeout = COMPANION_SERVER_LIMITS.keepAliveTimeoutMs;
  server.maxConnections = COMPANION_SERVER_LIMITS.maxConnections;
  server.maxHeadersCount = COMPANION_SERVER_LIMITS.maxHeadersCount;
  server.maxRequestsPerSocket = COMPANION_SERVER_LIMITS.maxRequestsPerSocket;
  server.requestTimeout = COMPANION_SERVER_LIMITS.requestTimeoutMs;

  const connectionsByAddress = new Map<string, number>();
  server.on("connection", (socket) => {
    const address = socket.remoteAddress || "unknown";
    const connectionCount = (connectionsByAddress.get(address) || 0) + 1;
    connectionsByAddress.set(address, connectionCount);

    socket.once("close", () => {
      const remaining = (connectionsByAddress.get(address) || 1) - 1;
      if (remaining > 0) {
        connectionsByAddress.set(address, remaining);
      } else {
        connectionsByAddress.delete(address);
      }
    });

    if (connectionCount > COMPANION_SERVER_LIMITS.maxConnectionsPerAddress) {
      socket.destroy();
    }
  });
}

export async function startCompanionServer({
  certDir,
  engineToken,
  exposureMode,
  inviteCode,
  inviteExpiresAt,
  lanAddresses,
  launchAllowedOrigins,
  onRuntimeSwitch,
  onResearchStart,
  port,
  preserveSecurityState = false,
}: CompanionServerOptions) {
  stopCompanionServer({ preserveSecurityState });
  if (inviteCode && inviteExpiresAt) {
    updateCompanionInvite(inviteCode, inviteExpiresAt);
  } else {
    revokeCompanionInvite();
  }

  const { certPath, keyPath } = await createCompanionCertificate(certDir, lanAddresses);
  const requestOptions: CompanionRequestOptions = {
    engineToken,
    launchAllowedOrigins,
    onRuntimeSwitch,
    onResearchStart,
  };
  const server = https.createServer(
    {
      cert: fs.readFileSync(certPath),
      handshakeTimeout: COMPANION_SERVER_LIMITS.tlsHandshakeTimeoutMs,
      key: fs.readFileSync(keyPath),
    },
    (req, res) => {
      void handleCompanionRequest(req, res, requestOptions);
    },
  );
  const httpServer = http.createServer((req, res) => {
    void handleCompanionRequest(req, res, requestOptions);
  });
  hardenCompanionServer(server);
  hardenCompanionServer(httpServer);

  server.on("upgrade", (req, socket, head) =>
    proxyWebSocket(req, socket as Socket, head, engineToken),
  );

  return new Promise<CompanionServerResult>((resolve, reject) => {
    let httpReady = false;
    let httpsReady = false;
    const httpPort = port + 1;

    const maybeResolve = () => {
      if (!httpReady || !httpsReady) return;
      companionServer = server;
      companionHttpServer = httpServer;
      resolve({
        certPath,
        httpPort,
        keyPath,
        port,
      });
    };

    const handleListenError = (err: Error) => {
      server.close();
      httpServer.close();
      reject(err);
    };

    server.once("error", handleListenError);
    httpServer.once("error", handleListenError);
    httpServer.listen(httpPort, "127.0.0.1", () => {
      httpServer.off("error", handleListenError);
      httpReady = true;
      maybeResolve();
    });
    server.listen(port, getCompanionListenHost(exposureMode), () => {
      server.off("error", handleListenError);
      httpsReady = true;
      maybeResolve();
    });
  });
}

export function stopCompanionServer(options: { preserveSecurityState?: boolean } = {}) {
  if (companionServer) {
    companionServer.close();
    companionServer = null;
  }
  if (companionHttpServer) {
    companionHttpServer.close();
    companionHttpServer = null;
  }
  if (!options.preserveSecurityState) {
    resetCompanionSecurityState();
  }
}
