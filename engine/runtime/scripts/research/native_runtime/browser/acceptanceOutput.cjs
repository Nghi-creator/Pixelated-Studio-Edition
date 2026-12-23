/** Shared bounded relay/host framing policy. */
const readline = require('node:readline');
const PREFIX = 'N10_ACCEPTANCE ';

function parseAcceptanceLine(line) {
  if (line.length > 65536) throw new Error('acceptance output line budget');
  return line.startsWith(PREFIX) ? JSON.parse(line.slice(PREFIX.length)) : null;
}

async function readAcceptanceOutput(input, retain) {
  for await (const line of readline.createInterface({input})) {
    const event = parseAcceptanceLine(line);
    if (event !== null) retain(event);
  }
}
module.exports = {parseAcceptanceLine, readAcceptanceOutput};
