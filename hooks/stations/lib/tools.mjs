// Brigade's typed tools, as plain functions. Each one is a read-only view over a script the
// Planner can already run in Bash: the tool runs the same script with the same arguments, so its
// answer is the script's own --json output. The scripts stay the source of truth.

export const TOOLS = Object.freeze([
  {
    name: 'brigade_config',
    description: 'Brigade\'s resolved configuration as JSON, read-only: every setting, the active station and where each value came from (brigade-config resolve --json). With key, one value and its source (brigade-config get <key> --json).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'A dotted key such as tier or busser.keepScratchDays. Leave out for everything.' },
        station: { type: 'string', description: 'Resolve as this station instead of the active one.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'brigade_station',
    description: 'One Brigade station\'s resolved profile as JSON, read-only: its kinds, gates and settings with where each came from (brigade-config station show [id]). Leave id out for the active station.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The station id, such as code or java.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'busser_dry_run',
    description: 'What the Brigade busser would clean up after finished dishes, as JSON (brigade-busser --json). Always a dry run: it never removes anything.',
    inputSchema: {
      type: 'object',
      properties: { dish: { type: 'string', description: 'One dish slug. Leave out for every dish.' } },
      additionalProperties: false,
    },
  },
])

export const TOOL_NAMES = TOOLS.map((tool) => 'mcp__brigade__' + tool.name)

const KEY = /^[A-Za-z0-9_$][A-Za-z0-9_.$-]{0,199}$/
const STATION = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const DISH = /^[a-z0-9][a-z0-9-]{0,99}$/

const optional = (value, pattern, label) => {
  if (value === undefined || value === null || value === '') return { ok: true, value: null }
  if (typeof value !== 'string' || !pattern.test(value)) return { ok: false, error: label + ' is not a valid name' }
  return { ok: true, value }
}

// The argv a tool call runs, or { error } for input the scripts would not take. `root` is the
// plugin folder. Nothing here can reach --apply or any other writing flag.
export function argvFor(tool, input, root) {
  const args = input && typeof input === 'object' ? input : {}
  const config = root + '/scripts/brigade-config'
  if (tool === 'brigade_config') {
    const key = optional(args.key, KEY, 'key')
    const station = optional(args.station, STATION, 'station')
    if (!key.ok) return { error: key.error }
    if (!station.ok) return { error: station.error }
    const tail = station.value ? ['--station', station.value] : []
    return { argv: key.value ? ['node', config, 'get', key.value, '--json', ...tail] : ['node', config, 'resolve', '--json', ...tail] }
  }
  if (tool === 'brigade_station') {
    const id = optional(args.id, STATION, 'id')
    if (!id.ok) return { error: id.error }
    return { argv: ['node', config, 'station', 'show', ...(id.value ? [id.value] : [])] }
  }
  if (tool === 'busser_dry_run') {
    const dish = optional(args.dish, DISH, 'dish')
    if (!dish.ok) return { error: dish.error }
    return { argv: ['node', root + '/scripts/brigade-busser', ...(dish.value ? ['--dish', dish.value] : ['--all']), '--json'] }
  }
  return { error: 'no such Brigade tool: ' + tool }
}

// The tool's answer from the script's run: its output on success, its error otherwise.
export function answerOf(tool, run) {
  if (run && run.exitCode === 0) return { result: run.stdout }
  const why = run ? String(run.stderr || run.stdout || '').trim().split('\n')[0] : 'it did not run'
  return { deny: tool + ' failed (exit ' + (run ? run.exitCode : 'none') + '): ' + why }
}
