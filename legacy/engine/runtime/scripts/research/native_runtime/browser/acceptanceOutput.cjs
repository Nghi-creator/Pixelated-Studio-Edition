/** Shared relay/host framing policy; lifecycle validation stays with the consumer. */
const readline = require('node:readline');
const {physicalChallengeSelection} = require('../../observations/protocols/physicalChallengeModes.cjs');
const PREFIX = 'N10_ACCEPTANCE ';

function parseAcceptanceLine(line, mode) {
  let event;
  if (line.length > 65536) {
    const recipe = physicalChallengeSelection(mode);
    if (recipe && Buffer.byteLength(line, 'utf8') <= 256 * 1024 && line.startsWith(PREFIX)) {
      try {
        event = JSON.parse(line.slice(PREFIX.length));
        const transcript = event?.transcript;
        if (!(event?.kind === 'n11_challenge_command_transcript' && event.live_authority === false &&
          transcript?.schema_version === 'n11-challenge-command-transcript-v1' && transcript.recipe === recipe &&
          Array.isArray(transcript.records) && transcript.records.length > 0 && transcript.records.length <= 32)) event = null;
      } catch { event = null; }
    }
    if (!event) throw new Error('acceptance output line budget');
  }
  return line.startsWith(PREFIX) ? event ?? JSON.parse(line.slice(PREFIX.length)) : null;
}

async function readAcceptanceOutput(input, mode, retain) {
  for await (const line of readline.createInterface({input})) {
    const event = parseAcceptanceLine(line, mode);
    if (event !== null) retain(event);
  }
}

module.exports = {parseAcceptanceLine, readAcceptanceOutput};
