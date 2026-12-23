export function shouldClearEnginePairingAfterProbe(status: number) {
  return status === 401 || status === 403;
}

// A single transient health probe must not destroy an admitted research run.
// These statuses never admit a new run or retain one after access is rejected.
export function shouldRetainResearchPlayer(
  status: string,
  admittedLocationKey: string | null,
  locationKey: string,
  pathname: string,
) {
  return /^\/research\/play\/[^/]+$/.test(pathname) &&
    admittedLocationKey === locationKey &&
    (status === "offline" || status === "checking");
}
