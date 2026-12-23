/** Raw browser assets and the protected telemetry route use the same closed mode gate. */
function supportsRawObservation(mode) {
  return typeof mode === 'string' && (
    mode === 'n11-raw-observation' ||
    /^engineering-n11-(?:resource-)?condition-(no_injected_fault|owned_identity_delay|owned_cpu_pressure)$/.test(mode)
  );
}
module.exports = {supportsRawObservation};
