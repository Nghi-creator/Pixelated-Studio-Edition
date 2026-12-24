export function scheduleHealthy(arrival, previousServiceEnd) {
  return { due: arrival, serviceEnd: previousServiceEnd };
}
