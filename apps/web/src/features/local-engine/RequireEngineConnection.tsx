import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useEngineConnectionStatus } from "../../hooks/engine/useEngineConnectionStatus";

import { isResumableResearchRoute, shouldRetainResearchRoute } from "../../lib/engine/engineConnectionMonitorPolicy";

export function RequireEngineConnection() {
  const location = useLocation();
  const connectionStatus = useEngineConnectionStatus();

  const [admittedLocationKey, setAdmittedLocationKey] = useState<string | null>(null);
  const isResearchRoute = isResumableResearchRoute(location.pathname);
  const nextAdmission = connectionStatus === "online" && isResearchRoute
    ? location.key
    : connectionStatus === "rejected" || connectionStatus === "unpaired" || !isResearchRoute || admittedLocationKey !== location.key
      ? null
      : admittedLocationKey;
  if (nextAdmission !== admittedLocationKey) setAdmittedLocationKey(nextAdmission);

  // Preserve the player/export or setup/sweep while connection health is transient.
  // The research controller still validates captures, and all engine requests
  // still require credentials. Rejected and missing credentials redirect.
  if (shouldRetainResearchRoute(connectionStatus, nextAdmission, location.key, location.pathname)) {
    return <Outlet />;
  }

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
