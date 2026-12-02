// The active station's guide, added to the brigade skill's text when the skill loads. The code
// station never gets one, so its text stays exactly as it was.

export const GUIDE_HEADING = '## Active station guide'

// brigade-config prints a comment line naming each guidance file it stacked. The Planner needs
// the words, not where they live, so those lines go.
export function guidanceText(printed) {
  return String(printed ?? '')
    .split('\n')
    .filter((line) => !/^<!-- brigade station guidance: .* -->$/.test(line.trim()))
    .join('\n')
    .trim()
}

// The skill's text with the guide after it, or the text untouched when there is nothing to add.
export function withStationGuide(text, station, guidance) {
  const body = guidanceText(guidance)
  if (typeof text !== 'string' || !station || station === 'code' || body === '') return text
  return text + '\n\n' + GUIDE_HEADING + '\n\n' +
    'This repo works in the `' + station + '` station. Its guidance follows, as `brigade-config station guidance ' + station + '` prints it, so you need not read it again for this station. A dish or item that names another station still reads that one\'s guidance.\n\n' +
    body + '\n'
}
