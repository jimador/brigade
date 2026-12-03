import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'


// Stands in for the engine's environment and notes every variable the plugin sets.
function envSets(on: On) {
  const seen: Record<string, string | undefined> = {}
  on('env.set', async ($$, e) => {
    seen[e.name] = e.value
    return { value: {} }
  })
  return seen
}

// The case with `{ options: { station: 'code' } }` arrives with the manifest's userConfig.station
// field: the kit hands a plugin only the options its manifest declares.

// Starts the session. The kit has no engine beneath session.start, so its bottom hook throws.
async function start($: Engine) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true }).catch(err => expect(String(err)).toMatch(/no implementation for session\.start/))
}

test('with no station picked in /config, only the manifest default can be set', async ($, on) => {
  mock.clock(on)
  const seen = envSets(on)
  await start($)
  // Before the manifest declares userConfig.station there is no option at all; once it does,
  // an unset option falls back to its default, `code`.
  // The station features also say the module watches jobs; that variable is not a station.
  delete seen.BRIGADE_JOB_WATCHER
  expect(Object.keys(seen).length === 0 || (Object.keys(seen).length === 1 && seen.BRIGADE_USER_STATION === 'code')).toBe(true)
})
