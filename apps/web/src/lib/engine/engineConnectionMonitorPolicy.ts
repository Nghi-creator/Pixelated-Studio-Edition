export function shouldClearEnginePairingAfterProbe(status: number) {
  return status === 401 || status === 403;
}

// Both the player and setup own research state that cannot be reconstructed
// after an automatic redirect (including the sweep's saved-case checkpoint).
// A transient health probe must not unmount an already admitted route.
export function isResumableResearchRoute(pathname: string) {
  return /^\/research\/play\/[^/]+$/.test(pathname) || /^\/research\/games\/[^/]+\/setup$/.test(pathname);
}

// Never admit a new route or retain one after explicit access rejection.
export function shouldRetainResearchRoute(
  status: string,
  admittedLocationKey: string | null,
  locationKey: string,
  pathname: string,
) {
  return isResumableResearchRoute(pathname) &&
    admittedLocationKey === locationKey &&
    (status === "offline" || status === "checking");
}
