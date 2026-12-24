export function scheduleVariable(arrival, epoch, previousServiceEnd) {
  return { due: arrival + 80 + 40 * Math.sin(2 * Math.PI * (arrival - epoch) / 175), serviceEnd: previousServiceEnd };
}
