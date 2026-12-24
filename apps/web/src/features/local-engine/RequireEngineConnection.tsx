import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useEngineConnectionStatus } from "../../hooks/engine/useEngineConnectionStatus";

import { isPreparingResearchCase } from "../research-mode/run/nativeResearchDestination";
import { shouldRetainResearchPlayer } from "../../lib/engine/engineConnectionMonitorPolicy";

export function RequireEngineConnection() {
  const location = useLocation();
  const connectionStatus = useEngineConnectionStatus();

  const [admittedLocationKey, setAdmittedLocationKey] = useState<string | null>(null);
  const isResearchPlayer = /^\/research\/play\/[^/]+$/.test(location.pathname);
  const nextAdmission = connectionStatus === "online" && isResearchPlayer
    ? location.key
    : connectionStatus === "rejected" || connectionStatus === "unpaired" || !isResearchPlayer || admittedLocationKey !== location.key
      ? null
      : admittedLocationKey;
  if (nextAdmission !== admittedLocationKey) setAdmittedLocationKey(nextAdmission);

  // Preserve the mounted controller and its export when a health poll fails.
  // The controller independently invalidates a real interrupted WebRTC stream.
  // A rejected or missing credential still follows the normal engine guard.
  if (shouldRetainResearchPlayer(connectionStatus, nextAdmission, location.key, location.pathname)) {
    return <Outlet />;
  }

  // A bounded, explicit Start request may need to restart the idle engine.
  // Keep this already-admitted setup mounted, but never on rejected/unpaired credentials.
  if ((connectionStatus === "checking" || connectionStatus === "offline") && isPreparingResearchCase(location.pathname)) return <Outlet />;

  if (connectionStatus === "checking") {
    return (
      <div className="flex min-h-[40vh] items-center justify-center gap-3 text-sm text-gray-300">
        <Loader2 className="h-5 w-5 animate-spin text-synth-primary" />
        Checking the desktop engine connection…
      </div>
    );
  }

  if (connectionStatus !== "online") {
    const returnTo = `${location.pathname}${location.search}`;
    return (
      <Navigate
        replace
        state={{ returnState: location.state }}
        to={`/engine?returnTo=${encodeURIComponent(returnTo)}`}
      />
    );
  }

  return <Outlet />;
}
