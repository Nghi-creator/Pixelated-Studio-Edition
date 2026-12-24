export function scheduleFixed(arrival, previousServiceEnd) {
  return { due: arrival + 80, serviceEnd: previousServiceEnd };
}
