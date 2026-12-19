// Decides what a fleet inventory, a `requires` object and a placement value may say. Pure ESM,
// no imports, never throws: each validator returns a list of problem strings, or a result
// object, and leaves reading files to its caller. Station profiles, plan items and the matcher
// all import these three validators so the whole fleet feature shares one vocabulary.
//
// The inventory states permission, never hardware. Facts a probe can measure (cores, total RAM,
// GPU model, VRAM size) have no field here, so typing them in by hand fails as an unknown field.
//
// Problem strings read `<where>.<path> <message>`, for example `fleet.machines[mac1].ssh is required`.

export const OPERATIONS = ['cook', 'job', 'verify']
export const PLACEMENT_MODES = ['local', 'prefer-fleet', 'fleet']
// 'fleet:<name>' pins one machine; <name> has to look like this.
export const MACHINE_NAME = /^[a-z][a-z0-9-]{0,62}$/

const OSES = ['linux', 'macos', 'windows']
const AGENTS = ['claude', 'codex']
const BACKENDS = ['cuda', 'metal']
const RUNNERS = ['native', 'wsl2']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isPos = (v) => isNum(v) && v > 0
const isWhole = (v, min = 1) => Number.isInteger(v) && v >= min
const strList = (v) => Array.isArray(v) && v.every(isStr)

// Turns a placement value into { mode, host }, or { error } when it is not one. host is null
// unless the value is 'fleet:<name>'. A caller that cannot pin (a station default) passes
// allowPin: false.
export function parsePlacement(value, { allowPin = true } = {}) {
  if (typeof value !== 'string') return { error: 'placement must be a string' }
  if (PLACEMENT_MODES.includes(value)) return { mode: value, host: null }
  if (value.startsWith('fleet:')) {
    const name = value.slice('fleet:'.length)
    if (!MACHINE_NAME.test(name)) return { error: `placement ${value} does not name a machine` }
    if (!allowPin) return { error: `placement ${value} cannot pin a machine here` }
    return { mode: 'fleet', host: name }
  }
  return { error: `placement ${value} is not one of ${PLACEMENT_MODES.join(', ')} or fleet:<name>` }
}

// Reports keys of `obj` that are not in `known`, one problem each.
function unknownKeys(obj, known, where, out) {
  for (const k of Object.keys(obj)) if (!known.includes(k)) out.push(`${where}.${k} is not a known field`)
}

// Checks what a plan item or station profile asks of a machine. Absent or empty is valid.
export function requiresProblems(requires, where = 'requires') {
  if (requires === undefined) return []
  if (!isObj(requires)) return [`${where} must be a mapping`]
  const out = []
  const known = ['executionOS', 'agent', 'account', 'tools', 'labels', 'cpu', 'ramGiB', 'scratchGiB',
    'wallMinutes', 'display', 'gpu']
  unknownKeys(requires, known, where, out)
  const r = requires
  if ('executionOS' in r && !(Array.isArray(r.executionOS) && r.executionOS.length > 0 &&
      r.executionOS.every((o) => OSES.includes(o)))) {
    out.push(`${where}.executionOS must be a non-empty list of ${OSES.join(', ')}`)
  }
  if ('agent' in r && !AGENTS.includes(r.agent)) out.push(`${where}.agent must be one of ${AGENTS.join(', ')}`)
  if ('account' in r && !isStr(r.account)) out.push(`${where}.account must be a non-empty string`)
  for (const k of ['tools', 'labels']) {
    if (k in r && !strList(r[k])) out.push(`${where}.${k} must be a list of non-empty strings`)
  }
  for (const k of ['cpu', 'ramGiB', 'scratchGiB']) {
    if (k in r && !isPos(r[k])) out.push(`${where}.${k} must be a positive number`)
  }
  if ('wallMinutes' in r && !isWhole(r.wallMinutes)) out.push(`${where}.wallMinutes must be a whole number above 0`)
  if ('display' in r && r.display !== true) out.push(`${where}.display must be true`)
  if ('gpu' in r) {
    const g = r.gpu
    if (!isObj(g)) out.push(`${where}.gpu must be a mapping`)
    else {
      unknownKeys(g, ['backend', 'count', 'minFreeVramMiB'], `${where}.gpu`, out)
      if (!BACKENDS.includes(g.backend)) out.push(`${where}.gpu.backend must be one of ${BACKENDS.join(', ')}`)
      if (!isWhole(g.count)) out.push(`${where}.gpu.count must be a whole number of 1 or more`)
      if ('minFreeVramMiB' in g && !isWhole(g.minFreeVramMiB)) {
        out.push(`${where}.gpu.minFreeVramMiB must be a whole number above 0`)
      }
    }
  }
  return out
}

function listOf(allowed) {
  return (v) => Array.isArray(v) && v.every((x) => allowed.includes(x))
}

function machineProblems(m, where, defaults, out) {
  if (!isObj(m)) { out.push(`${where} must be a mapping`); return }
  unknownKeys(m, ['ssh', 'enabled', 'environment', 'limits', 'gpus', 'labels', 'allowRepos', 'allowAgents',
    'accounts'], where, out)
  if (!isStr(m.ssh)) out.push(`${where}.ssh is required and must be a non-empty string`)
  if ('enabled' in m && typeof m.enabled !== 'boolean') out.push(`${where}.enabled must be true or false`)
  const env = m.environment
  if (!isObj(env)) out.push(`${where}.environment is required and must be a mapping`)
  else {
    unknownKeys(env, ['hostOS', 'runner', 'distro', 'shell'], `${where}.environment`, out)
    if (!OSES.includes(env.hostOS)) out.push(`${where}.environment.hostOS must be one of ${OSES.join(', ')}`)
    if (!RUNNERS.includes(env.runner)) out.push(`${where}.environment.runner must be one of ${RUNNERS.join(', ')}`)
    else if (env.runner === 'wsl2' && env.hostOS !== 'windows') {
      out.push(`${where}.environment.runner wsl2 requires hostOS windows`)
    }
    for (const k of ['distro', 'shell']) {
      if (k in env && !isStr(env[k])) out.push(`${where}.environment.${k} must be a non-empty string`)
    }
  }
  if ('limits' in m) {
    const l = m.limits
    if (!isObj(l)) out.push(`${where}.limits must be a mapping`)
    else {
      unknownKeys(l, ['slots', 'cpu', 'ramGiB', 'diskGiB', 'maxVramMiB'], `${where}.limits`, out)
      if ('slots' in l && !isWhole(l.slots)) out.push(`${where}.limits.slots must be a whole number of 1 or more`)
      if ('maxVramMiB' in l && !isWhole(l.maxVramMiB)) out.push(`${where}.limits.maxVramMiB must be a whole number above 0`)
      for (const k of ['cpu', 'ramGiB', 'diskGiB']) {
        if (k in l && !isPos(l[k])) out.push(`${where}.limits.${k} must be a positive number`)
      }
    }
  }
  if ('gpus' in m) {
    if (!Array.isArray(m.gpus)) out.push(`${where}.gpus must be a list`)
    else m.gpus.forEach((g, i) => {
      const w = `${where}.gpus[${i}]`
      if (!isObj(g)) { out.push(`${w} must be a mapping`); return }
      unknownKeys(g, ['id', 'backend', 'mode'], w, out)
      if (!isStr(g.id)) out.push(`${w}.id must be a non-empty string`)
      if (!BACKENDS.includes(g.backend)) out.push(`${w}.backend must be one of ${BACKENDS.join(', ')}`)
      if ('mode' in g && g.mode !== 'exclusive') out.push(`${w}.mode must be exclusive`)
    })
  }
  if ('labels' in m && !strList(m.labels)) out.push(`${where}.labels must be a list of non-empty strings`)
  if ('allowRepos' in m) {
    if (!strList(m.allowRepos)) out.push(`${where}.allowRepos must be a list of non-empty strings`)
    else for (const r of m.allowRepos) {
      if (!(defaults.allowRepos || []).includes(r)) out.push(`${where}.allowRepos ${r} is not in defaults.allowRepos (a machine narrows only)`)
    }
  }
  if ('allowAgents' in m) {
    if (!listOf(AGENTS)(m.allowAgents)) out.push(`${where}.allowAgents must be a list of ${AGENTS.join(', ')}`)
    else for (const a of m.allowAgents) {
      if (!(defaults.allowAgents || []).includes(a)) out.push(`${where}.allowAgents ${a} is not in defaults.allowAgents (a machine narrows only)`)
    }
  }
  if ('accounts' in m) {
    if (!isObj(m.accounts)) out.push(`${where}.accounts must be a mapping`)
    else {
      unknownKeys(m.accounts, AGENTS, `${where}.accounts`, out)
      for (const [k, v] of Object.entries(m.accounts)) {
        if (AGENTS.includes(k) && !strList(v)) out.push(`${where}.accounts.${k} must be a list of non-empty strings`)
      }
    }
  }
}

// Checks a whole fleet inventory. Every level is closed: a key not listed here is a problem.
export function inventoryProblems(inventory, where = 'fleet') {
  if (!isObj(inventory)) return [`${where} must be a mapping`]
  const out = []
  unknownKeys(inventory, ['version', 'defaults', 'machines'], where, out)
  if (inventory.version !== 1) out.push(`${where}.version must be 1`)
  const defaults = {}
  if ('defaults' in inventory) {
    const d = inventory.defaults
    if (!isObj(d)) out.push(`${where}.defaults must be a mapping`)
    else {
      Object.assign(defaults, d)
      const w = `${where}.defaults`
      unknownKeys(d, ['placement', 'transport', 'protocol', 'allowRepos', 'allowAgents', 'maxWallMinutes',
        'diskReserveGiB', 'probeMaxAgeSeconds'], w, out)
      if ('placement' in d) {
        const p = parsePlacement(d.placement, { allowPin: false })
        if (p.error) out.push(`${w}.placement ${p.error}`)
      }
      if ('transport' in d && !isStr(d.transport)) out.push(`${w}.transport must be a non-empty string`)
      for (const k of ['protocol', 'maxWallMinutes', 'probeMaxAgeSeconds']) {
        if (k in d && !isWhole(d[k])) out.push(`${w}.${k} must be a whole number above 0`)
      }
      if ('diskReserveGiB' in d && !(isNum(d.diskReserveGiB) && d.diskReserveGiB >= 0)) {
        out.push(`${w}.diskReserveGiB must be a number of 0 or more`)
      }
      if ('allowRepos' in d && !strList(d.allowRepos)) out.push(`${w}.allowRepos must be a list of non-empty strings`)
      if ('allowAgents' in d && !listOf(AGENTS)(d.allowAgents)) out.push(`${w}.allowAgents must be a list of ${AGENTS.join(', ')}`)
    }
  }
  const ms = inventory.machines
  if (!isObj(ms) || Object.keys(ms).length === 0) out.push(`${where}.machines is required and needs at least one machine`)
  else {
    for (const [name, m] of Object.entries(ms)) {
      if (!MACHINE_NAME.test(name)) out.push(`${where}.machines[${name}] is not a valid machine name`)
      machineProblems(m, `${where}.machines[${name}]`, defaults, out)
    }
  }
  return out
}
