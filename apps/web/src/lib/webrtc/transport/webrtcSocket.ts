import { io } from "socket.io-client";
import { getCompanionAccessToken } from "../../engine/engineAuth";
import { getEngineClientId } from "../../engine/engineClient";
import { getEngineUrl } from "../../engine/engineConfig";

export type EngineSocket = ReturnType<typeof io>;

export function createEngineSocket(engineToken: string, isolatedResearchRelay = false) {
  const companionAccessToken = getCompanionAccessToken(engineToken);
  const engineClientId = getEngineClientId();
  const socket = io(getEngineUrl(), {
    autoConnect: false,
    // Relay trials only delay video UDP, not the control channel. Avoid
    // rebooting a measured session on reconnect. Keep the negotiated transport.
    ...(isolatedResearchRelay ? {reconnection:false} : {}),
    query: companionAccessToken
      ? {
          companionToken: companionAccessToken,
          pixelatedClientId: engineClientId,
        }
      : undefined,
  });

  socket.auth = companionAccessToken
    ? { clientId: engineClientId }
    : { clientId: engineClientId, token: engineToken };

  return socket;
}

