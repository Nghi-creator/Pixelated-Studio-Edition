import protocol from "../../config/protocol.json" with { type: "json" };

// Older 12-input qualification archives remain inspectable. A new receipt
// must pass the complete current producer/consumer scoring-input contract.
export function scoringInputs({ requireGameRss = false } = {}) {
  return protocol.scoringInputs.filter(input =>
    requireGameRss || input.featureName !== "host.game_rss_mib");
}

export function scoringCsvFields(source, options) {
  return scoringInputs(options).filter(input => input.source === source).map(input => input.csvField);
}
