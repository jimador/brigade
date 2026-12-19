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
// The agentq protocol a worker has to speak before Brigade sends it anything.
export const PROTOCOL = 2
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
  // A defaults list that failed its own check is null here: that problem is already reported,
  // so the machine is not also compared with it.
  if ('allowRepos' in m) {
    if (!strList(m.allowRepos)) out.push(`${where}.allowRepos must be a list of non-empty strings`)
    else if (defaults.allowRepos !== null) for (const r of m.allowRepos) {
      if (!(defaults.allowRepos || []).includes(r)) out.push(`${where}.allowRepos ${r} is not in defaults.allowRepos (a machine narrows only)`)
    }
  }
  if ('allowAgents' in m) {
    if (!listOf(AGENTS)(m.allowAgents)) out.push(`${where}.allowAgents must be a list of ${AGENTS.join(', ')}`)
    else if (defaults.allowAgents !== null) for (const a of m.allowAgents) {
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
  // The lists a machine may narrow: a good list, or null for one that failed its check.
  const defaults = {}
  if ('defaults' in inventory) {
    const d = inventory.defaults
    if (!isObj(d)) out.push(`${where}.defaults must be a mapping`)
    else {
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
      if ('allowRepos' in d) {
        if (strList(d.allowRepos)) defaults.allowRepos = d.allowRepos
        else {
          defaults.allowRepos = null
          out.push(`${w}.allowRepos must be a list of non-empty strings`)
        }
      }
      if ('allowAgents' in d) {
        if (listOf(AGENTS)(d.allowAgents)) defaults.allowAgents = d.allowAgents
        else {
          defaults.allowAgents = null
          out.push(`${w}.allowAgents must be a list of ${AGENTS.join(', ')}`)
        }
      }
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

// ---- Matching ----------------------------------------------------------------------------
//
// Probe facts for one machine are written by the probe, never typed by hand:
// { host, probedAt, protocol, operations, executionOS, hostOS, slots, cpu, ramGiB, freeDiskGiB,
//   agents: { claude: { accounts }, codex: { accounts } }, tools, display,
//   gpus: [{ id, backend, totalVramMiB, freeVramMiB, computeOk }] }

// Why a machine was dropped. A machine reports the first reason that fails, in this order.
export const REFUSALS = ['unknown-host', 'disabled', 'repo-not-allowed', 'agent-not-allowed',
  'no-facts', 'stale-facts', 'drift', 'protocol', 'operation', 'os', 'agent', 'account',
  'tools', 'labels', 'display', 'gpu', 'wall', 'capacity']

// What a machine can really give: the smaller of the inventory cap and the probed number, the
// probed number alone when there is no cap, and null for anything the probe did not report.
export function effectiveCapacity(machine, facts) {
  const limits = (machine && machine.limits) || {}
  const pick = (cap, probed) => {
    if (!isNum(probed)) return null
    return isNum(cap) ? Math.min(cap, probed) : probed
  }
  const f = facts || {}
  return {
    slots: pick(limits.slots, f.slots),
    cpu: pick(limits.cpu, f.cpu),
    ramGiB: pick(limits.ramGiB, f.ramGiB),
    diskGiB: pick(limits.diskGiB, f.freeDiskGiB),
  }
}

// Whether a worker's probe facts say it can take an operation, as { refusal, problem }, or null
// when it can. Placement and submit both go through here, so they never disagree.
function capability(facts, operation) {
  if (!isObj(facts) || facts.protocol !== PROTOCOL) {
    return { refusal: 'protocol', problem: `worker does not speak protocol ${PROTOCOL}` }
  }
  if (!OPERATIONS.includes(operation)) return { refusal: 'operation', problem: `unknown operation ${operation}` }
  // A worker that predates the operations list only cooks.
  const ops = Array.isArray(facts.operations) ? facts.operations : ['cook']
  return ops.includes(operation) ? null : { refusal: 'operation', problem: `worker does not advertise ${operation}` }
}

// Whether a worker's probe facts say it can take this operation. Returns a list of problems.
export function workerCapabilityProblems(facts, operation = 'cook') {
  const c = capability(facts, operation)
  return c ? [c.problem] : []
}

// Returns the first refusal a set of facts earns against `requires`, or null when they meet it.
// `labels` are the inventory labels of the machine (empty for the controller). `limits` carries
// what the inventory allows on top of the probe: `accounts`, the accounts listed for the requested
// agent, and `maxWallMinutes`. The controller has no inventory entry, so it passes nothing.
function requiresFailure(facts, caps, labels, requires, limits = {}) {
  const r = requires || {}
  if (r.executionOS && !r.executionOS.includes(facts.executionOS)) return 'os'
  if (r.agent && !(facts.agents && isObj(facts.agents[r.agent]))) return 'agent'
  if (r.account) {
    // The probe says the account is there; the inventory, when it lists accounts for this
    // agent, says whether it may be used.
    const accounts = facts.agents && facts.agents[r.agent] && facts.agents[r.agent].accounts
    if (!(Array.isArray(accounts) && accounts.includes(r.account))) return 'account'
    if (Array.isArray(limits.accounts) && !limits.accounts.includes(r.account)) return 'account'
  }
  if (r.tools && !r.tools.every((t) => (facts.tools || []).includes(t))) return 'tools'
  if (r.labels && !r.labels.every((l) => labels.includes(l))) return 'labels'
  if (r.display && facts.display !== true) return 'display'
  if (r.gpu) {
    const good = (facts.gpus || []).filter((g) => g.backend === r.gpu.backend && g.computeOk === true &&
      (r.gpu.minFreeVramMiB === undefined || (isNum(g.freeVramMiB) && g.freeVramMiB >= r.gpu.minFreeVramMiB)))
    if (good.length < r.gpu.count) return 'gpu'
  }
  if (r.wallMinutes !== undefined && isNum(limits.maxWallMinutes) && r.wallMinutes > limits.maxWallMinutes) return 'wall'
  const need = [['cpu', r.cpu], ['ramGiB', r.ramGiB], ['diskGiB', r.scratchGiB]]
  for (const [dim, want] of need) {
    if (want !== undefined && !(caps[dim] !== null && caps[dim] >= want)) return 'capacity'
  }
  return null
}

// Why one inventory machine cannot take the operation, or null when it can. Checks run in
// REFUSALS order so the first failing reason is the one reported.
function machineRefusal(inv, name, ctx) {
  const m = inv.machines && inv.machines[name]
  if (!m) return 'unknown-host'
  const d = inv.defaults || {}
  const { requires, operation, repo, now } = ctx
  if (m.enabled === false) return 'disabled'
  if (!(m.allowRepos || d.allowRepos || []).includes(repo)) return 'repo-not-allowed'
  if (requires.agent && !(m.allowAgents || d.allowAgents || []).includes(requires.agent)) return 'agent-not-allowed'
  const f = ctx.facts && ctx.facts[name]
  if (!isObj(f)) return 'no-facts'
  const age = now - Date.parse(f.probedAt)
  if (!Number.isFinite(age) || age > (d.probeMaxAgeSeconds ?? 300) * 1000) return 'stale-facts'
  const seen = (f.gpus || []).map((g) => g.id)
  if ((m.gpus || []).some((g) => !seen.includes(g.id))) return 'drift'
  // The worker rule comes first; defaults.protocol can only narrow it further.
  const cap = capability(f, operation)
  if ((cap && cap.refusal === 'protocol') || (d.protocol !== undefined && f.protocol !== d.protocol)) return 'protocol'
  if (cap) return 'operation'
  // The machine's own setting wins over defaults. Today the validator allows account lists only
  // on a machine and the wall cap only in defaults.
  const listed = (src) => (isObj(src) && Array.isArray(src[requires.agent]) ? src[requires.agent] : undefined)
  return requiresFailure(f, effectiveCapacity(m, f), m.labels || [], requires, {
    accounts: listed(m.accounts) ?? listed(d.accounts),
    maxWallMinutes: m.maxWallMinutes ?? d.maxWallMinutes,
  })
}

// Reads `now` as epoch milliseconds, a Date or an ISO string, and returns milliseconds.
function toMillis(now) {
  if (typeof now === 'number') return now
  if (now instanceof Date) return now.getTime()
  return Date.parse(now)
}

// Picks where an operation may run. Pure: everything it needs, including `now` (a Date,
// milliseconds or an ISO string), comes in as an argument. The worker still decides at admission.
//   local          -> { decision: 'local' }
//   a machine fits -> { decision: 'fleet', host, ranked }
//   nothing fits   -> { decision: 'refuse', reasons } (key 'local' when the fallback failed)
export function matchPlacement({ inventory, facts, controllerFacts, operation, placement, requires, repo, now }) {
  const inv = inventory || {}
  const p = parsePlacement(placement === undefined ? (inv.defaults || {}).placement || 'local' : placement)
  if (p.error) return { decision: 'refuse', reasons: {}, error: p.error }
  if (p.mode === 'local') return { decision: 'local' }
  const req = requires || {}
  const ctx = { facts, requires: req, operation, repo, now: toMillis(now) }
  const names = p.mode === 'fleet' && p.host ? [p.host] : Object.keys(inv.machines || {}).sort()
  const reasons = {}
  const alive = []
  for (const name of names) {
    const why = machineRefusal(inv, name, ctx)
    if (why) reasons[name] = why
    else alive.push(name)
  }
  if (alive.length > 0) {
    const noGpu = !req.gpu
    const key = (n) => {
      const eff = effectiveCapacity(inv.machines[n], facts[n])
      return [noGpu && (facts[n].gpus || []).length > 0 ? 1 : 0, eff.cpu ?? Infinity, eff.ramGiB ?? Infinity]
    }
    const ranked = alive.sort((a, b) => {
      const ka = key(a)
      const kb = key(b)
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
      return a < b ? -1 : a > b ? 1 : 0
    })
    return { decision: 'fleet', host: ranked[0], ranked }
  }
  if (p.mode === 'prefer-fleet') {
    if (!isObj(controllerFacts)) reasons.local = 'no-facts'
    else {
      const why = requiresFailure(controllerFacts, effectiveCapacity(null, controllerFacts), [], req)
      if (!why) return { decision: 'local' }
      reasons.local = why
    }
  }
  return { decision: 'refuse', reasons }
}
