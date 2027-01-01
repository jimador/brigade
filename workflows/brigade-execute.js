export const meta = {
  name: 'brigade-execute',
  description: "Runs the cook, inspect, escalate, and land DAG for one dish's work items.",
  phases: [{ title: 'Cook' }, { title: 'Inspect' }, { title: 'Land' }],
}

// Brigade tier policy and artifact schemas, as plain-JS consts.
// The bundler injects this file's text verbatim into Workflow scripts (which can't import).

const HEAVY_ATTEMPTS = ['brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy']

// Three-star starts on the cheap cook like every other tier, then escalates sooner: its
// retry after an inspector FAIL already goes to the heavy cook. `policy.heavyFirst: true`
// swaps any tier's ladder for HEAVY_ATTEMPTS, the old all-heavy three-star ladder.
const THREE_STAR_ATTEMPTS = ['brigade:brigade-cook', 'brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy']

const BRIGADE_TIERS = {
  'three-star': { attempts: THREE_STAR_ATTEMPTS, scoutCap: 6, planCheck: 'always', retro: 'every-dish-intensive+every-10-items' },
  'two-star':   { attempts: ['brigade:brigade-cook', 'brigade:brigade-cook', 'brigade:brigade-cook-heavy'], scoutCap: 4, planCheck: 'triggers', retro: 'every-dish' },
  'one-star':   { attempts: ['brigade:brigade-cook', 'brigade:brigade-cook', 'brigade:brigade-cook-heavy'], scoutCap: 2, planCheck: 'never', retro: 'every-3rd-dish' },
}

const MAX_PARALLEL_COOKS = 4

const CIRCUIT_BREAKER = { maxLadderExhausts: 2, maxTotalFails: 4 }

// The steward runs git plumbing to a script: worktrees, rebases, landings, cleanup.
// It needs an agent with shell access, and `general-purpose` has no model of its own,
// so without this it inherits the caller's — meaning a dish planned on the top-tier
// model also runs every `git worktree add` there. Name a mid-tier model explicitly:
// competent at git, and a fraction of the cost for work this mechanical.
const STEWARD = { agentType: 'general-purpose', effort: 'low', model: 'sonnet' }

// Agent types the scripts dispatch, by role. A config layer can point any role at a
// different agent — that is how a fork or a team-specific agent gets swapped in
// without editing the scripts.
const DEFAULT_AGENTS = {
  scout: 'brigade:brigade-scout',
  cook: 'brigade:brigade-cook',
  // The retry rung after an inspector FAIL. It is the same agent as `cook` until a
  // config layer points it elsewhere, so a plain install retries on the same model.
  cookRetry: 'brigade:brigade-cook',
  cookHeavy: 'brigade:brigade-cook-heavy',
  inspector: 'brigade:brigade-inspector',
  analyst: 'brigade:brigade-analyst',
  // The cleanup agent execute sends once at handoff. It runs on haiku (set in its own
  // agent file) and only drives the brigade-busser script, so it needs no strong model.
  busser: 'brigade:brigade-busser',
  design: 'brigade:brigade-design',
  steward: STEWARD.agentType,
  // The proxy rungs, for a station kind that runs a local job from a recipe instead of
  // cooking code: the plain proxy (haiku) launches and resumes the job, and the heavy proxy
  // (sonnet) is the heavy rung for recipes that need judgement about which allowed
  // correction to apply. TIERS.md describes the same two rungs.
  proxy: 'brigade:brigade-proxy',
  proxyHeavy: 'brigade:brigade-proxy-heavy',
}

// Fold the resolved config (from `brigade-config resolve --json`, handed in as
// args.overrides) over the built-in tier policy. Anything absent keeps the default,
// so a partial override is always safe.
function resolvePolicy(tier, overrides) {
  const base = BRIGADE_TIERS[tier] || BRIGADE_TIERS['two-star']
  const o = overrides && overrides.config ? overrides.config : overrides || {}
  const models = o.models || {}
  const agentFor = (role) => models[role] || DEFAULT_AGENTS[role]
  // The retry rung follows the resolved first-attempt agent, not the shipped one, so a
  // config that overrides `cook` and says nothing about `cookRetry` still retries on the
  // same agent it cooked with.
  const retryAgent = models.cookRetry || agentFor('cook')
  // Each rung of the ladder resolves through its role: the first cheap rung is the
  // first attempt (`cook`), every later cheap rung is a retry (`cookRetry`), and the
  // heavy rung is `cookHeavy`. Three-star has one cheap rung, so `cookRetry` only matters
  // at two-star and one-star. `policy.heavyFirst` replaces the ladder with heavy rungs only.
  const policy = o.policy || {}
  const heavyFirst = policy.heavyFirst === true
  let cheapRungs = 0
  const attempts = (heavyFirst ? HEAVY_ATTEMPTS : base.attempts || []).map((agentType) => {
    if (agentType === DEFAULT_AGENTS.cookHeavy) return agentFor('cookHeavy')
    if (agentType === DEFAULT_AGENTS.cook) return cheapRungs++ === 0 ? agentFor('cook') : retryAgent
    return agentType
  })
  const heavyAttempts = HEAVY_ATTEMPTS.map(() => agentFor('cookHeavy'))
  const kinds = resolveKinds(o.kinds, base, agentFor, retryAgent, heavyFirst)
  const breaker = o.circuitBreaker || {}
  return {
    attempts,
    heavyAttempts,
    scoutCap: policy.scoutCap != null ? policy.scoutCap : base.scoutCap,
    planCheck: policy.planCheck != null ? policy.planCheck : base.planCheck,
    retro: policy.retro != null ? policy.retro : base.retro,
    maxParallel: o.maxParallel != null ? o.maxParallel : MAX_PARALLEL_COOKS,
    circuitBreaker: {
      maxLadderExhausts: breaker.maxLadderExhausts != null ? breaker.maxLadderExhausts : CIRCUIT_BREAKER.maxLadderExhausts,
      maxTotalFails: breaker.maxTotalFails != null ? breaker.maxTotalFails : CIRCUIT_BREAKER.maxTotalFails,
    },
    workingMemory: o.workingMemory != null ? o.workingMemory : true,
    // Only pin the steward's model while it is still the shipped general-purpose agent.
    // A config layer that swaps in its own steward has presumably chosen a model in that
    // agent's frontmatter, and an explicit model here would silently override it.
    stewardModel: agentFor('steward') === STEWARD.agentType ? STEWARD.model : undefined,
    agents: {
      scout: agentFor('scout'),
      inspector: agentFor('inspector'),
      analyst: agentFor('analyst'),
      design: agentFor('design'),
      steward: agentFor('steward'),
      busser: agentFor('busser'),
    },
    kinds,
  }
}

// Turns the active station's kinds, as brigade-config resolved them, into one route per kind:
// which agent cooks it, which agent takes the heavy rung, which gate it runs and which ladder
// it climbs. Kinds arrive as a list keyed by `id`, read only from the resolved config. A kind
// turned off with `enabled: false` gets no route, so execute refuses its items. A kind with no
// `agent` uses the configured cook, so it takes exactly the tier ladder it always did. A kind's
// own `ladder` (agent names, cheapest first) replaces the tier ladder for that kind only, and
// `heavy: true` starts its items on the heavy ladder. `gate` is null when the kind names none,
// so the caller can fall back to the station's gate and then the dish's.
function resolveKinds(raw, base, agentFor, retryAgent, heavyFirst) {
  const list = Array.isArray(raw) ? raw : []
  const named = (v) => (typeof v === 'string' && v ? v : null)
  const kinds = {}
  for (const kind of list) {
    if (!kind || typeof kind !== 'object' || !named(kind.id) || kind.enabled === false) continue
    if (kind.id === '__proto__' || kind.id === 'constructor' || kind.id === 'prototype') continue
    const ownAgent = named(kind.agent)
    const agent = ownAgent || agentFor('cook')
    const heavyAgent = named(kind.heavyAgent) || agentFor('cookHeavy')
    const ownLadder = Array.isArray(kind.ladder) && kind.ladder.length && kind.ladder.every(named) ? kind.ladder : null
    // The same rung mapping as the tier ladder: the first cheap rung cooks, later cheap rungs
    // retry (on the kind's own agent when it names one), the heavy rung is the heavy agent.
    let cheapRungs = 0
    const attempts = ownLadder || (heavyFirst ? HEAVY_ATTEMPTS : base.attempts || []).map((agentType) => {
      if (agentType === DEFAULT_AGENTS.cookHeavy) return heavyAgent
      if (agentType === DEFAULT_AGENTS.cook) return cheapRungs++ === 0 ? agent : ownAgent || retryAgent
      return agentType
    })
    const ownGate = Array.isArray(kind.gate) && kind.gate.length && kind.gate.every((c) => typeof c === 'string') ? kind.gate : null
    kinds[kind.id] = {
      agent,
      heavyAgent,
      gate: ownGate,
      attempts,
      heavyAttempts: HEAVY_ATTEMPTS.map(() => heavyAgent),
      startHeavy: kind.heavy === true,
    }
  }
  return kinds
}

// Where execute puts item worktrees. The planner passes the setting through overrides,
// ideally already resolved by `brigade-config get worktreeRoot`. Unset means the usual
// <repo>/.brigade/worktrees, and `custom` stays false so every prompt reads as it always
// has. A relative value is read from the repo root. A value starting with ~ cannot be
// expanded here, so it comes back as an error asking for the resolved path instead.
function resolveWorktreeRoot(repoRoot, overrides) {
  const o = overrides && overrides.config ? overrides.config : overrides || {}
  const fallback = `${repoRoot}/.brigade/worktrees`
  // The planner may set it on overrides itself even when it passed the whole resolve output.
  const value = overrides && overrides.worktreeRoot != null ? overrides.worktreeRoot : o.worktreeRoot
  if (value === null || value === undefined || value === '') return { root: fallback, custom: false, error: null }
  if (typeof value !== 'string') return { root: fallback, custom: false, error: 'worktreeRoot must be a path string' }
  if (value.startsWith('~')) {
    return { root: fallback, custom: false, error: `worktreeRoot "${value}" starts with ~: pass the output of brigade-config get worktreeRoot instead` }
  }
  const joined = value.startsWith('/') ? value : `${repoRoot}/${value}`
  const parts = []
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  const root = `/${parts.join('/')}`
  if (root === fallback) return { root: fallback, custom: false, error: null }
  if (root === repoRoot || root === '/' ) return { root: fallback, custom: false, error: `worktreeRoot must not be the repo root (${root})` }
  return { root, custom: true, error: null }
}

// Station commands name the plugin's own scripts as "${CLAUDE_PLUGIN_ROOT}/scripts/...", but a
// workflow agent's shell often has that variable unset, so the command would point at
// /scripts/... and fail. The planner passes the validator's absolute path, which sits in the
// plugin's scripts folder, so the plugin folder is two levels up from it. Without a validator
// the folder is unknown and this gives null.
function pluginRootFromValidator(validator) {
  if (typeof validator !== 'string' || !validator.startsWith('/')) return null
  const root = validator.replace(/\/+$/, '').replace(/\/[^/]*$/, '').replace(/\/[^/]*$/, '')
  return root || null
}

// A station command with every ${CLAUDE_PLUGIN_ROOT} and $CLAUDE_PLUGIN_ROOT replaced by the
// plugin folder, ready to hand to an agent. A command that never names the variable comes back
// exactly as it was, and so does every command when the folder is unknown or holds a character
// the shell would read as more than plain text (then the agent's shell expands it as before).
// scripts/lib/plugin-root.mjs does the same for the node scripts.
function expandPluginRoot(command, root) {
  if (typeof command !== 'string' || command.indexOf('CLAUDE_PLUGIN_ROOT') === -1) return command
  if (typeof root !== 'string' || !root.startsWith('/') || /["'`$\\*?[\]!#&;|<>(){}\n\r\t]/.test(root)) return command
  const folder = root.length > 1 ? root.replace(/\/+$/, '') : root
  return command.replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT(?![A-Za-z0-9_])/g, (match, offset) =>
    (offset > 0 && command[offset - 1] === '\\' ? match : folder))
}

// Log-line badges, keyed by ROLE rather than agentType so the icons stay stable when a
// config layer swaps an agent in. Plain unicode — renders in any terminal, no emoji font.
const BADGE = { planner: '✦', scout: '⌕', cook: '♨', inspector: '✓', analyst: '∴', steward: '⚑', busser: '⌫', landed: '➤', blocked: '⊘' }
const blog = (role, msg) => log(`${BADGE[role] || '·'} ${msg}`)

// Agents don't always follow their return schema: a list can come back as an array, a
// comma-separated string, or nothing. These read it the way the workflow expects, so one
// odd return can't crash a run halfway through its items.
function asList(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined && v !== '').map(String)
  if (typeof value === 'string') return value.split(/,\s*/).map((v) => v.trim()).filter(Boolean)
  return []
}

// The same for an inspector's findings. Text that should have been a finding object becomes
// one, so a rework cook still gets to read what the inspector said.
const FINDING_SEVERITIES = ['blocking', 'high', 'medium', 'low']
function asFindings(value) {
  const raw = Array.isArray(value) ? value : (typeof value === 'string' && value.trim() ? [value] : [])
  return raw
    .filter((f) => (f && typeof f === 'object') || (typeof f === 'string' && f.trim()))
    .map((f, n) => {
      const finding = typeof f === 'string' ? { summary: f.trim() } : f
      return {
        ...finding,
        id: finding.id ? String(finding.id) : `F${n + 1}`,
        severity: FINDING_SEVERITIES.includes(finding.severity) ? finding.severity : 'medium',
        location: finding.location ? String(finding.location) : 'unknown',
        summary: finding.summary ? String(finding.summary) : '(no summary given)',
      }
    })
}

// Prompt overrides resolved by `brigade-config prompt <name>` arrive as an ordered
// array of text fragments and are appended to the shipped prompt, in layer order.
function withPromptOverrides(basePrompt, fragments) {
  // A caller that hands us a bare string instead of an array used to blow up on `.join` —
  // a string is truthy and has `.length`, so it sailed past the guard and killed the whole
  // run before a single agent started. Normalize instead of trusting the shape.
  const list = typeof fragments === 'string' ? [fragments] : Array.isArray(fragments) ? fragments : []
  const usable = list.filter((f) => typeof f === 'string' && f.trim().length > 0)
  if (!usable.length) return basePrompt
  return `${basePrompt}\n\nADDITIONAL INSTRUCTIONS (from this operator's brigade configuration — they add to, never remove, the rules above):\n\n${usable.join('\n\n')}\n`
}

// Turns args.promptOverrides into the per-role text the scripts hand to withPromptOverrides.
// Callers pass one of two shapes: a plain `{ <role>: [text…] }` map, or the whole output of
// `brigade-config prompts --json`, which keeps the text under `.text` next to an `overrides`
// listing of where each fragment came from. Reading only the first shape used to drop every
// override without a word, so this accepts both and sets `dropped` when something was passed
// but no role ended up with any text — the caller logs that once instead of staying silent.
function resolvePromptExtras(raw) {
  const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  const hasText = (v) => (typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) && v.some(hasText))
  const anyRoleHasText = (map) => Object.keys(map).some((role) => hasText(map[role]))
  if (raw === undefined || raw === null) return { extras: {}, dropped: false }
  if (!isMap(raw)) {
    // A bare string, number or list is no shape we know; only an empty one is harmless.
    const empty = raw === '' || (Array.isArray(raw) && raw.length === 0)
    return { extras: {}, dropped: !empty }
  }
  if (isMap(raw.text)) {
    // The `prompts --json` shape. A repo with no overrides at all yields empty maps, which
    // is not worth a warning; override entries with no text behind them are.
    const listed = Object.keys(raw.text).length > 0 || (isMap(raw.overrides) && Object.keys(raw.overrides).length > 0)
    return { extras: raw.text, dropped: listed && !anyRoleHasText(raw.text) }
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'overrides')) {
    // An older `brigade-config` listed where overrides live but not their text.
    return { extras: {}, dropped: true }
  }
  if (Object.keys(raw).length === 0) return { extras: {}, dropped: false }
  if (!anyRoleHasText(raw)) return { extras: {}, dropped: true }
  return { extras: raw, dropped: false }
}

// Adds the repo's writing rules for one artifact (report, verdict or brief) to the end of
// the prompt of the agent that writes it, so each agent sees its own rules and no one
// else's. `writing` is args.writing, the output of `brigade-config writing --json`. It
// comes from operator config, so any odd shape just leaves the prompt as it was: a type
// mismatch here once ended a whole run. The preset's own rule text is for packets, so it
// never goes in here.
function withWritingRules(prompt, writing, artifact) {
  const rules = writing && typeof writing === 'object' && !Array.isArray(writing) ? writing.rules : null
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) return prompt
  if (typeof artifact !== 'string' || !Object.prototype.hasOwnProperty.call(rules, artifact)) return prompt
  const list = Array.isArray(rules[artifact]) ? rules[artifact] : []
  const usable = list.filter((rule) => typeof rule === 'string' && rule.trim().length > 0)
  if (!usable.length) return prompt
  return `${prompt}\n\nWRITING RULES for the ${artifact} you write (from this repo's brigade configuration):\n\n${usable.map((rule) => `- ${rule}`).join('\n')}\n`
}

// Checks a workflow's args against what the script reads, before anything runs. Without it a
// missing key surfaced as a TypeError deep in a run, or as the word "undefined" in an agent's
// prompt. `spec` is `{ required: { key: type }, optional: { key: type } }`, and a type is one
// of 'string', 'number', 'boolean', 'array', 'object' (a plain object, not a list) or
// 'string[]', plus 'any' for a key the script reads but takes in any shape. It only looks at
// the top level: `overrides` and `promptOverrides` are typed 'object' and their insides stay
// the business of the helpers that read them.
// An optional key set to null counts as not passed, the same as the helpers treat it; a
// required key set to null is an error. It never throws: it returns `ok`, one message per bad
// key in `errors`, and the top-level keys the script does not read in `unknown`, so the
// caller can stop with every problem named at once and warn about the rest.
function validateArgs(spec, A) {
  const required = (spec && spec.required) || {}
  const optional = (spec && spec.optional) || {}
  const args = A !== null && typeof A === 'object' && !Array.isArray(A) ? A : {}
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
  const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
  const fits = (v, type) => {
    if (type === 'any') return true
    if (type === 'array') return Array.isArray(v)
    if (type === 'string[]') return Array.isArray(v) && v.every((s) => typeof s === 'string')
    if (type === 'object') return v !== null && typeof v === 'object' && !Array.isArray(v)
    return typeof v === type
  }
  const errors = []
  if (args !== A) errors.push(`args must be object, got ${kindOf(A)}`)
  for (const key of Object.keys(required)) {
    const type = required[key]
    if (!has(args, key) || args[key] === undefined) errors.push(`missing arg: ${key} (${type})`)
    else if (!fits(args[key], type)) errors.push(`arg ${key} must be ${type}, got ${kindOf(args[key])}`)
  }
  for (const key of Object.keys(optional)) {
    const type = optional[key]
    if (!has(args, key) || args[key] === undefined || args[key] === null) continue
    if (!fits(args[key], type)) errors.push(`arg ${key} must be ${type}, got ${kindOf(args[key])}`)
  }
  const unknown = Object.keys(args).filter((key) => !has(required, key) && !has(optional, key))
  return { ok: errors.length === 0, errors, unknown }
}

// What each workflow reads from its args. Required keys have no fallback in the script; the
// optional ones do (a tier default, an empty map, or nothing at all). `writing` is 'any' on
// purpose: withWritingRules ignores any shape it cannot use, and the workflow smoke test
// pins that a malformed one leaves every prompt as it was rather than stopping the run.
const ARGS_EXECUTE = {
  required: { dishDir: 'string', repoRoot: 'string', now: 'string', deliveryBranch: 'string', deliverySlug: 'string', items: 'array', gate: 'string[]' },
  optional: { tier: 'string', overrides: 'object', promptOverrides: 'object', writing: 'any', maxParallel: 'number', validator: 'string', busser: 'boolean', station: 'string', stations: 'object', eventSeq: 'number', eventLog: 'boolean', budgets: 'array', resourceStatus: 'object', resume: 'string[]' },
}
const ARGS_RESEARCH = {
  required: { dishDir: 'string', repoRoot: 'string', now: 'string', questions: 'array' },
  optional: { tier: 'string', overrides: 'object', promptOverrides: 'object', writing: 'any' },
}
// Review does not read `writing`, but the brigade skill tells callers to pass it to every
// workflow, so it is listed here to keep that from warning on every run.
const ARGS_REVIEW = {
  required: { repoRoot: 'string', now: 'string', reviewSlug: 'string', input: 'object' },
  optional: { tier: 'string', overrides: 'object', promptOverrides: 'object', mainLine: 'string', boardConfigured: 'boolean', writing: 'any', dishDir: 'string', storeRoot: 'string' },
}

// Whether a change is docs, tests or config only, judged from the item's file list (the paths
// or globs its packet owns). An empty or missing list is never light, so unknown work keeps
// its own inspector. Docs: markdown, rst, txt and adoc files, plus doc-type files (html, images,
// pdf) under a top-level docs/ folder. Tests: anything under a test, tests, __tests__ or
// src/test folder, *.test.*, *.spec.* and *_test.* files, and Foo{Test,Tests,IT}.{java,kt}.
// Config: json, yaml, toml, properties, ini, cfg and editorconfig-style files. Code is never
// light, so a docs/ package, a script in a dot folder or a class that only has "Test" in its
// name keeps its own inspector.
function changeIsLight(files) {
  if (!Array.isArray(files) || files.length === 0) return false
  const light = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return false
    const p = raw.trim().replace(/^\.\//, '').replace(/\/\*\*?$/, '/')
    const base = p.split('/').filter(Boolean).pop() || ''
    if (/\.(md|mdx|markdown|txt|rst|adoc)$/i.test(base)) return true
    if (/^docs\//i.test(p) && /\.(html?|svg|png|jpe?g|gif|pdf)$/i.test(base)) return true
    if (/(^|\/)(tests?|__tests__)\//i.test(p)) return true
    if (/\.(test|spec)\.[^/]+$/i.test(base) || /_test\.[^/]+$/i.test(base) || /^[A-Za-z0-9_]+(Tests?|IT)\.(java|kt)$/.test(base)) return true
    if (/\.(json|ya?ml|toml|properties|ini|cfg|editorconfig)$/i.test(base)) return true
    if (/^\.(editorconfig|gitignore|gitattributes|npmrc|nvmrc|dockerignore|prettierrc|eslintrc|babelrc)$/.test(base)) return true
    return false
  }
  return files.every(light)
}

// What a shared inspection returns: one verdict per item, each with the item's slug.
const SCHEMA_BATCH_VERDICT_RETURN = { type: 'object', required: ['verdicts'], properties: { verdicts: { type: 'array', items: { type: 'object', required: ['slug', 'verdict', 'verdictPath', 'trivialOnly', 'findings'], properties: { slug: { type: 'string' }, verdict: { enum: ['PASS', 'FAIL'] }, verdictPath: { type: 'string' }, trivialOnly: { type: 'boolean' }, findings: { type: 'array', items: { type: 'object', required: ['id', 'severity', 'location', 'summary'], properties: { id: { type: 'string' }, severity: { enum: ['blocking', 'high', 'medium', 'low'] }, location: { type: 'string' }, summary: { type: 'string' } } } }, verdictDoc: { type: 'string' } } } } } }

const SCHEMA_BRIEF_RETURN = { type: 'object', required: ['answer', 'confidence', 'briefPath'], properties: { answer: { type: 'string' }, confidence: { enum: ['high', 'medium', 'low'] }, briefPath: { type: 'string' }, notVerified: { type: 'string' }, briefDoc: { type: 'string' } } }

const SCHEMA_COOK_RETURN = { type: 'object', required: ['status', 'attempt', 'branch', 'reportPath', 'filesChanged', 'summary'], properties: { status: { enum: ['done', 'blocked'] }, attempt: { type: 'integer' }, branch: { type: 'string' }, reportPath: { type: 'string' }, filesChanged: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' }, blockedReason: { type: 'string' } } }

// Written by scripts/brigade-bundle from scripts/lib/schemas.mjs: edit the module, then re-run the bundler.
// @schemas:begin verdict-return
const SCHEMA_VERDICT_RETURN = { type: 'object', required: ['verdict', 'verdictPath', 'trivialOnly', 'findings'], properties: { verdict: { enum: ['PASS', 'FAIL'] }, verdictPath: { type: 'string' }, trivialOnly: { type: 'boolean' }, findings: { type: 'array', items: { type: 'object', required: ['id', 'severity', 'location', 'summary'], properties: { id: { type: 'string' }, severity: { enum: ['blocking', 'high', 'medium', 'low'] }, location: { type: 'string' }, summary: { type: 'string' } } } }, verdictDoc: { type: 'string' }, comparison: { type: 'object', required: ['a', 'b', 'scores', 'blockers', 'outcome'], properties: { bar: { type: 'string' }, lens: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' }, scores: { type: 'array', items: { type: 'object', required: ['dimension', 'a', 'b'], properties: { dimension: { type: 'string' }, a: { type: 'integer', minimum: 1, maximum: 5 }, b: { type: 'integer', minimum: 1, maximum: 5 } } } }, blockers: { type: 'array', items: { type: 'string' } }, outcome: { enum: ['WIN', 'LOSE', 'TIE'] } } } } }
// @schemas:end verdict-return

// What the execute workflow's verdict probe returns: whether the inspector's verdict file is
// on disk, the file's frontmatter and brigade-validate's JSON exactly as printed (the workflow
// judges those itself), the steward's own reading, and one line on what it saw.
const SCHEMA_VERDICT_PROBE = { type: 'object', required: ['exists', 'valid', 'detail', 'frontmatter', 'validatorOutput'], properties: { exists: { type: 'boolean' }, valid: { type: 'boolean' }, detail: { type: 'string' }, frontmatter: { type: 'string' }, validatorOutput: { type: 'string' } } }

const SCHEMA_STEWARD_RETURN = { type: 'object', required: ['ok', 'detail'], properties: { ok: { type: 'boolean' }, detail: { type: 'string' }, landedRange: { type: 'string' }, contamination: { type: 'boolean' }, reconstructed: { type: 'array', items: { type: 'string' } } } }

// What research's brief probe and review's report probe return: whether the file is on disk,
// and one line on what the probe saw.
const SCHEMA_FILE_PROBE = { type: 'object', required: ['exists', 'detail'], properties: { exists: { type: 'boolean' }, detail: { type: 'string' } } }

// What review's report-write steward returns: the usual steward result, plus the exact text it
// wrote (or tried to write), so the workflow can write it out when the steward's own write was refused.
const SCHEMA_REPORT_WRITE_RETURN = { type: 'object', required: ['ok', 'detail'], properties: { ok: { type: 'boolean' }, detail: { type: 'string' }, reportDoc: { type: 'string' } } }

const SCHEMA_REVIEW_RETURN = { type: 'object', required: ['findings', 'contextTier', 'reportPath'], properties: { findings: { type: 'array', items: { type: 'object', required: ['id', 'severity', 'location', 'summary', 'dimension'], properties: { id: { type: 'string' }, severity: { enum: ['blocking', 'high', 'medium', 'low'] }, location: { type: 'string' }, summary: { type: 'string' }, dimension: { type: 'string' }, fix: { type: 'string' }, verify: { type: 'string' } } } }, contextTier: { enum: ['bare', 'documented', 'tracked'] }, reportPath: { type: 'string' } } }

const MD_SCHEMA_BLOCKS = {
  brief: `Producer: scout. Consumers: Planner (packet-writing), Inspector (plan check).

---
doc: brief
schema: 1
dish: <dish-slug>
item: <item-slug>
role: scout
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
question: <the one question, verbatim>
confidence: high                   # high|medium|low
sources:                          # authority: the code, or read-only command output
  - src/auth/session.ts:10-48
  - package.json:12
  - "cmd: <the read-only command run>"   # a non-code system only
urls: []                          # only if the question required external docs
---

Body sections, in order: \`## Answer\` (2–5 sentences, first), \`## Contracts\` (pasted
signatures with locations), \`## Anchors\` (pasted snippets where changes land),
\`## Conventions\`, \`## Risks\`, \`## Not verified\` (what confidence hinges on).
Budget: ≤ 150 lines. Authority is the code itself, or, for a system that is not code (a
warehouse catalog, an object storage bucket, a running deployment), the output of a read-only
command: paste the literal command and its sanitized output (no secrets, no customer rows,
schema and counts only) and cite it in \`sources\` as \`cmd: <command>\`. Everything pasted is
verbatim from the working tree or that output; a write command, or any command that changes
anything, is never evidence. An optional \`## Harness problems\` section may close the brief: one line per tool, credential, hook or missing-file failure you hit, naming what happened and what you did instead; at most 8 lines.`,
  report: `Producer: cook / cook-heavy. Consumers: Planner (triage), Inspector (review).

---
doc: report
schema: 1
dish: <dish-slug>
item: <item-slug>
role: cook
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
status: done                       # done|blocked
attempt: 1                        # 2+ = rework pass
branch: wip/<delivery-slug>/<item-slug>
files_changed:                    # must be ⊆ the packet's file list
  - { path: src/foo.ts, change: <one line> }
commands:                         # every Verify command run, in order
  - bun test src/foo.test.ts
findings_addressed: []            # rework only: finding id → how resolved
ledger: <path|null>               # working-memory ledger, when the dispatch carried one
---

Body sections, in order: \`## Summary\` (what changed, why, ≤ 5 lines), \`## Evidence\`
(verbatim tail of each command's output — the verdict line must be visible),
\`## Decisions\` (judgment calls the packet left open), \`## Out of scope\` (noticed, not
touched), \`## Confusions\` (optional: one line per packet part that read two ways, naming the
part and what you assumed; leave it out when nothing was unclear; ≤ 8 lines), and for
\`status: blocked\` a \`## Blocked\` section stating exactly what contradicted the packet.
Authority: the working tree and the commands' real output. An optional \`## Harness problems\` section may close the report: one line per tool, credential, hook or missing-file failure you hit, naming what happened and what you did instead; at most 8 lines. Budget: ≤ 120 lines.`,
  ledger: `Cook working memory — one per item at .brigade/dishes/<dish>/state/<item>.md.

---
doc: ledger
schema: 1
dish: <dish-slug>
item: <item-slug>
role: cook
model: <model id of the last writer>
created: <ISO8601 first seeding>
attempt: <highest attempt that wrote this ledger>
updated: <ISO8601 stamp of the last write>
---

Body sections in order: ## Canon (<= 20 numbered C<n>. units seeded from the packet,
NEVER edited — a wrong Canon unit is a packet defect: report BLOCKED), ## World state
(<= 30 live numbered W<n>. units tagged [RELIABLE] (verified — name the command) or
[PROVISIONAL] (inferred, MAY be reconsidered); supersede by ~~strikethrough~~ plus a
replacement unit "(supersedes Wn)", never delete), ## Archive (optional overflow).
Cadence: read-or-seed before first edit; after every Verify run update World state and
re-read Canon; before commit self-check the diff against Canon; before the report do a
final update, quote the live World state in Evidence, set ledger: in the frontmatter.`,
  // Written by scripts/brigade-bundle from scripts/lib/schemas.mjs: edit the module, then re-run the bundler.
  // @schemas:begin verdict-doc
  verdict: `Producer: inspector. Consumers: Planner (merge/rework decision), Analyst.

---
doc: verdict
schema: 1
dish: <dish-slug>
item: <item-slug>
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
verdict: PASS                      # PASS|FAIL
attempt_reviewed: 1
reran_gate: true                  # false requires a reason in the body
findings:
  - { id: F1, severity: blocking|high|medium|low, location: "src/foo.ts:42",
      summary: <one line> }
trivial_only: false               # true = all findings annotation-only, no redispatch needed
---

Body sections, in order: \`## Verdict\` (one line), \`## Findings\` (per finding: what's
wrong, why it matters, concrete fix direction — ids matching frontmatter), \`## Evidence
check\` (what was re-run, verbatim result tail). Authority: the actual diff and the
inspector's own command runs; the cook's report is a claim, not a source.
Locations may name a media position such as clip.mp4@00:03.2 or frame 48.
An optional \`## Harness problems\` section may close the verdict: one line per tool,
credential, hook or missing-file failure you hit, naming what happened and what you did
instead; at most 8 lines.

Comparative review (the inspector's comparative mode) adds an optional \`comparison\` block. A
blind judge scores two outputs, shown only as A and B, against the station's quality bar:

\`\`\`
comparison:
  bar: ../bar.md              # the quality bar, relative to this file's folder, or absolute
  lens: motion-feel           # optional: the lens the judge looked through
  a: packs/q1-A               # the evidence pack shown as A
  b: packs/q1-B               # the evidence pack shown as B
  scores:                     # every bar dimension, a whole number from 1 to 5 per side
    - { dimension: motion, a: 2, b: 4 }
  blockers: ["A: A visible seam or flash at a cut"]   # each starts with its side; may be empty
  outcome: LOSE               # WIN|LOSE|TIE, for A against B
\`\`\`

WIN or TIE carries \`verdict: PASS\`. LOSE carries \`verdict: FAIL\` with one finding per
dimension A scored lower on. The other keys stay required; \`reran_gate: false\` is normal here,
with the reason under \`## Evidence check\`. \`brigade-validate\` reads the bar and rejects a
dimension the bar lacks, a score outside 1 to 5, a blocker with no side, and an outcome the
verdict contradicts.

Budget: ≤ 150 lines.`,
  // @schemas:end verdict-doc
  review_report: `Producer: review workflow (inspector Mode 3 findings, planner-assembled).
Consumers: operator, later finding-to-packet dispatch. Advisory — no PASS/FAIL.

---
doc: review_report
schema: 1
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
input: { kind: branch, ref: feat/x }        # kind: branch|range|pr; ref: as given
range: <base>..<head>
context_tier: documented                    # bare|documented|tracked
tier: three-star                            # three-star|two-star|one-star
counts: { blocking: 0, high: 0, medium: 0, low: 0 }
findings:
  - { id: F1, dimension: correctness, severity: blocking, location: "src/foo.ts:42",
      summary: <one line>, files: [src/foo.ts], fix: <concrete fix direction>,
      verify_hint: <how to confirm>, confirmed: true }
---

Body sections, in order: \`## Scope\` (what was reviewed, base/head, context tier and
why), \`## Findings\` (grouped by severity within dimension; each finding packet-shaped),
\`## Context disclosure\` (what the review could not see at this context tier —
name the "no requirements source" caveat when it fires), \`## Evidence\` (commands run,
verbatim key output). Budget: ≤ 250 lines. Authority: the diff, the worktree, probe
artifacts; product findings cite the requirements source or carry the no-requirements
caveat.`,
}

// The eight lenses a code review can look through. Each `lens` is the instruction an
// inspector gets for that dimension — what to examine and what evidence a finding needs.
const REVIEW_DIMENSIONS = [
  { id: 'correctness', title: 'Correctness', lens: "Does the code do what it claims, including edge cases and error paths? Trace the actual control flow against the packet's acceptance criteria (or, absent one, the PR/commit intent) and flag any place behavior diverges from that, naming the specific input or state that triggers it." },
  { id: 'tests', title: 'Tests', lens: 'Do the tests exercise the real behavior, not just the happy path, and would they actually fail if the logic broke? Flag missing coverage for the edge cases and error paths the change introduces, assertions on implementation details instead of behavior, and tests that would pass whether or not the fix works.' },
  { id: 'architecture', title: 'Architecture', lens: "Does this change fit the existing module boundaries and data flow, or does it bolt on a shortcut that will make the next change harder? Look at where the logic lives relative to its callers and dependencies, and flag layering violations or responsibilities placed in the wrong module, naming the module that should own it instead." },
  { id: 'maintainability', title: 'Maintainability', lens: "Will the next person who reads this code understand it without archaeology? Flag naming that misleads, control flow that's harder to follow than it needs to be, and missing context a future editor would need — cite the specific line, not a general impression. Flag a doc, comment or user-facing message that still describes the old behavior." },
  { id: 'reuse', title: 'Reuse', lens: "Before accepting any hand-rolled logic, prove the negative: search the app code and the frameworks/libraries already in use for an existing equivalent — a utility, a library function, a pattern used elsewhere in this repo — that the change should have used instead. A finding here needs the search that was run and what it turned up, not a guess that 'this probably exists somewhere.' When the existing pattern is itself poor (a known anti-pattern, a cause of past bugs, a workaround for a problem that is gone), do not ask the change to copy it: report the pattern, every place it lives and the better one as its own finding, with severity low, a summary that starts with 'pre-existing:', and a fix that names a follow-up ticket, never a change to this range." },
  { id: 'duplication', title: 'Duplication', lens: 'Compare the diff against the rest of the repo for near-identical logic introduced instead of reused — this is a spot check against files the diff obviously touches or extends, not an exhaustive repo-wide scan. Flag copy-pasted blocks with only superficial variable renames, and name the other location.' },
  { id: 'security', title: 'Security', lens: "Does this change introduce or widen an attack surface — unvalidated input, an authz gap, a secret handled unsafely, an injection vector? Trace the specific path an attacker would take and name the concrete exploit, not a generic 'this could be a security issue.'" },
  { id: 'product', title: 'Product', lens: "With a requirements source (ticket, spec, or a PR description carrying explicit acceptance criteria), review the change against those criteria and flag any left unmet or silently reinterpreted. Without a requirements source, review against the PR/commit's stated intent instead, and open the report with the caveat 'no requirements source' so the reader knows the bar was inferred, not given." },
]

// Per-tier review depth, mirroring TIERS.md's code-review-depth row (D1). `dispatch`
// picks how dimensions are batched into inspector calls; `groups` is the batching for
// 'grouped'/'merged' (unused, but present, for 'per-dimension'); `product` gates whether
// the product lens runs; `verify` sets which severities get a refute-framed second pass
// and how many independent votes; `probe` sets how much context-gathering runs first.
const REVIEW_POLICY = {
  'three-star': {
    dispatch: 'per-dimension',
    groups: [['correctness'], ['tests'], ['architecture'], ['maintainability'], ['reuse'], ['duplication'], ['security'], ['product']],
    product: 'always',
    verify: { severities: ['blocking', 'high'], votes: 2 },
    probe: 'full',
  },
  'two-star': {
    dispatch: 'grouped',
    groups: [['correctness', 'tests'], ['architecture', 'maintainability'], ['reuse', 'duplication'], ['security']],
    product: 'with-source',
    verify: { severities: ['blocking'], votes: 1 },
    probe: 'docs+ticket',
  },
  'one-star': {
    dispatch: 'merged',
    groups: [['correctness', 'tests', 'architecture', 'maintainability', 'reuse', 'duplication', 'security']],
    product: 'with-source',
    verify: { severities: [], votes: 0 },
    probe: 'docs',
  },
}

// Fold a config layer's `review.dimensions` overrides (merge-by-id, like contextSources)
// over the built-in REVIEW_DIMENSIONS. Later entries override fields on a matching id;
// `enabled: false` drops that dimension from the resolved set; an id not in the
// built-in set is appended as a custom dimension. Accepts either the wrapped
// `resolve --json` envelope or a bare config object, same tolerance as resolvePolicy.
function resolveReviewDimensions(overrides) {
  const o = overrides && overrides.config ? overrides.config : overrides || {}
  const patches = (o.review && o.review.dimensions) || []
  const order = REVIEW_DIMENSIONS.map((d) => d.id)
  const byId = new Map(REVIEW_DIMENSIONS.map((d) => [d.id, { ...d }]))
  for (const patch of patches) {
    if (!patch || !patch.id) continue
    if (patch.enabled === false) {
      byId.delete(patch.id)
      continue
    }
    const { enabled, ...fields } = patch
    byId.set(patch.id, { ...(byId.get(patch.id) || {}), ...fields })
    if (!order.includes(patch.id)) order.push(patch.id)
  }
  return order.filter((id) => byId.has(id)).map((id) => byId.get(id))
}
const A = typeof args === 'string' ? JSON.parse(args) : args

// Check the args against what this script reads, right after parsing them. Keys it never
// reads only get a warning. A bad arg stops the run at the first line of the runtime body
// below, before any phase or agent starts: everything up to there only defines things. The
// stop waits until then because regression pins run this top part alone, with partial args.
const ARGS_CHECK = validateArgs(ARGS_EXECUTE, A)
if (ARGS_CHECK.unknown.length) blog('planner', `ignoring unknown args: ${ARGS_CHECK.unknown.join(', ')}`)
// Logs every bad arg and gives the result this script returns when it stops at entry.
function invalidArgs() {
  for (const error of ARGS_CHECK.errors) blog('blocked', error)
  return { items: [], stoppedEarly: true, reason: `invalid args: ${ARGS_CHECK.errors.join('; ')}` }
}
// Args that are not an object at all would crash the reads just below, so those stop here.
if (A === null || typeof A !== 'object') return invalidArgs()

// Every path an agent gets into the dish is absolute. An agent's shell can start in another
// folder, such as an item worktree, and a relative path then reads and writes the wrong
// checkout's files. The returned ledger still gives paths in the form the caller passed.
const onDisk = (p) => (typeof p === 'string' && p && !p.startsWith('/') && A.repoRoot ? `${A.repoRoot}/${p}` : p)
const DISH_DIR = onDisk(A.dishDir)
const callerPath = (p) => (typeof p === 'string' && DISH_DIR !== A.dishDir && p.startsWith(`${DISH_DIR}/`) ? A.dishDir + p.slice(DISH_DIR.length) : p)

// Tier policy first, then the operator's config layers folded over it: cook and
// inspector agent types, parallelism, and the circuit-breaker thresholds are all
// overridable without touching this script.
const POLICY = resolvePolicy(A.tier, A.overrides)
// Where item worktrees live. Unset keeps the usual <repo>/.brigade/worktrees and every
// prompt reads exactly as before; a bad value stops the run at entry, like a bad arg.
const WORKTREES = resolveWorktreeRoot(A && A.repoRoot, A && A.overrides)
// Folder the delivery worktree lives in, and the folder of one item's worktree.
const deliveryWorktree = () => `${WORKTREES.root}/${A.deliverySlug}`
const itemWorktree = (item) => `${WORKTREES.root}/${A.deliverySlug}--${item.slug}`
// An item can name its own station; otherwise it runs in the dish's station. The dish's
// station is resolved in `overrides` and `promptOverrides`. Every other station an item names
// arrives already resolved in args.stations: the planner runs `brigade-config resolve --json
// --station <id>` once per distinct station and passes that output, with the station's
// `brigade-config prompts --json --station <id>` output under `prompts`. Each station's policy
// and prompt additions are worked out once here and reused.
const DISH_STATION = A && typeof A.station === 'string' && A.station ? A.station : null
const STATION_POLICIES = {}
const policyFor = (stationId) => {
  if (!stationId || stationId === DISH_STATION) return POLICY
  if (!Object.prototype.hasOwnProperty.call(STATION_POLICIES, stationId)) {
    const resolved = A.stations && Object.prototype.hasOwnProperty.call(A.stations, stationId) ? A.stations[stationId] : null
    STATION_POLICIES[stationId] = resolved ? resolvePolicy(A.tier, resolved) : null
  }
  return STATION_POLICIES[stationId]
}
const stationConfig = (stationId) => {
  const resolved = A.stations && Object.prototype.hasOwnProperty.call(A.stations, stationId) ? A.stations[stationId] : null
  return resolved && resolved.config ? resolved.config : resolved || {}
}
// The gate a station runs when a kind names none: the dish's own gate for the dish's station,
// the station's resolved gate for any other, and the dish's gate when that station sets none.
const stationGate = (stationId) => {
  if (!stationId || stationId === DISH_STATION) return A.gate
  const gate = stationConfig(stationId).gate
  return Array.isArray(gate) && gate.length && gate.every((c) => typeof c === 'string') ? gate : A.gate
}
// The prompt additions (cook companions and the like) for the item's own station.
const STATION_EXTRAS = {}
const extrasFor = (item) => {
  const stationId = stationOf(item)
  if (!stationId || stationId === DISH_STATION) return PROMPT_EXTRAS
  if (!Object.prototype.hasOwnProperty.call(STATION_EXTRAS, stationId)) {
    const resolved = A.stations && A.stations[stationId]
    const resolvedExtras = resolvePromptExtras(resolved && resolved.prompts)
    if (resolvedExtras.dropped) blog('planner', `prompt overrides for station ${stationId} carried no text`)
    STATION_EXTRAS[stationId] = resolvedExtras.extras
  }
  return STATION_EXTRAS[stationId]
}
const stationOf = (item) => (typeof item.station === 'string' && item.station ? item.station : DISH_STATION)
// The first line of every item agent's prompt names the station the item runs in. The
// turn-budget hook finds this line in the agent's transcript and uses it to pick that station's
// budgets, so the wording has to stay exactly as it is. Steward prompts leave it out, and so does
// a run with no station at all, since there is then nothing to name.
const stationLine = (item) => {
  const stationId = stationOf(item)
  return stationId ? `Brigade station: ${stationId}\n` : ''
}
// Every item's station has to be resolved and its kind has to be one that station turns on,
// checked before anything is dispatched. An item with no kind takes the tier ladder.
const KIND_ERRORS = (A && Array.isArray(A.items) ? A.items : []).flatMap((item) => {
  if (!item) return []
  const station = stationOf(item)
  const policy = policyFor(station)
  if (!policy) return [`item ${item.slug} has station ${JSON.stringify(station)}, which was not resolved: pass brigade-config resolve --json --station ${station} under stations`]
  if (item.kind == null || (typeof item.kind === 'string' && Object.prototype.hasOwnProperty.call(policy.kinds, item.kind))) return []
  const known = Object.keys(policy.kinds)
  return [`item ${item.slug} has kind ${JSON.stringify(item.kind)}, which the station does not define${known.length ? ` (known kinds: ${known.join(', ')})` : ' (it defines no kinds)'}`]
})
// The route one item takes in its station: its kind's agents and ladder, or the station's
// usual ones, the inspector that station uses, and a gate that falls back from the kind's
// own to the item station's and then the dish's.
const routeFor = (item) => {
  const stationId = stationOf(item)
  const policy = policyFor(stationId) || POLICY
  const kind = item.kind != null ? policy.kinds[item.kind] : null
  const inspector = policy.agents.inspector
  const gate = (kind && kind.gate) || stationGate(stationId) || A.gate
  if (!kind) return { gate, ladder: item.heavy ? policy.heavyAttempts : policy.attempts, inspector }
  return { gate, ladder: item.heavy || kind.startHeavy ? kind.heavyAttempts : kind.attempts, inspector }
}

// Every item worktree is made and released through this pair, so another way of isolating
// work can take over later by changing only these two. `create` is the command the steward
// runs to make the workspace; releaseWorkspace gives the command that removes one.
const makeWorkspace = (item) => {
  const path = itemWorktree(item)
  const branch = `wip/${A.deliverySlug}/${item.slug}`
  return { path, branch, create: `git -C ${A.repoRoot} worktree add ${path} -b ${branch} ${A.deliveryBranch}` }
}
const releaseWorkspace = (path) => `git -C ${A.repoRoot} worktree remove ${path}`

// One line per item or attempt change: dispatched, verdict, rework, landed, failed. The
// workflow has no file access of its own, so at the end of the run one steward appends them to
// the dish's events.jsonl (see appendEvents below); they also come back in the result as
// `events`. The runtime gives no clock, so every line is stamped with the run's A.now.
const EVENTS = []
// seq carries on from the last line already in events.jsonl, which the planner passes as
// eventSeq, so a resumed dish never repeats one and readers can dedupe on (dish, seq).
const FIRST_SEQ = (A && Number.isInteger(A.eventSeq) && A.eventSeq > 0 ? A.eventSeq : 0) + 1
const emit = (event, fields) => {
  const line = { v: 1, dish: dishSlug(), seq: FIRST_SEQ + EVENTS.length, event }
  for (const key of ['role', 'item', 'attempt', 'station', 'kind', 'status', 'artifactPath']) if (fields[key] != null) line[key] = fields[key]
  if (line.artifactPath) line.artifactPath = callerPath(line.artifactPath)
  line.ts = A.now
  EVENTS.push(line)
}
// Text an operator's config layers add to agent prompts, by role. Accepts the plain role map
// or the whole `brigade-config prompts --json` output, and says so when a value carried no text.
const PROMPT_RESOLVED = resolvePromptExtras(A.promptOverrides)
const PROMPT_EXTRAS = PROMPT_RESOLVED.extras
if (PROMPT_RESOLVED.dropped) blog('planner', 'prompt overrides were passed but carried no text; pass the whole output of brigade-config prompts --json')
// The repo's writing rules per artifact (`brigade-config writing --json`); may be absent.
const WRITING = A.writing
// The operator's design rulings for this dish, the `OR<k>` lines of PLAN.md (DECOMPOSE P12).
// Every inspector checks the diff against them, since a packet can drift from a ruling that
// its own text never repeats.
const RULINGS = (Array.isArray(A.rulings) ? A.rulings : []).filter((r) => typeof r === 'string' && r.trim())
const rulingsBlock = () => RULINGS.length ? `
Operator rulings for this dish. A diff that breaks one is a Blocking finding, even when the
packet is silent on it or its tests pass:
${RULINGS.map((r) => r.trim()).join('\n')}
` : ''

// Every run gets one fixed stamp (A.now) from the harness. The runtime forbids
// reading the wall clock or generating randomness directly, so every timestamp
// below comes from A.now — never a fresh read — and replays stay deterministic.

// An item that runs in a station gets its gate commands with the plugin folder filled in for
// ${CLAUDE_PLUGIN_ROOT} (see stationCommand below); a command that does not name it, and every
// gate of a dish with no station, reads exactly as written.
const gateBlock = (item) => ((item ? routeFor(item).gate : A.gate) || []).map((cmd) => `  ${item && stationOf(item) ? stationCommand(cmd) : cmd}`).join('\n')

const findingsHistoryBlock = (findingsHistory) => {
  if (findingsHistory.length === 0) return ''
  const rounds = findingsHistory
    .map((round) => {
      const lines = round.findings
        .map((f) => `- [${f.severity}] ${f.id} (${f.location}): ${f.summary}`)
        .join('\n')
      return `### Attempt ${round.attempt + 1} (${round.agentType}) findings\n${lines || '(no findings recorded)'}`
    })
    .join('\n\n')
  return `\nPrior attempts on this item failed inspection. Address every finding below.\nIf the approach itself was the problem, change it rather than repeating it harder.\n\n${rounds}\n`
}

const ledgerPath = (item) => `${DISH_DIR}/state/${item.slug}.md`

const ledgerBlock = (item, attemptIndex) => {
  if (!POLICY.workingMemory) return ''
  if (!item.heavy && attemptIndex === 0) return ''
  return `
WORKING MEMORY — this dispatch carries a ledger (heavy item or rework attempt):
  Ledger file: ${ledgerPath(item)}
  If it exists, READ IT FIRST — it is the prior attempt's verified state.
  If not, create it and seed Canon from the packet before your first edit.
  Follow the cadence in your agent instructions. Ledger schema:
${MD_SCHEMA_BLOCKS.ledger}
`
}

const cookPrompt = (item, agentType, worktreePath, branch, reportPath, verdictPath, findingsHistory, attemptIndex, keptVerdicts = []) => `${stationLine(item)}
You are cooking ONE work packet in an automated cook/inspect/land pipeline.

WORKTREE (work ONLY here, never the main checkout): ${worktreePath}
Branch already checked out there: ${branch}
Never commit in the delivery worktree ${deliveryWorktree()}; commit only on your branch in your worktree.
Repo root: ${A.repoRoot}
Attempt: ${attemptIndex + 1} of this item's ladder
Stamp for report frontmatter (created:): ${A.now}

Write your cook report to: ${reportPath}
That file MUST exist on disk with doc: report frontmatter before you return —
returning a path you did not actually write is a failed attempt.
An Inspector will read that report and write its verdict to: ${verdictPath}

Verification gate — run every command, paste the real output as evidence:
${gateBlock(item)}${resourceBlock(item)}
${findingsHistoryBlock(findingsHistory)}${earlierVerdictsBlock(keptVerdicts)}
${ledgerBlock(item, attemptIndex)}
THE PACKET (your entire contract):

${item.packet}${pluginRootNote(item)}

Report schema — follow this shape exactly:
${MD_SCHEMA_BLOCKS.report}
`

const inspectorPrompt = (item, worktreePath, branch, reportPath, verdictPath, ledgered) => `${stationLine(item)}
You are the Inspector reviewing ONE cooked work packet before it lands.

WORKTREE: ${worktreePath}
Branch: ${branch}
Repo root: ${A.repoRoot}
Stamp for verdict frontmatter (created:): ${A.now}

THE PACKET the cook worked against:

${item.packet}${pluginRootNote(item)}

Cook's report: ${reportPath}
FIRST verify that report file exists with doc: report frontmatter (head -3 it).
Missing file or wrong doc type = automatic FAIL with a blocking finding (id A0,
location: the missing path) — inspect nothing else first.
Write your verdict to: ${verdictPath}
When you return, put the exact full text of the verdict file you wrote (or tried to
write), frontmatter included, in verdictDoc.

Verification gate the cook should have run — check the evidence is real, not paraphrased:
${gateBlock(item)}
${rulingsBlock()}
${ledgered ? `Working-memory ledger — audit it: ${ledgerPath(item)}. Canon must match the packet; a missing, stale (updated: predates the final commit), or Canon-edited ledger is a finding.\n` : ''}
Rule PASS or FAIL with severity-ranked findings. Your report is information for the
next cook or the planner — you never implement fixes yourself, and you never edit
any file in the worktree.

Verdict schema — follow this shape exactly:
${MD_SCHEMA_BLOCKS.verdict}
`

// The dish directory is always .brigade/dishes/<dish-slug> — pull the slug back out
// for the two reconstruction blocks below, which need it in their frontmatter.
const dishSlug = () => (DISH_DIR || '').split('/').filter(Boolean).pop() || 'unknown-dish'

// Any free-text field from a subagent's structured return (a branch name, a file
// path, a finding's summary) can contain quotes, colons, newlines, or even a literal
// '---' line — and the two reconstruction blocks below paste such fields straight
// into YAML frontmatter. JSON.stringify turns any string into a single-line,
// double-quoted YAML scalar with every special character escaped, so no interpolated
// value can ever start a new line or be mistaken for the frontmatter delimiter.
// Same helper as brigade-review.js's yamlQuote — kept local here since the two
// scripts don't share a module.
const yamlQuote = (value) => JSON.stringify(String(value == null ? '' : value))

// Two subagent returns can each go missing their file on disk — a cook's report, an
// inspector's verdict — even though the workflow already holds everything the return
// promised. These build the exact markdown the landing steward writes when that
// happens: the content is computed deterministically here in the script (the only
// part of the fleet that already has both structured returns in hand), and the
// steward — which has no filesystem access of its own outside its own tool calls —
// is handed the finished text and told only to paste it to disk. Each returns null
// when the structured data itself is missing, which keeps the caller's refuse-as-today
// path intact.
const reportReconstructionBlock = (item, branch, cookResult) => {
  if (!cookResult || !cookResult.status) return null
  const files = (cookResult.filesChanged && cookResult.filesChanged.length)
    ? cookResult.filesChanged.map((p) => `  - { path: ${yamlQuote(p)}, change: reconstructed — original change note not preserved }`).join('\n')
    : '  - { path: unknown, change: reconstructed — no files_changed recorded in the return }'
  const commands = (routeFor(item).gate || []).map((cmd) => `  - ${cmd}`).join('\n') || '  []'
  return `---
doc: report
schema: 1
dish: ${dishSlug()}
item: ${item.slug}
role: cook
model: "reconstruction: ledger"
created: ${A.now}
status: ${cookResult.status}
attempt: ${cookResult.attempt != null ? cookResult.attempt : 1}
branch: ${yamlQuote(cookResult.branch || branch)}
files_changed:
${files}
commands:
${commands}
findings_addressed: []
ledger: null
---

## Summary
Reconstructed by the landing steward from the run ledger — the cook returned this
report without writing the file. Cook's own summary: ${cookResult.summary || '(none recorded)'}

## Evidence
Per-command evidence was not preserved anywhere the workflow can recover it — this
reconstruction only has the structured return, not a transcript. The verification gate
this attempt was required to run, in order:
${commands}

## Decisions
None recoverable — the cook's structured return carries no decisions field.

## Out of scope
None recoverable — the cook's structured return carries no out-of-scope field.`
}

const verdictReconstructionBlock = (item, attemptReviewed, verdictResult) => {
  if (!verdictResult || !verdictResult.verdict) return null
  // id/location/summary are free text straight from the inspector's own return —
  // quoted through yamlQuote so nothing in them can break out of this flow mapping
  // or masquerade as the frontmatter delimiter. severity is schema-enums-only
  // ('blocking'|'high'|'medium'|'low'), so it's left bare like elsewhere in the repo.
  const findings = (verdictResult.findings && verdictResult.findings.length)
    ? verdictResult.findings.map((f) => `  - { id: ${yamlQuote(f.id)}, severity: ${f.severity}, location: ${yamlQuote(f.location)}, summary: ${yamlQuote(f.summary)} }`).join('\n')
    : '  []'
  const findingsBody = (verdictResult.findings && verdictResult.findings.length)
    ? verdictResult.findings.map((f) => `- [${f.severity}] ${f.id} (${f.location}): ${f.summary}`).join('\n')
    : '(no findings recorded)'
  return `---
doc: verdict
schema: 1
dish: ${dishSlug()}
item: ${item.slug}
role: inspector
model: "reconstruction: ledger"
created: ${A.now}
verdict: ${verdictResult.verdict}
attempt_reviewed: ${attemptReviewed}
reran_gate: false
findings:
${findings}
trivial_only: ${!!verdictResult.trivialOnly}
---

## Verdict
Reconstructed by the landing steward from the run ledger — the inspector returned this
verdict without writing the file.

## Findings
${findingsBody}

## Evidence check
Not available — reran_gate is false because this reconstruction has no record of the
inspector's own command re-run, only the verdict it returned.`
}

// Until the run knows where the delivery branch stands, each worktree step also reads its head,
// even on a rework, and the first answer seeds the head the landings check against.
const deliveryHeadRead = () => (expectedDeliveryHead ? '' : `
Last, read where the delivery branch stands and put it in your detail on a line of its own,
whether this item is new or being reworked:
  git -C ${deliveryWorktree()} rev-parse HEAD
  delivery head: <the SHA it printed>
If that command fails, put its error in detail instead. It does not change ok.
`)

const stewardCreatePrompt = (workspace) => {
  const worktreePath = workspace.path
  const branch = workspace.branch
  return `
You are the Steward preparing a worktree for one work item, before any cook runs.

Run:
  ${workspace.create}

If that fails because the worktree or branch already exists, this item is being
reworked — do not treat that as an error. Instead verify the worktree exists at
${worktreePath} and that ${branch} is checked out there, and return ok: true.
Any other failure is real: return ok: false with the actual error in detail.

Then copy the repo's gitignored environment files into the new worktree, preserving
their relative paths. List them with git so the repo's own ignore rules decide what
counts (.env, .env.local, .env.production, a nested app's .env — all of them):

  cd ${A.repoRoot} && git ls-files --others --ignored --exclude-standard | grep -E '(^|/)[.]env([.][^/]+)?$' | grep -v -E '(^|/)node_modules/|^[.]brigade/'

For each result, create the parent directory under ${worktreePath} and copy the file
there. A fresh worktree has none of these — they are gitignored — and without them the
cook's build and pre-push gates fail for reasons that have nothing to do with its packet.
If there are none to copy, that is fine; say so and carry on. Never create, edit, or
invent an env file, and never copy one that is not already in the repo.
${deliveryHeadRead()}
You never run git add or git commit, except the staged-work commit step, never touch
any file outside .brigade/, and never push. Return the result per the steward schema.
`
}

// The staged-work commit step. A cook whose own git commit was refused by policy leaves its
// packet's files staged and says committed: false in its report. The workflow cannot read
// that report, so this steward runs after every done cook, reads it, and commits only when the
// key says so. This prompt is the only place a steward ever commits.
const stewardCommitPrompt = (item, worktreePath, reportPath) => `
You are the Steward running the staged-work commit step for ONE work item, after its cook
reported done and before the inspector reviews it.

1. Read the cook's report frontmatter: head -20 '${reportPath}'
   If it does not say committed: false (the key is missing, or says true), the cook
   committed its own work. Run nothing else and return ok: true with detail
   'nothing to commit'.

2. It says committed: false, so a policy refusal stopped the cook's git commit and its
   files should be staged. List them:
     git -C '${worktreePath}' diff --cached --name-only
   If that prints nothing, return ok: true with detail 'nothing staged' and commit nothing.

3. Every staged path must be in the packet's file list (the packet is below). If any
   staged path is not in it, commit nothing: return ok: false with detail naming every
   path that is not in the list.

4. Commit exactly the staged paths, naming each one after --, single-quoted:
     git -C '${worktreePath}' commit -m '<message>' -- '<path 1>' '<path 2>' ...
   <message> is the commit message the cook's report gives for its refused commit; when the
   report gives none, use 'Implement ${item.slug}'. Never use -a, --all, ., a wildcard, a
   directory, or a path that git diff --cached did not print, and never run git add.

5. Confirm the commit exists: git -C '${worktreePath}' log --oneline -1
   If the commit was refused or that line is not your commit, return ok: false quoting the
   refusal or the line. Otherwise return ok: true with that line as detail.

You never run git add, never push, never edit, move or delete any file, and never commit
anything except in step 4. Return the result per the steward schema.

THE PACKET (its files list is the only set of paths you may commit):

${item.packet}
`

// brigade-validate prints `ok    <path> (<doc>)` for a clean file and only `FAIL` or `warn`
// lines otherwise. A warning, such as a model copied from the schema example, still exits 0,
// so the stewards read the line rather than the exit status.
const validOnlyWhen = (subject, doc) => `${subject} passes only when the validator prints a line starting ok that names it and ends (${doc}), and no FAIL or warn line; the exit status alone is not enough, since a warning exits 0.`

// Workflow agents do not always get CLAUDE_PLUGIN_ROOT in their shell, and scanning the plugin
// cache for a copy can pick a stale version. So the planner passes the validator's absolute
// path as args.validator, and the variable is only the fallback when it did not.
const VALIDATOR = A.validator ? `'${A.validator}'` : '${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate'
const VALIDATOR_FALLBACK = A.validator
  ? `If ${A.validator} does not exist, return ok: false (or valid: false) saying the validator is unreachable; never judge the file by eye instead.`
  : `If CLAUDE_PLUGIN_ROOT is empty in your shell, use ${A.repoRoot}/scripts/brigade-validate when that exists. If no copy can be found, return ok: false (or valid: false) saying the validator is unreachable; never judge the file by eye instead, and never search the plugin cache for a copy, since it holds stale versions.`

// A validator that exits 0 and prints nothing did not run, for example because Node loaded it
// as the wrong module type. Reading that as "file invalid" or "file missing" sends the
// workflow off to rewrite a verdict that is fine, so the stewards are told to say so instead.
// The plugin folder, two levels up from the validator the planner passed; null without one.
// Station commands written with ${CLAUDE_PLUGIN_ROOT} (a media metric, a compare or fallback
// judge, a correction, a gate) get this folder in place of the variable before an agent sees
// them, because the variable is often empty in a workflow agent's shell.
const PLUGIN_ROOT = pluginRootFromValidator(A.validator)
const stationCommand = (command) => expandPluginRoot(command, PLUGIN_ROOT)
// True when the folder can stand in for the variable at all (an absolute path with no
// character the shell would read as more than text).
const PLUGIN_ROOT_USABLE = stationCommand('$CLAUDE_PLUGIN_ROOT') !== '$CLAUDE_PLUGIN_ROOT'

// The config of the item's kind in its station, or null when it has none.
const kindConfigOf = (item) => {
  if (!item || item.kind == null) return null
  const station = rawStationConfig(item)
  const kinds = Array.isArray(station.kinds) ? station.kinds : []
  return kinds.find((k) => k && k.id === item.kind) || null
}

// A note naming the plugin folder, for an item of a station kind whose packet or kind config names
// ${CLAUDE_PLUGIN_ROOT}: the packet, the run recipe or the agent's own instructions may carry
// such a command, and the agent's shell may not have the variable. Empty for every other item,
// so its prompts read exactly as before.
const pluginRootNote = (item) => {
  const kind = kindConfigOf(item)
  if (!PLUGIN_ROOT_USABLE || !kind) return ''
  const text = String(item.packet || '') + JSON.stringify(kind)
  if (!text.includes('CLAUDE_PLUGIN_ROOT')) return ''
  return `\n\nPlugin root: ${PLUGIN_ROOT}\nCLAUDE_PLUGIN_ROOT may be empty in your shell. Wherever the packet, the recipe or your instructions write \${CLAUDE_PLUGIN_ROOT} or $CLAUDE_PLUGIN_ROOT, use ${PLUGIN_ROOT} in its place.`
}

const SILENT_VALIDATOR = 'If the validator prints nothing at all, it is broken, not the file: say "validator printed nothing" in your detail.'

// The line the landing steward starts its detail with when the item's commits landed but its
// worktree still holds uncommitted changes, so it keeps the worktree and the branch.
// Step 1c of the land prompt compares the delivery head with the one the run expects. A head
// that moved means something committed on the delivery branch outside this run's landings, so the
// steward stops before rebasing or merging and starts its detail with the moved line.
const deliveryHeadCheck = () => (expectedDeliveryHead
  ? `   This run expects the delivery head at
     ${expectedDeliveryHead}
   If the SHA it prints does not start with that, the branch moved outside this run's
   landings, for example a cook committed in the delivery worktree instead of its own.
   Do NOT rebase, merge or clean up anything: return ok: false with detail starting
   with this exact line:
     delivery branch moved: expected ${expectedDeliveryHead}, found <the SHA it printed>`
  : `   This run has no expected delivery head on record, because no worktree step reported one,
   so put the SHA it prints in your detail and go on.`)

const teardownRefusal = (branch, worktreePath) => `teardown refused: ${branch} landed but ${worktreePath} still has uncommitted changes`

const stewardLandPrompt = (worktreePath, branch, reportPath, verdictPath, reportReconstruction, verdictReconstruction, reportCopy = worktreeCopyOf(worktreePath, reportPath)) => `
You are the Steward landing ONE finished, passed work item. Follow these steps in
order and stop at the first failure.

1. Stand-down contamination check — run:
     git -C ${A.repoRoot} status --porcelain
   Any modified or untracked file OUTSIDE .brigade/ is contamination. If you see
   one, do NOT land: return ok: false, contamination: true, and describe what you
   found in detail.

1b. Artifact check — run: head -3 ${verdictPath} and head -3 ${reportPath} to see
   what is there, then run the validator on each:
     ${VALIDATOR} '${verdictPath}'
     ${VALIDATOR} '${reportPath}'
   ${VALIDATOR_FALLBACK} ${SILENT_VALIDATOR}
   ${validOnlyWhen('The verdict', 'verdict')} The same goes for the report with
   (report). Treat any other output for a file as invalid, and handle an invalid
   artifact exactly like a missing one: a fenced frontmatter, a placeholder model, a
   FAIL or warn line or the wrong doc type all count. Handle each independently, self-
   healing instead of refusing when the workflow has handed you a reconstruction:
   - Verdict missing or invalid: do NOT land, and do NOT write a verdict.
     The verdict IS the authorization to merge, so writing one here would be
     manufacturing your own permission — the gate would then only ever say what
     this step wrote. A verdict that no inspector wrote is not a verdict.
     Return ok: false naming ${verdictPath} as missing or invalid, with the
     validator's line, so the planner can re-run the Inspector against the real diff.${verdictReconstruction
       ? ` Structured verdict data was handed to you; record it in your returned detail as UNVERIFIED context, but it does not authorize landing and must not be written to ${verdictPath}.`
       : ``}
${reportCopy ? `   - Report missing or invalid: first look for the cook's own report at the same place in
     the item worktree, where a cook whose shell started in the worktree may have written it.
     Run exactly this one command, unchanged apart from the validator path rule above. When the
     copy there passes the validator, it moves an invalid ${reportPath} aside to a .replaced
     name and copies the worktree file in; it never touches a report that already passes:
       ${recoverCopyCommand(reportPath, reportCopy, 'report', { replaceInvalid: true })}
     When it prints a recovered: line, the validator already passed that copy, so use it
     instead of rebuilding it: run the validator on ${reportPath} again, write no
     reconstruction, put the kept: and recovered: lines in your detail, and go on. When it
     prints no recovered: line, handle the report as below.
` : ''}   - Report missing or invalid: ${reportReconstruction
       ? `if the file exists but is invalid, first move it aside so the cook's own text survives. Run exactly this one command, unchanged; it picks ${reportPath}.invalid, or ${reportPath}.invalid-<n> with the next free n when an earlier rebuild already took that name:\n       if [ -e '${reportPath}' ]; then k='${reportPath}.invalid'; n=2; while [ -e "$k" ]; do k='${reportPath}.invalid-'"$n"; n=$((n + 1)); done; mv '${reportPath}' "$k" && echo "kept: $k"; fi\n     Then write the block below to ${reportPath}, since the cook returned this report but never wrote a valid file, and put the line \`reconstructed_by: steward\` inside its frontmatter so a later reader can tell it was recovered from a return value rather than written by the cook itself. A report records what happened; it does not authorize anything, which is why recovering one is safe where recovering a verdict is not. Then continue.\n\nREPORT RECONSTRUCTION:\n${reportReconstruction}`
       : `no structured cook data was handed to you for self-healing, so treat that as the artifact-missing outcome: do NOT land, return ok: false with detail naming the missing or invalid artifact and the validator's line.`}
   If either check already passed (the validator printed its ok line), skip its
   write — never overwrite a valid artifact with a reconstruction. If you wrote either
   reconstruction this run, name the path(s) you wrote in reconstructed (an array)
   in your return; otherwise return reconstructed: [] or omit it.

1c. Prove there is something to land, BEFORE touching anything.
   First read where the delivery branch stands:
     git -C ${deliveryWorktree()} rev-parse HEAD
${deliveryHeadCheck()}
   Then check the item branch.
   Every later check passes vacuously when the item branch carries no commits:
   the rebase says "up to date", \`merge --ff-only\` is a no-op, and step 6's
   ancestor check exits 0 because the branch tip IS the delivery tip. Cleanup then
   removes a worktree whose only copy of the work was never committed. That has
   already happened once, to 400 staged lines.
     git -C ${worktreePath} log --oneline ${A.deliveryBranch}..${branch}
   If that prints nothing, the item produced no commits. Do NOT rebase or land.
   Check whether the work merely went uncommitted:
     git -C ${worktreePath} status --porcelain
   - It prints anything: return ok: false, naming the branch, stating it carries no
     commits, and that the worktree holds uncommitted changes that must be preserved.
     Leave the branch and worktree exactly as they are.
   - It prints nothing: nothing can be lost. This is a no-op item, such as a packet
     whose premise proved false and resolved to zero file changes. Skip steps 2 to 5,
     run step 6's teardown (its ancestor check passes, since the branch adds nothing),
     run step 7, and return ok: true with detail stating the item carries no commits
     and landed nothing.

2. Rebase the item branch onto the delivery branch:
     git -C ${worktreePath} rebase ${A.deliveryBranch}

3. Fast-forward the delivery worktree onto the item branch:
     git -C ${deliveryWorktree()} merge --ff-only ${branch}

4. Capture the landed SHA range from step 3 as full SHAs, <tip before>..<tip after>, and
   return it as landedRange, even when a later step fails.

5. Update this item's status line in ${DISH_DIR}/PLAN.md to \`status: done\`.${reportReconstruction ? `
   If you wrote the report reconstruction in step 1b, the same edit adds
   reports/${reportPath.split('/').pop()} to this item's reconstructed: list: inside the brackets when
   the line already has reconstructed: [...], otherwise as
   \`, reconstructed: [reports/${reportPath.split('/').pop()}]\` just before the line's closing }.
   brigade-validate fails a rebuilt report that its done item does not list.` : ''}
   Before writing, assert the old status-line string for this item occurs exactly once
   in the file. If it occurs zero times or more than once, fail loudly and return
   ok: false rather than guessing which line to change.

6. Clean up — but confirm the item actually landed BEFORE tearing anything down.
   First evaluate the merge-check against the DELIVERY worktree, not repoRoot —
   repoRoot's HEAD is unrelated to the delivery branch, so a check (or \`branch -d\`)
   run with \`-C ${A.repoRoot}\` can report "not fully merged" even when step 3 already
   fast-forwarded the branch into delivery. Run:
     git -C ${deliveryWorktree()} merge-base --is-ancestor ${branch} ${A.deliveryBranch}
   If the \`--is-ancestor\` check exits non-zero, the branch is genuinely NOT merged —
   a real "didn't land" case. Do NOT delete the branch (never fall back to \`-D\`) and
   do NOT remove the worktree. Return ok: false with detail naming the branch and
   stating it was not contained in ${A.deliveryBranch}, leaving BOTH the branch and the
   worktree in place for investigation.
   Only if that check exits 0 — the branch tip IS contained in the delivery branch —
   read the worktree's state before removing anything:
     git -C ${worktreePath} status --porcelain
   If it prints anything, the commits landed but the worktree still holds changes that
   did not. Refuse the teardown: remove nothing, delete no branch, and leave both the
   branch and the worktree in place for the planner. Go on to step 7, then return
   ok: true with the landed range, starting detail with this exact line:
     ${teardownRefusal(branch, worktreePath)}
   Only when it prints nothing, tear down, worktree first then branch:
     ${releaseWorkspace(worktreePath)}
     git -C ${deliveryWorktree()} branch -d ${branch}
   The delete is run at the delivery worktree so its merge-check passes; it is safe
   because the ancestor check already proved the commits are in delivery.

7. Re-run the porcelain check:
     git -C ${A.repoRoot} status --porcelain
   A dirty tree after cleanup is not silent — record it in the detail you return.

You never run git add or git commit on anything, except the staged-work commit step,
never touch any file outside .brigade/ and git refs beyond what's listed above, and never
push.

Return the result per the steward schema.
`

// What the verdict file must say before the workflow lands on it. An inspector that returns a
// FAIL whose findings are all trivial still lands, and its file says verdict: FAIL with
// trivial_only: true, so that case accepts either verdict line.
const verdictAccepts = (verdictResult) => (verdictResult && verdictResult.trivialOnly
  ? 'verdict: PASS, or verdict: FAIL together with trivial_only: true'
  : 'verdict: PASS')

// The same dish file inside the item worktree, or null when the dish dir is not inside the repo.
// An agent whose shell started in the worktree and wrote the dish path as a relative path put
// its file here, so a valid one here is the agent's own work and can be copied over.
const worktreeCopyOf = (worktreePath, dishPath) => {
  const root = String(A.repoRoot || '').replace(/\/+$/, '')
  return root && typeof dishPath === 'string' && dishPath.startsWith(`${root}/`) ? worktreePath + dishPath.slice(root.length) : null
}

// One shell line that copies a worktree copy to the dish path when the validator prints its clean
// ok line for the copy. noclobber keeps it from writing over a file that turns up in between, and
// it prints "recovered: <copy>" when it copied. By default it only fills a missing dish file. With
// replaceInvalid it also takes the place of a dish file the validator rejects: that file moves to
// <dish path>.replaced, or .replaced-<n> with the next free n, and the line prints "kept: <name>".
// A valid dish file is never touched. The kept name avoids .invalid on purpose, because
// brigade-validate reads a <report>.invalid beside a report as the mark of a rebuild, and a
// recovered report is the cook's own.
const recoverCopyCommand = (dishPath, copy, doc, { replaceInvalid = false } = {}) => {
  const dir = dishPath.replace(/\/[^/]*$/, '')
  const ok = `grep -q '^ok .*(${doc})$'`
  const copyIn = `mkdir -p '${dir}' && (set -o noclobber; cat '${copy}' > '${dishPath}') && echo 'recovered: ${copy}'`
  if (!replaceInvalid) {
    return `if [ ! -e '${dishPath}' ] && [ -f '${copy}' ] && ${VALIDATOR} '${copy}' | ${ok}; then ${copyIn}; else echo 'no worktree copy used'; fi`
  }
  const keep = `{ [ ! -e '${dishPath}' ] || { k='${dishPath}.replaced'; n=2; while [ -e "$k" ]; do k='${dishPath}.replaced-'"$n"; n=$((n + 1)); done; mv '${dishPath}' "$k" && echo "kept: $k"; }; }`
  return `if [ -e '${dishPath}' ] && ${VALIDATOR} '${dishPath}' | ${ok}; then echo 'no worktree copy used: the dish file is already valid'; elif [ -f '${copy}' ] && ${VALIDATOR} '${copy}' | ${ok}; then ${keep} && ${copyIn}; else echo 'no worktree copy used'; fi`
}

// Checks that the inspector's verdict file is really on disk before anything lands. The
// workflow cannot read files itself, so a steward runs two commands and hands back their
// output word for word; the workflow then judges that output itself (judgeVerdictProbe), so
// no model is reading validator text to decide whether a verdict counts.
const verdictProbePrompt = (verdictPath, verdictCopy) => `
You are the Steward checking that an inspector's verdict file is on disk. You only look:${verdictCopy ? `
apart from the one copy the first command below may make,` : ''}
never create, edit, move or delete any file.
${verdictCopy ? `
First run exactly this one command, unchanged apart from the validator path rule below. When
the verdict is not at its path but a copy that brigade-validate accepts sits at the same place
in the item worktree, where an inspector whose shell started in the worktree wrote it, it
copies that file over so the verdict is not counted missing:
  ${recoverCopyCommand(verdictPath, verdictCopy, 'verdict')}
` : ''}
Run these two commands:
  awk 'NR==1 && /^---$/ {f=1; print; next} f {print} f && /^---$/ {exit}' '${verdictPath}'
  ${VALIDATOR} --json '${verdictPath}'
${VALIDATOR_FALLBACK}

Return:
- exists: true when the file is there, false when awk says it cannot open it.
- frontmatter: the awk command's stdout exactly as printed, or "" when it printed nothing.
- validatorOutput: the validator's stdout exactly as printed, unedited and unsummarized, or ""
  when it printed nothing. Do not interpret it; the workflow does.
- valid: your own reading, true only when the validator's JSON says ok: true.
- detail: one line saying what you saw, including any error from either command.${verdictCopy ? `
  When the first command printed a recovered: line, start detail with that line exactly.` : ''}
`

// Lines of a frontmatter block with trailing comments dropped, for exact key matches.
const frontLines = (text) => String(text || '').split('\n')
  .map((line) => line.replace(/\r$/, '').replace(/\s+#.*$/, '').trim())

// Judges a probe's return from the raw command output it carried. Returns one of:
//   hit      the file exists, the validator ran and passed it, and it says the accepted verdict
//   missing  the file is not on disk, so writing out the inspector's returned text is safe
//   invalid  the file is there but is not a landable verdict; never overwrite it
//   broken   the validator ran but printed nothing usable, so the file was never judged
const judgeVerdictProbe = (probe, verdictResult) => {
  if (!probe) return { state: 'missing', detail: 'probe returned no result' }
  if (probe.exists === false) return { state: 'missing', detail: probe.detail }
  if (typeof probe.validatorOutput !== 'string') {
    // An older steward that left out the raw output: fall back to its own reading.
    return probe.exists === true && probe.valid === true
      ? { state: 'hit', detail: probe.detail }
      : { state: probe.exists === true ? 'invalid' : 'missing', detail: probe.detail }
  }
  if (!probe.validatorOutput.trim()) {
    return { state: 'broken', detail: `brigade-validate printed nothing for an existing file (${probe.detail})` }
  }
  let parsed
  try {
    parsed = JSON.parse(probe.validatorOutput)
  } catch {
    return { state: 'broken', detail: `brigade-validate printed something that is not its JSON: ${probe.validatorOutput.trim().split('\n')[0].slice(0, 160)}` }
  }
  const result = parsed && Array.isArray(parsed.results) ? parsed.results[0] : null
  if (!result) return { state: 'broken', detail: 'brigade-validate --json returned no result for the file' }
  const problems = [...(result.problems || []), ...(result.warnings || [])]
  if (result.doc !== 'verdict') problems.unshift(`doc is ${result.doc ?? 'missing'}, not verdict`)
  const front = frontLines(probe.frontmatter)
  const accepted = front.includes('verdict: PASS') ||
    (!!(verdictResult && verdictResult.trivialOnly) && front.includes('verdict: FAIL') && front.includes('trivial_only: true'))
  if (!accepted) problems.push(`frontmatter does not say ${verdictAccepts(verdictResult)}`)
  return problems.length
    ? { state: 'invalid', detail: problems.join('; ') }
    : { state: 'hit', detail: probe.detail }
}

// The line the transcriber adds under a verdict it wrote out for the inspector, so a later
// reader knows the inspector wrote every other word but not the file.
const TRANSCRIBED_LINE = "Transcribed verbatim by the workflow from the inspector's return; the inspector's own write was refused."
const TRANSCRIBE_EOF = 'BRIGADE_VERDICT_EOF'

// A returned verdict text is worth writing out only when it is the verdict the workflow is
// about to land: it opens with frontmatter that says doc: verdict and an accepted verdict
// line, and no line of it could end the heredoc early.
const usableVerdictDoc = (doc, verdictResult) => {
  if (typeof doc !== 'string' || !doc.trim()) return false
  const lines = doc.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines[0].trim() !== '---') return false
  const end = lines.findIndex((line, n) => n > 0 && line.trim() === '---')
  if (end === -1) return false
  if (lines.some((line) => line.trim() === TRANSCRIBE_EOF)) return false
  const front = lines.slice(1, end).map((line) => line.replace(/\s+#.*$/, '').trim())
  if (!front.includes('doc: verdict')) return false
  if (front.includes('verdict: PASS')) return true
  return !!(verdictResult && verdictResult.trivialOnly) && front.includes('verdict: FAIL') && front.includes('trivial_only: true')
}

// The exact text the transcriber writes: the inspector's verdict as returned, then the
// attribution line as the last line.
const transcribedText = (doc) => `${doc.endsWith('\n') ? doc : `${doc}\n`}${TRANSCRIBED_LINE}\n`

// The workflow builds the whole heredoc, so the steward copies one command instead of
// retyping a file. The quoted delimiter keeps the shell from expanding anything inside.
const verdictTranscribePrompt = (verdictPath, doc) => `
You are the Steward writing out a verdict an inspector returned but could not save, because
its own Write call was refused. You do not judge, fix, reformat or add to its text: the
inspector wrote every word. The file must not exist yet: noclobber makes the shell refuse to
replace one, and a verdict file already on disk is never yours to overwrite. Run exactly this
one command with your Bash tool, unchanged:

set -o noclobber; cat > '${verdictPath}' <<'${TRANSCRIBE_EOF}'
${transcribedText(doc)}${TRANSCRIBE_EOF}

Then run: tail -1 '${verdictPath}'
Return ok: true when the command ran and that last line is the attribution line, otherwise
ok: false with the error in detail. If the shell refused because the file exists, return
ok: false and change nothing. Write no other file.
`

// Added to the second inspector's prompt when the first returned a verdict but no file.
const redoInspectorSentence = (verdictPath) => `A previous inspector returned a verdict without writing ${verdictPath}. Review the diff yourself and write the file with your Write tool before returning; nothing lands without it.`

// Where an earlier verdict is kept once a rework is on its way, so the rework's verdict never
// writes over it: reports/<item>-verdict.md becomes reports/<item>-verdict-<n>.md. The steward
// picks n on disk as the next free number, one above the highest kept file (1 when there is
// none), so a resumed or second execute run never writes over a verdict an earlier run kept.
const keptVerdictPrefix = (verdictPath) => verdictPath.replace(/\.md$/, '-')

// The kept path the steward reported, or null when it kept nothing.
const keptVerdictFrom = (detail, verdictPath) => {
  const said = `kept: ${keptVerdictPrefix(verdictPath)}`
  const at = detail.indexOf(said)
  if (at < 0) return null
  const n = detail.slice(at + said.length).match(/^(\d+)\.md/)
  return n ? `${keptVerdictPrefix(verdictPath)}${n[1]}.md` : null
}

// Moves the verdict the last attempt left to the next free kept name. The latest verdict then
// always sits at the usual path, and every earlier one survives beside it.
const keepVerdictPrompt = (verdictPath) => {
  const prefix = keptVerdictPrefix(verdictPath)
  return `
You are the Steward keeping an earlier inspector verdict before a rework is reviewed. Run
exactly this one command and nothing else:

n=1; for f in '${prefix}'*.md; do k=\${f#'${prefix}'}; k=\${k%.md}; case "$k" in ''|*[!0-9]*) ;; *) [ "$k" -ge "$n" ] && n=$((k + 1)) ;; esac; done; if [ -f '${verdictPath}' ] && [ ! -e '${prefix}'"$n".md ]; then mv '${verdictPath}' '${prefix}'"$n".md && printf 'kept: %s\\n' '${prefix}'"$n".md; else echo 'nothing to keep'; fi

Return ok: true with the exact line it printed as detail. Never edit, copy over or delete
any verdict file.
`
}

// The earlier verdicts a rework cook reads in full before writing anything; the findings
// above them in its prompt are only one-line summaries. Empty on a first attempt.
const earlierVerdictsBlock = (keptVerdicts) => (keptVerdicts.length === 0 ? '' : `
Earlier verdicts on this item, oldest first. Read each one in full before you write
anything:
${keptVerdicts.map((p) => `  ${p}`).join('\n')}
`)

// Every steward call after worktree creation goes through here: the staged-work commit,
// landing, the verdict probe and the transcriber. The busser at handoff goes through it too,
// with its own agent type: it is the same kind of mechanical shell work. Only the steward
// gets the pinned model; the busser's model is set in its own agent file.
// A job item's proxy and the inspector of its proxy report go through it as well, with effort
// null so they keep their own agent's default effort instead of the steward's low one. Champion
// review's blind judges do the same.
const stewardAgent = (label, phase, prompt, schema, agentType = POLICY.agents.steward, effort = STEWARD.effort) => guarded(label, () => structuredAgent(prompt, {
  label,
  phase,
  schema,
  agentType,
  ...(effort ? { effort } : {}),
  model: agentType === POLICY.agents.steward ? POLICY.stewardModel : undefined,
}))

// Cook attempts share a semaphore sized to the tier's parallelism budget.
// Inspector and steward calls are uncapped here — the runtime enforces its own
// global cap on those.
const maxParallelCooks = A.maxParallel ?? POLICY.maxParallel
let activeCooks = 0
const cookWaiters = []
const acquireCookSlot = () => new Promise((resolve) => {
  if (activeCooks < maxParallelCooks) {
    activeCooks += 1
    resolve()
  } else {
    cookWaiters.push(resolve)
  }
})
const releaseCookSlot = () => {
  activeCooks -= 1
  const next = cookWaiters.shift()
  if (next) {
    activeCooks += 1
    next()
  }
}

// The delivery branch is a single moving target: two landings racing its rebase
// and fast-forward would corrupt it. This promise chain is the mutex — every
// landing waits for the previous one to settle (pass or fail) before starting
// its own, so exactly one steward-land call is in flight at a time.
let landLock = Promise.resolve()
const withLandLock = (landFn) => {
  const turn = landLock.then(landFn, landFn)
  landLock = turn.then(() => {}, () => {})
  return turn
}

// Where the run expects the delivery branch to be when the next landing starts. The first
// worktree step that reports a head seeds it, and every landing moves it to the end of the range
// it landed. While a run is going, only its own landings should move the delivery branch: the
// Planner commits there only between runs, and a cook commits only on its own branch. So a
// landing that finds the head anywhere else stops the item for the Planner instead of landing on
// top of commits nobody reviewed. A resumed run seeds its own head the same way, so the check
// covers one run at a time.
let expectedDeliveryHead = null
const DELIVERY_MOVED = /^\s*delivery branch moved:/m
const seedDeliveryHead = (detail) => {
  if (expectedDeliveryHead) return
  const found = String(detail || '').match(/delivery head:\s*([0-9a-f]{7,64})\b/i)
  if (found) expectedDeliveryHead = found[1].toLowerCase()
}
// Runs inside the land lock, so the next landing's prompt already sees the new head. A landing
// that returns no range (an item with no commits) leaves the head where it was. One that moved
// the branch without saying so makes the next landing stop, which is the safe way to be wrong.
const noteLanding = (result) => {
  if (!result || DELIVERY_MOVED.test(String(result.detail || ''))) return
  const end = String(result.landedRange || '').match(/([0-9a-f]{7,64})\s*$/i)
  if (end) expectedDeliveryHead = end[1].toLowerCase()
}

// ---- Resource capacity and budgets ----
//
// An item can use shared resources (a GPU, a render slot, a spending budget). Execute never
// runs items past a resource's capacity or budget: it counts holds in-process, the way the cook
// semaphore above counts cooks, and the cook running an item takes and releases the matching
// brigade-coord lease, so other dishes see the hold too. A resource name on an item means the
// plan's budget of that name first (args.budgets, leased per dish as <dish>.<name>), then its
// station's `resources` entry (shared by every dish under its own name). With no resources
// anywhere, nothing here runs and every prompt reads as before.
//
// The counts start from `brigade-coord res-status --json`, which the planner passes as
// args.resourceStatus, so a re-invoked dish sees what earlier runs and other dishes still hold
// and what budgets already spent. An item that would go past a budget, or needs more than a
// resource's whole limit, is blocked at once and the rest of the dish carries on. An item
// waiting on another item of this run waits until that one is done; one waiting on holds other
// dishes own polls every few minutes and is blocked after leases.waitMinutes (default 30).

const resourceConfig = () => (A.overrides && A.overrides.config ? A.overrides.config : A.overrides || {})
const LEASE_WAIT_MINUTES = (() => {
  const leases = resourceConfig().leases
  const minutes = leases && leases.waitMinutes
  return typeof minutes === 'number' && minutes > 0 ? minutes : 30
})()
const RESOURCE_POLL_MINUTES = Math.min(5, LEASE_WAIT_MINUTES)
const COORD = A.validator
  ? `'${String(A.validator).replace(/\/[^/]*$/, '')}/brigade-coord'`
  : '"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord"'
const resourceRunDir = (item) => `${DISH_DIR}/runs/${item.slug}`
const sameDir = (a, b) => String(a || '').replace(/\/+$/, '') === String(b || '').replace(/\/+$/, '')

function planBudgets() {
  return Array.isArray(A.budgets) ? A.budgets.filter((b) => b && typeof b.name === 'string') : []
}

function stationResources(stationId) {
  const config = !stationId || stationId === DISH_STATION ? resourceConfig() : stationConfig(stationId)
  return Array.isArray(config.resources) ? config.resources : []
}

// What one resource name means for one item, or null when nothing defines it.
function resourceDefinition(item, name) {
  const budget = planBudgets().find((b) => b.name === name)
  if (budget) return { name, lease: `${dishSlug()}.${name}`, kind: 'budget', limit: Number(budget.limit), unit: budget.unit || null }
  const resource = stationResources(stationOf(item)).find((r) => r && r.name === name)
  if (!resource) return null
  return { name, lease: name, kind: resource.kind, limit: resource.kind === 'mutex' ? 1 : Number(resource.limit), unit: resource.unit || null }
}

// The resources one item needs, with any problem that makes the item impossible to run.
function resourceNeeds(item) {
  const needs = []
  const errors = []
  const listed = item && Array.isArray(item.resources) ? item.resources : []
  for (const entry of listed) {
    const name = entry && typeof entry.name === 'string' ? entry.name : ''
    const amount = entry && entry.amount != null ? Number(entry.amount) : 1
    const def = name ? resourceDefinition(item, name) : null
    if (!def) {
      errors.push(`item ${item.slug} uses resource ${JSON.stringify(name)}, which no plan budget or station resource defines`)
      continue
    }
    if (!(amount > 0)) errors.push(`item ${item.slug} needs a positive amount of ${name}`)
    else if (!['mutex', 'capacity', 'budget'].includes(def.kind)) errors.push(`resource ${name} has kind ${JSON.stringify(def.kind)}; use mutex, capacity or budget`)
    else if (!(def.limit > 0)) errors.push(`resource ${name} has no positive limit`)
    else if (def.kind === 'mutex' && amount !== 1) errors.push(`item ${item.slug} needs ${amount} of mutex ${name}; a mutex is held whole`)
    else {
      const same = needs.find((n) => n.lease === def.lease)
      if (same) same.amount += amount
      else needs.push({ ...def, amount })
    }
  }
  return { needs, errors }
}

function resourceErrors(items) {
  return (Array.isArray(items) ? items : []).flatMap((item) => (item ? resourceNeeds(item).errors : []))
}

// In-process state per lease: held by items of this run, held by anyone else, and drawn so far.
const RESOURCES = {}
let resourceStatus = A.resourceStatus && Array.isArray(A.resourceStatus.resources) ? A.resourceStatus : { resources: [] }
const ownRunDirs = () => (Array.isArray(A.items) ? A.items : []).filter(Boolean).map(resourceRunDir)

// Reads one lease's line from res-status: holds by other dishes (or earlier, dead runs of
// items that are not ours now) count as taken, and a budget starts from what is already drawn.
// A record whose kind, limit or unit disagrees with this dish's declaration blocks its items,
// because the cook's acquire would be refused anyway.
function seedResource(state, def) {
  const entry = resourceStatus.resources.find((r) => r && r.name === def.lease)
  if (!entry) return
  if (entry.invalid) {
    state.mismatch = 'has an unreadable lease record; run brigade-coord res-status'
    return
  }
  if (entry.kind !== def.kind || Number(entry.limit) !== def.limit || (def.unit && entry.unit !== def.unit)) {
    state.mismatch = `is recorded as ${entry.kind} with limit ${entry.limit}${entry.unit ? ` ${entry.unit}` : ''}, but this dish declares ${def.kind} with limit ${def.limit}${def.unit ? ` ${def.unit}` : ''}`
    return
  }
  state.mismatch = null
  const mine = ownRunDirs()
  const holds = Array.isArray(entry.holds) ? entry.holds : []
  state.external = holds.filter((h) => !mine.some((dir) => sameDir(dir, h.run_dir))).reduce((sum, h) => sum + (Number(h.amount) || 0), 0)
  if (def.kind === 'budget') {
    state.drawn = Math.max(Number(entry.drawn) || 0, state.seedDrawn + state.ownDrawn)
    // Budget another dish has set aside but not drawn yet: it leaves less room, so an item waits for it.
    state.reserved = holds
      .filter((h) => h.state === 'reserved' && !mine.some((dir) => sameDir(dir, h.run_dir)))
      .reduce((sum, h) => sum + (Number(h.amount) || 0), 0)
  }
}

function resourceState(def) {
  if (!RESOURCES[def.lease]) {
    RESOURCES[def.lease] = { held: 0, external: 0, drawn: 0, reserved: 0, seedDrawn: 0, ownDrawn: 0, mismatch: null }
    seedResource(RESOURCES[def.lease], def)
    RESOURCES[def.lease].seedDrawn = RESOURCES[def.lease].drawn
  }
  return RESOURCES[def.lease]
}

const unitText = (need) => (need.unit ? ` ${need.unit}` : '')

// Why an item can never get its resources in this run, or null.
function resourceRefusal(needs) {
  for (const need of needs) {
    const state = resourceState(need)
    if (state.mismatch) return `resource ${need.name} ${state.mismatch}`
    if (need.kind === 'budget' && state.drawn + need.amount > need.limit) {
      return `budget ${need.name} is spent: ${Math.max(0, need.limit - state.drawn)} of ${need.limit}${unitText(need)} left, and the item needs ${need.amount}`
    }
    if (need.kind !== 'budget' && need.amount > need.limit) return `the item needs ${need.amount} of ${need.name}, more than its whole limit of ${need.limit}${unitText(need)}`
  }
  return null
}

const resourceFits = (need) => {
  const state = resourceState(need)
  return need.kind === 'budget' ? state.drawn + state.reserved + need.amount <= need.limit : state.external + state.held + need.amount <= need.limit
}
// True when the room this need is waiting for is held by items of this run, which always finish.
const freesInRun = (need) => {
  const state = resourceState(need)
  return need.kind !== 'budget' && state.held > 0 && state.external + need.amount <= need.limit
}

let resourceWaiters = []
const nextResourceRelease = () => new Promise((resolve) => { resourceWaiters.push(resolve) })
const wakeResourceWaiters = () => {
  const waiting = resourceWaiters
  resourceWaiters = []
  for (const resolve of waiting) resolve()
}

const resourcePollPrompt = () => `
You are the Steward checking shared resources for an item that is waiting on other dishes.
Run exactly this one command, with a Bash timeout of 600000 ms, and change nothing:

  sleep ${RESOURCE_POLL_MINUTES * 60}; ${COORD} --repo '${A.repoRoot}' res-status --json

Return ok: true with the command's JSON output, exactly as printed, as detail. If it fails,
return ok: false with the error as detail.
`

// One poll at a time, shared by every waiting item: a steward sleeps, then reads res-status.
let resourcePoll = null
let resourcePolls = 0
function pollResources() {
  if (!resourcePoll) {
    resourcePolls += 1
    resourcePoll = stewardAgent(`resources:poll:${resourcePolls}`, 'Cook', resourcePollPrompt(), SCHEMA_STEWARD_RETURN)
      .then((out) => {
        const text = out && typeof out.detail === 'string' ? out.detail : ''
        const start = text.indexOf('{')
        const end = text.lastIndexOf('}')
        let parsed = null
        try {
          parsed = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : null
        } catch {
          parsed = null
        }
        if (parsed && Array.isArray(parsed.resources)) {
          resourceStatus = parsed
          for (const lease of Object.keys(RESOURCES)) {
            const def = { lease, ...RESOURCES[lease].def }
            if (RESOURCES[lease].def) seedResource(RESOURCES[lease], def)
          }
        } else {
          blog('planner', `resource poll returned no res-status JSON: ${text.split('\n')[0].slice(0, 160)}`)
        }
      })
      .finally(() => { resourcePoll = null })
  }
  return resourcePoll
}

// Waits until every resource the item needs has room, then counts the item's holds. Returns
// { needs } when it may run (needs is empty for an item with no resources), or { blocked }.
async function takeResources(item) {
  const { needs } = resourceNeeds(item)
  if (!needs.length) return { needs }
  for (const need of needs) resourceState(need).def = { name: need.name, kind: need.kind, limit: need.limit, unit: need.unit }
  let waited = 0
  let said = false
  for (;;) {
    const refusal = resourceRefusal(needs)
    if (refusal) return { blocked: refusal }
    if (breakerTripped) return { blocked: `circuit breaker: ${breakerReason}` }
    if (needs.every(resourceFits)) {
      for (const need of needs) {
        const state = resourceState(need)
        if (need.kind === 'budget') {
          state.drawn += need.amount
          state.ownDrawn += need.amount
        } else {
          state.held += need.amount
        }
      }
      return { needs }
    }
    const busy = needs.filter((need) => !resourceFits(need)).map((need) => need.name).join(', ')
    if (needs.every((need) => resourceFits(need) || freesInRun(need))) {
      if (!said) blog('cook', `${item.slug} waits for ${busy}, held by another item of this dish`)
      said = true
      await nextResourceRelease()
      continue
    }
    if (waited >= LEASE_WAIT_MINUTES) {
      return { blocked: `waited ${waited} minutes for ${busy}, held by other dishes (leases.waitMinutes is ${LEASE_WAIT_MINUTES}); see brigade-coord res-status` }
    }
    blog('cook', `${item.slug} waits for ${busy}, held by other dishes (${waited} of ${LEASE_WAIT_MINUTES} minutes)`)
    await pollResources()
    waited += RESOURCE_POLL_MINUTES
  }
}

const resourceAcquireLine = (need, item) => `${COORD} --repo '${A.repoRoot}' res-acquire ${need.lease} ${dishSlug()} --kind ${need.kind} --amount ${need.amount}${need.kind === 'mutex' ? '' : ` --limit ${need.limit}`}${need.unit ? ` --unit '${need.unit}'` : ''} --run-dir '${resourceRunDir(item)}'`
const resourceReleaseLine = (need, item) => `${COORD} --repo '${A.repoRoot}' res-release ${need.lease} ${dishSlug()} --run-dir '${resourceRunDir(item)}'`

// The lease lines added to a cook's prompt, or '' for an item with no resources.
function resourceBlock(item) {
  const { needs } = resourceNeeds(item)
  if (!needs.length) return ''
  return `

SHARED RESOURCES: this item uses resources other dishes may hold too. The workflow has
checked there is room; the lease is what makes the hold real. Before your first edit, take
every lease below, in order:
${needs.map((need) => `  ${resourceAcquireLine(need, item)}`).join('\n')}
If an acquire exits non-zero it was refused: run the res-release line of every lease you
already took, do no work, and return status: blocked with a blockedReason that starts
"resource refused:" followed by the command's output. Never retry a refused acquire and never
lease under another name.
While you work, run touch '${resourceRunDir(item)}/heartbeat' after each verification command.
Before you return, done or blocked, release every lease you took:
${needs.map((need) => `  ${resourceReleaseLine(need, item)}`).join('\n')}`
}

// A proxy runs a background job and owns its leases through the job's run folder, so execute
// leaves them to it (and to brigade-coord res-break --dead once the run is over).
const isProxyAgent = (agentType) => /proxy/i.test(String(agentType || ''))

const resourceReleasePrompt = (item, needs) => `
You are the Steward cleaning up after a cook that ended without returning (it died or ran out
of turns), so the shared resource leases it took may still be held. Run each line once and
change nothing else. Exit code 4 means that lease was never taken or is already released,
which is fine.

${needs.map((need) => `  ${resourceReleaseLine(need, item)}`).join('\n')}

Return ok: true when every line exited 0 or 4, with their output as detail; otherwise
ok: false with the failing output as detail.
`

// Gives back what takeResources counted once a cook attempt is over: capacity returns, a budget
// stays drawn. When the cook died or hit its turn cap it never released its file leases, so a
// steward releases them here, unless the item ran on a proxy, which owns its own.
async function giveBackResources(item, taken, cookResult, agentType, attemptIndex) {
  if (!taken || !taken.needs || !taken.needs.length) return
  for (const need of taken.needs) {
    if (need.kind !== 'budget') resourceState(need).held -= need.amount
  }
  wakeResourceWaiters()
  if (cookResult || isProxyAgent(agentType)) return
  const out = await stewardAgent(`resources:release:${item.slug}:${attemptIndex}`, 'Cook', resourceReleasePrompt(item, taken.needs), SCHEMA_STEWARD_RETURN)
  blog('steward', out && out.ok
    ? `released ${item.slug}'s resource leases after its cook ended without a result`
    : `could not release ${item.slug}'s resource leases: ${out ? out.detail : 'no result'}; brigade-coord res-status shows them`)
}

// Keeps the verdict an earlier attempt left at verdictPath under the next free number, before a
// rework writes a new one there. Returns the kept path when there is a file to read, else null.
async function keepPreviousVerdict(item, verdictPath, attemptIndex) {
  const out = await stewardAgent(`keep-verdict:${item.slug}:${attemptIndex}`, 'Cook', keepVerdictPrompt(verdictPath), SCHEMA_STEWARD_RETURN)
  const detail = out && typeof out.detail === 'string' ? out.detail : ''
  blog('steward', `keep verdict ${item.slug} before attempt ${attemptIndex + 1}: ${detail || 'steward returned no result'}`)
  return keptVerdictFrom(detail, verdictPath)
}

// The runtime rejects agent() when a subagent ends without its structured return —
// a turn cap hit mid-report, a dead agent, a schema it never called. One item's
// rejection must not abort every other item in the run: guard each call so it
// resolves to null, which every call site below already treats as a failed
// attempt (cook, inspector) or a failed step (steward).
const guarded = (label, call) => call().catch((err) => {
  blog('blocked', `${label} returned no structured result: ${err && err.message ? err.message : String(err)}`)
  return null
})

let ladderExhausts = 0
let totalInspectorFails = 0
let breakerTripped = false
let breakerReason = null

// The harness kills the whole run when a subagent finishes without calling StructuredOutput.
// That failure is not ours to fix (it is an open SDK issue), it is not retryable, and it does
// not get cheaper on the next item — one dish burned roughly 900k subagent tokens across five
// of these before anyone noticed. So: catch it, trip the breaker on the FIRST one, and let the
// run wind down reporting what actually landed instead of crashing on top of it.
let structuredOutputFails = 0

const isStructuredOutputFailure = (err) => {
  const msg = err && err.message ? String(err.message) : String(err || '')
  return /StructuredOutput/i.test(msg)
}

const structuredAgent = async (prompt, opts) => {
  try {
    return await agent(prompt, opts)
  } catch (err) {
    if (!isStructuredOutputFailure(err)) throw err
    structuredOutputFails += 1
    blog('blocked', `${opts && opts.label ? opts.label : 'agent'} finished without calling StructuredOutput — its work may still be on disk`)
    if (!breakerTripped) {
      breakerTripped = true
      breakerReason =
        'a subagent completed without calling StructuredOutput. This is a harness-level failure, ' +
        'not a packet problem, and retrying the Workflow reproduces it. Check the item branches and ' +
        'dish reports/ — cook work usually survives even though the return did not — then land what ' +
        'is there by hand and run the remaining cooks as direct Agent subagents instead.'
      blog('blocked', `circuit breaker tripped: ${breakerReason}`)
    }
    return null
  }
}

const recordInspectorFail = (slug) => {
  totalInspectorFails += 1
  blog('inspector', `inspector FAIL recorded for ${slug} (${totalInspectorFails} total)`)
  if (!breakerTripped && totalInspectorFails >= POLICY.circuitBreaker.maxTotalFails) {
    breakerTripped = true
    breakerReason = `total inspector FAILs reached ${POLICY.circuitBreaker.maxTotalFails}`
    blog('blocked', `circuit breaker tripped: ${breakerReason}`)
  }
}

const recordLadderExhaust = (slug) => {
  ladderExhausts += 1
  blog('blocked', `ladder exhausted for ${slug} (${ladderExhausts} items so far)`)
  if (!breakerTripped && ladderExhausts >= POLICY.circuitBreaker.maxLadderExhausts) {
    breakerTripped = true
    breakerReason = `${ladderExhausts} items exhausted their escalation ladder`
    blog('blocked', `circuit breaker tripped: ${breakerReason}`)
  }
}

const emptyLedgerEntry = (slug, status, blockedReason) => ({
  slug,
  status,
  attempts: [],
  landedRange: null,
  reportPath: null,
  verdictPath: null,
  findings: [],
  blockedReason: blockedReason || null,
  reconstructed: [],
})

// ---- Champion review ----
//
// An item whose kind sets compare: champion is judged against the current best before its
// output can be promoted. Once the item passes its inspector, a steward runs
// brigade-champion prepare, which checks the bar's metric gates and seals a random pairing
// of the new output and the current champion, labelled only A and B. Blind judges then score
// both sides, one per station review lens: a comparative inspector agent, or a local command
// when the kind names one. After the item lands, still inside the land lock, a steward takes
// the champion.<target> lease, decides with brigade-champion decide and records the result,
// which promotes only a winner and keeps the previous champion as superseded so the human
// can revert at handoff. The Planner passes item.champion = { target, bar, challenger,
// challengerPack, metrics, seed? }. Items of any other kind never reach any of this.

const CHAMPION_REVIEW = []
const SCRIPT_DIR = A.validator ? String(A.validator).replace(/\/[^/]*$/, '') : null
// Its own quoting helper, because this block runs before the shared one further down is defined.
const championQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const CHAMPION_BIN = SCRIPT_DIR ? championQuote(SCRIPT_DIR + '/brigade-champion') : '${CLAUDE_PLUGIN_ROOT}/scripts/brigade-champion'
const COORD_BIN = SCRIPT_DIR ? championQuote(SCRIPT_DIR + '/brigade-coord') : '${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord'

// The scope gate runs after a cook commits and before any inspector is dispatched. brigade-scope
// checks two things a cook is told never to do: change a file outside its packet's list, and
// delete, remove or disable a test. A steward runs the one command and hands its output back word
// for word; judgeScopeGate reads the exit lines here, so no model decides whether the gate held.
// A file outside the packet fails the attempt with one blocking finding per flagged path, and the
// next rung of the ladder reworks it. A weakened test does not: a legitimate refactor (merging two
// test files, folding cases into a table) reads the same, and the cook cannot mark the item
// drops_tests, so an automatic rework could climb the whole ladder for nothing. Test flags go to
// the inspector instead, which must rule on each one. An output with no exit lines means the gate
// could not run (the script missing, say), and inspection goes ahead as before, where the
// inspector runs brigade-scope too.
const SCOPE_BIN = SCRIPT_DIR ? championQuote(SCRIPT_DIR + '/brigade-scope') : '"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-scope"'

const scopeGatePrompt = (item, worktreePath, branch) => {
  const args = `--base ${championQuote(A.deliveryBranch)} --head ${championQuote(branch)} ${championQuote(`${DISH_DIR}/PLAN.md`)} ${championQuote(item.slug)}`
  return `
You are the Steward running the scope gate on ONE cooked work item. You only run one command:
never create, edit, move or delete any file, and never change git state.

Run exactly this one command, unchanged:
  cd ${championQuote(worktreePath)} && ${SCOPE_BIN} ${args}; echo "scope exit: $?"; ${SCOPE_BIN} --tests ${args}; echo "tests exit: $?"

Return ok: true, with detail set to everything the command printed, stdout and stderr, exactly as
printed: unedited, unsummarized, every line. Do not interpret it, retry it or fix anything it
reports; the workflow reads it.
`
}

const SCOPE_FLAG = /^(out of scope|contract-owned): (\S+)/
const TEST_FLAG = /^(test deleted|tests removed|test disabled): (\S+)/
const SCOPE_FIX = {
  'out of scope': 'revert this change; the packet does not list this path',
  'contract-owned': 'revert this change; a contract item owns this path',
}

// Judges the gate's raw output. Returns one of:
//   pass     both checks exited 0
//   fail     the scope check exited 1 and named paths outside the packet; findings hold one
//            blocking entry per path
//   flagged  scope held, but the tests check exited 1; testFlags holds its lines for the inspector
//   unknown  the output carries no usable exit lines, so the gate did not run
// Every state but fail carries testFlags, empty when nothing was flagged.
const judgeScopeGate = (gate) => {
  const out = gate && typeof gate.detail === 'string' ? gate.detail : ''
  const exitOf = (name) => {
    const m = out.match(new RegExp(`^${name} exit: (\\d+)\\s*$`, 'm'))
    return m ? Number(m[1]) : null
  }
  const scope = exitOf('scope')
  const tests = exitOf('tests')
  const lines = out.split('\n').map((line) => line.trim())
  const flags = lines.filter((line) => SCOPE_FLAG.test(line))
  const testFlags = tests === 1 ? lines.filter((line) => TEST_FLAG.test(line)) : []
  if (scope === 1 && flags.length) {
    const findings = flags.map((line, k) => {
      const [, kind, where] = line.match(SCOPE_FLAG)
      return { id: `S${k + 1}`, severity: 'blocking', location: where, summary: `scope gate: ${line} (${SCOPE_FIX[kind]})` }
    })
    return { state: 'fail', findings, detail: flags.join('; ') }
  }
  if (scope === 0 && testFlags.length) return { state: 'flagged', testFlags, detail: testFlags.join('; ') }
  if (scope === 0 && tests === 0) return { state: 'pass', testFlags, detail: 'scope and tests hold' }
  const first = out.trim().split('\n')[0] || 'no output'
  return { state: 'unknown', testFlags, detail: `scope exit ${scope ?? 'missing'}, tests exit ${tests ?? 'missing'}: ${first.slice(0, 160)}` }
}

// What the inspector reads when the tests check flagged something. It rules on every line: the
// check counts test cases by line pattern, so it cannot tell a deleted test from a moved one.
const testFlagsBlock = (testFlags) => testFlags.length ? `
The scope gate's tests check flagged this diff for weakened tests:
${testFlags.map((line) => `  - ${line}`).join('\n')}
Rule on every line. Each is a Blocking finding unless the diff shows the same behaviour is still
tested somewhere else (the cases moved to another file, or folded into a table-driven test); then
name where in the verdict body. A skip or focus marker added to a test is always Blocking.
` : ''

const SCHEMA_CHAMPION_PREPARE = { type: 'object', required: ['ok', 'gates', 'pairs', 'detail'], properties: { ok: { type: 'boolean' }, gates: { enum: ['pass', 'fail'] }, gateDetail: { type: 'string' }, champion: { type: ['string', 'null'] }, pairing: { type: ['string', 'null'] }, pairs: { type: 'array', items: { type: 'object', required: ['pair_id', 'a_pack', 'b_pack'], properties: { pair_id: { type: 'string' }, a_pack: { type: 'string' }, b_pack: { type: 'string' } } } }, missingLabel: { type: ['string', 'null'] }, detail: { type: 'string' } } }
const SCHEMA_JUDGE_COMMAND = { type: 'object', required: ['exitCode', 'valid', 'detail'], properties: { exitCode: { type: 'integer' }, valid: { type: 'boolean' }, outcome: { type: 'string' }, detail: { type: 'string' } } }
const SCHEMA_CHAMPION_PROMOTE = { type: 'object', required: ['ok', 'outcome', 'detail'], properties: { ok: { type: 'boolean' }, outcome: { enum: ['WIN', 'LOSE', 'TIE', 'none'] }, champion: { type: ['string', 'null'] }, previous: { type: ['string', 'null'] }, detail: { type: 'string' } } }

// The station config an item runs under, as brigade-config resolved it.
const rawStationConfig = (item) => {
  const stationId = stationOf(item)
  if (!stationId || stationId === DISH_STATION) return (A.overrides && (A.overrides.config || A.overrides)) || {}
  return stationConfig(stationId)
}

// The item's compare setting as one shape, or null when its kind does not compare.
const compareSpecFor = (item) => {
  if (item.kind == null) return null
  const station = rawStationConfig(item)
  const kind = kindConfigOf(item)
  const compare = kind ? kind.compare : null
  if (compare === 'champion') return { agent: null, command: null, requireLabels: [], fallback: null }
  if (!compare || typeof compare !== 'object' || compare.mode !== 'champion') return null
  const named = (v) => (typeof v === 'string' && v ? v : null)
  const fallback = compare.fallback && typeof compare.fallback === 'object' && (named(compare.fallback.agent) || named(compare.fallback.command))
    ? { agent: named(compare.fallback.agent), command: named(compare.fallback.command) }
    : null
  return {
    agent: named(compare.agent),
    command: named(compare.command),
    requireLabels: Array.isArray(compare.requireLabels) ? compare.requireLabels.filter(named) : [],
    fallback,
  }
}

// One critic per station review lens unless review.compare.critics says how many; with no
// station lenses, one critic looks at the whole bar.
const championCritics = (item) => {
  const review = rawStationConfig(item).review || {}
  const lenses = Array.isArray(review.lenses) && review.lenses.some((l) => l && typeof l.id === 'string')
    ? review.lenses.filter((l) => l && typeof l.id === 'string')
    : [{ id: 'overall', title: 'Overall', lens: 'Score every dimension of the bar as a whole.' }]
  const settings = review.compare || {}
  const count = Number.isInteger(settings.critics) && settings.critics > 0 ? settings.critics : lenses.length
  const seen = {}
  return Array.from({ length: count }, (_, i) => {
    const lens = lenses[i % lenses.length]
    seen[lens.id] = (seen[lens.id] || 0) + 1
    return { ...lens, file: seen[lens.id] > 1 ? lens.id + '-' + seen[lens.id] : lens.id }
  })
}

// Whether the operator has turned gating on, and whether reviewers may read media bytes.
const championSettings = (item) => {
  const review = rawStationConfig(item).review || {}
  return { gating: !!(review.compare && review.compare.gating === true), metadataOnly: review.outputsRead === 'metadata' }
}

// A seed from the run stamp and the item, so a run that names none still gets its own pairing.
const championSeed = (item) => {
  if (item.champion && Number.isInteger(item.champion.seed)) return item.champion.seed
  let h = 2166136261
  for (const ch of String(A.now) + '|' + item.slug) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  return h
}

const championDir = (item) => DISH_DIR + '/compare/' + item.slug

const championPreparePrompt = (item, spec) => {
  const c = item.champion
  const labels = spec.requireLabels.length ? ' --require-labels ' + championQuote(spec.requireLabels.join(',')) : ''
  return `
You are the Steward sealing the pairing for a blind champion review. Run exactly this command,
once, and change nothing else:

  ${CHAMPION_BIN} prepare --dish-dir ${championQuote(DISH_DIR)} --item ${championQuote(item.slug)} --target ${championQuote(c.target)} --challenger ${championQuote(c.challenger)} --challenger-pack ${championQuote(c.challengerPack)} --bar ${championQuote(c.bar)} --metrics ${championQuote(c.metrics)} --seed ${championSeed(item)} --out ${championQuote(championDir(item) + '/pairing.json')}${labels} --json

If CLAUDE_PLUGIN_ROOT is empty in your shell, use ${A.repoRoot}/scripts/brigade-champion when that exists.
It prints one JSON object. Copy its gates, gateDetail, champion, pairing, pairs and missingLabel
into your return as they are, with ok: true. Never open the pairing file and never say which
side is which. If the command is missing or fails, return ok: false, gates "fail", pairs [] and
its error in detail.
`
}

const comparativePrompt = (item, pair, critic, verdictPath, metadataOnly) => `${stationLine(item)}
You are the Inspector in Mode 5, Comparative. Judge two outputs, labelled only A and B, against
the quality bar, through one lens. Never ask for, look for or guess which side is the current
champion, which is new, or what changed: you are given nothing that says so, on purpose.

Quality bar: ${item.champion.bar}
Pack A: ${pair.a_pack}
Pack B: ${pair.b_pack}
Lens: ${critic.id}: ${critic.lens || critic.title || ''}
${metadataOnly ? 'This station reads outputs as metadata only: read manifest metadata, text and metric files, and never open image, audio or video files.\n' : ''}Stamp for verdict frontmatter (created:): ${A.now}
Write your verdict to: ${verdictPath}

Score every dimension of the bar from 1 to 5 for A and for B, using its anchors. List the bar's
blockers you see, each starting "A: " or "B: ". Rule WIN, LOSE or TIE for A against B: PASS for
WIN or TIE, FAIL with one finding per dimension A scored lower on for LOSE. Locations may name a
media position such as clip.mp4@00:03.2 or frame 48. Put the comparison block in the verdict
frontmatter and the full verdict text in verdictDoc when you return.

Verdict schema, follow this shape exactly:
${MD_SCHEMA_BLOCKS.verdict}
`

const judgeCommandPrompt = (item, pair, critic, command, verdictPath) => `
You are the Steward running a local comparison judge. Run exactly this command, once, and change
nothing else:

  ${stationCommand(command)} --bar ${championQuote(item.champion.bar)} --a ${championQuote(pair.a_pack)} --b ${championQuote(pair.b_pack)} --lens ${championQuote(critic.id)} --out ${championQuote(verdictPath)}

Put its exit status in exitCode. Only when it exited 0, validate what it wrote:
  ${VALIDATOR} ${championQuote(verdictPath)} --json
and set valid: true only when that output has an ok line naming the file and no FAIL line; copy
comparison.outcome from the file's frontmatter into outcome. Otherwise valid: false. Put the
last lines of the judge's output in detail.
`

const championPromotePrompt = (item, review) => {
  const c = item.champion
  // Resource names are lowercase letters, digits, dots, dashes and underscores, so no colon.
  const lease = championQuote('champion.' + String(c.target).toLowerCase().replace(/[^a-z0-9._-]/g, '-'))
  const decision = championQuote(DISH_DIR + '/champions/' + c.target + '-decision.json')
  return `
You are the Steward recording a champion review. The land lock is already held for you. Run these
steps in order and change nothing else:

1. Take the lease on the target:
     ${COORD_BIN} res-acquire ${lease} ${championQuote(dishSlug())} --kind mutex --amount 1 --limit 1 --run-dir ${championQuote(championDir(item))}
   If it is refused, stop: return ok: false, outcome "none", detail "lease busy" and its output.
2. Decide:
     ${CHAMPION_BIN} decide --pairing ${championQuote(review.pairing || championDir(item) + '/pairing.json')} --verdicts ${championQuote(championDir(item) + '/verdicts')} --bar ${championQuote(c.bar)} --metrics ${championQuote(c.metrics)} --target ${championQuote(c.target)} --json > ${decision}
3. Record (it promotes only a WIN and keeps the previous champion as superseded):
     ${CHAMPION_BIN} record --dish-dir ${championQuote(DISH_DIR)} --decision ${decision} --judge ${championQuote(review.judge)} --judge-validated ${review.judgeValidated ? 'true' : 'false'}
4. Always release the lease, even when step 2 or 3 failed:
     ${COORD_BIN} res-release ${lease} ${championQuote(dishSlug())}

If CLAUDE_PLUGIN_ROOT is empty in your shell, use the same scripts under ${A.repoRoot}/scripts.
Return ok: true when decide and record ran, outcome from the decision file, champion (the recipe
id the target's champion record names now, or null), previous (the record's previous, or null)
and a one-line detail. Any failure: ok: false with the error in detail.
`
}

// Runs the judges for one item before it lands. Returns null for items that do not compare or
// whose comparison was skipped, { failed, reason } when the item must stop, or the review to
// finish after landing.
async function prepareChampionReview(item) {
  const spec = compareSpecFor(item)
  if (!spec) return null
  const c = item.champion || {}
  const settings = championSettings(item)
  const entry = (outcome, judge, note) => {
    CHAMPION_REVIEW.push({ item: item.slug, target: c.target || null, outcome, champion: null, previous: null, judge, judge_validated: settings.gating, note })
    blog('inspector', 'champion review for ' + item.slug + ': ' + note)
  }
  const missing = ['target', 'bar', 'challenger', 'challengerPack', 'metrics'].filter((k) => typeof c[k] !== 'string' || !c[k])
  if (missing.length) {
    entry('skipped', null, 'comparison skipped: item.champion is missing ' + missing.join(', '))
    return null
  }
  const prepared = await stewardAgent('champion-prepare:' + item.slug, 'Inspect', championPreparePrompt(item, spec), SCHEMA_CHAMPION_PREPARE)
  if (!prepared || !prepared.ok) {
    entry('failed', null, 'comparison failed: judge error')
    return { failed: true, reason: 'comparison failed: judge error (prepare: ' + (prepared ? prepared.detail : 'no result') + ')' }
  }
  if (prepared.gates !== 'pass') {
    entry('LOSE', null, 'no comparison: metric gate failed' + (prepared.gateDetail ? ' (' + prepared.gateDetail + ')' : ''))
    return null
  }
  const first = spec.agent || spec.command ? { agent: spec.agent, command: spec.command } : { agent: routeFor(item).inspector, command: null }
  let judges = spec.fallback ? [first, spec.fallback] : [first]
  if (prepared.missingLabel) {
    if (!spec.fallback) {
      entry('skipped', null, 'comparison skipped: missing label ' + prepared.missingLabel)
      return null
    }
    blog('inspector', 'champion review for ' + item.slug + ': missing label ' + prepared.missingLabel + ', using the fallback judge')
    judges = [spec.fallback]
  }
  const critics = championCritics(item)
  for (let j = 0; j < judges.length; j += 1) {
    const judge = judges[j]
    const judgeName = judge.command ? 'command' : judge.agent
    const outcome = await runChampionJudges(item, prepared.pairs || [], critics, judge, settings)
    if (outcome === 'ok') return { pairing: prepared.pairing, judge: judgeName, judgeValidated: settings.gating }
    if (outcome === 'unavailable' && j + 1 < judges.length) {
      blog('inspector', 'champion judge unavailable for ' + item.slug + '; trying the fallback')
      continue
    }
    if (outcome === 'unavailable') {
      entry('skipped', judgeName, 'comparison skipped: judge unavailable')
      return null
    }
    entry('failed', judgeName, 'comparison failed: judge error')
    return { failed: true, reason: 'comparison failed: judge error' }
  }
  return null
}

// One judge per pair and critic. 'ok', 'unavailable' (a command exited 3) or 'error'.
async function runChampionJudges(item, pairs, critics, judge, settings) {
  const runs = []
  for (const pair of pairs) {
    for (const critic of critics) {
      const verdictPath = championDir(item) + '/verdicts/' + pair.pair_id + '--' + critic.file + '.md'
      const label = item.slug + ':' + pair.pair_id + ':' + critic.file
      if (judge.command) {
        runs.push(stewardAgent('judge-command:' + label, 'Inspect', judgeCommandPrompt(item, pair, critic, judge.command, verdictPath), SCHEMA_JUDGE_COMMAND)
          .then((r) => (!r ? 'error' : r.exitCode === 3 ? 'unavailable' : r.exitCode === 0 && r.valid ? 'ok' : 'error')))
      } else {
        runs.push(stewardAgent('compare:' + label, 'Inspect', comparativePrompt(item, pair, critic, verdictPath, settings.metadataOnly), SCHEMA_VERDICT_RETURN, judge.agent, null).then((r) => (r && r.comparison && ['WIN', 'LOSE', 'TIE'].includes(r.comparison.outcome) ? 'ok' : 'error')))
      }
    }
  }
  const results = await Promise.all(runs)
  if (results.includes('error')) return 'error'
  if (results.includes('unavailable')) return 'unavailable'
  return 'ok'
}

// Runs inside the land lock once the item has landed: decide and record under the target lease.
async function promoteChampion(item, review) {
  const out = await stewardAgent('champion-promote:' + item.slug, 'Land', championPromotePrompt(item, review), SCHEMA_CHAMPION_PROMOTE)
  const row = {
    item: item.slug,
    target: item.champion.target,
    outcome: out && out.ok ? out.outcome : 'failed',
    champion: out && out.ok ? out.champion || null : null,
    previous: out && out.ok ? out.previous || null : null,
    judge: review.judge,
    judge_validated: review.judgeValidated,
    note: out ? out.detail : 'no result',
  }
  CHAMPION_REVIEW.push(row)
  blog('landed', 'champion review for ' + item.slug + ': ' + row.outcome + (row.outcome === 'WIN' && !row.judge_validated ? ' (judge unvalidated)' : ''))
  return row
}

// Lands the item, then finishes its champion review in the same turn of the land lock.
const landThenPromote = async (land, item, review) => {
  const landed = await land()
  if (landed && landed.ok && review && !review.failed) await promoteChampion(item, review)
  return landed
}

// The block execute returns; absent when no item compared, so every other run reads as before.
const championReviewSummary = () => (CHAMPION_REVIEW.length ? { champion_review: CHAMPION_REVIEW.slice() } : {})

// ---- Shared inspection ----
//
// Items whose files are all docs, tests or config share one inspector dispatch instead of one
// each. A light item that has finished cooking waits at its first inspection only for light
// siblings that are cooking right now (they hold a cook slot); siblings still queued for a slot
// or a dependency never hold it up. When the last cooking sibling arrives or ends, the waiting
// ones are reviewed together, grouped by station and inspector agent.
// Each item still gets its own verdict file and verdict, so a FAIL sends only that item to
// rework. Reworks, redo inspections and code items always use their own inspector.
const sharedPool = { pending: 0, queue: [], batches: 0 }

const startsHeavy = (item) => {
  const kind = item.kind != null ? (policyFor(stationOf(item)) || POLICY).kinds[item.kind] : null
  return !!(kind && kind.startHeavy)
}

const sharesInspection = (item) => !item.heavy && !startsHeavy(item) && !item.champion && !isProxyItem(item) && changeIsLight(item.files)

const sharedInspectionPrompt = (entries) => `You are the Inspector reviewing ${entries.length} cooked work packets in ONE pass. Each is a docs, test or config only change. Review every item on its own merits against its own packet and worktree: one item's FAIL never changes another's verdict, and findings belong to the item they are about.

${entries.map((e, n) => `=== ITEM ${n + 1}: ${e.item.slug} ===
${stationLine(e.item)}
WORKTREE: ${e.worktreePath}
Branch: ${e.branch}
Cook's report: ${e.reportPath}
FIRST verify that report file exists with doc: report frontmatter (head -3 it). Missing file or wrong doc type = automatic FAIL for this item with a blocking finding (id A0, location: the missing path).
Write this item's verdict to: ${e.verdictPath}

Verification gate the cook should have run:
${gateBlock(e.item)}

THE PACKET:

${e.item.packet}${pluginRootNote(e.item)}`).join('\n\n')}

Repo root: ${A.repoRoot}
Stamp for verdict frontmatter (created:): ${A.now}
${rulingsBlock()}
Write one verdict file per item, at the path named in its section, each following the schema below
(the item field is that item's slug). Rule PASS or FAIL with severity-ranked findings per item.
You never implement fixes and never edit any file in a worktree. When you return, give one entry
per item in verdicts: its slug and the exact full text of the verdict file you wrote (or tried to
write), frontmatter included, in verdictDoc.

Verdict schema (follow this shape exactly):
${MD_SCHEMA_BLOCKS.verdict}
`

async function runSharedInspection(entries) {
  const out = await guarded(`inspect-batch:${++sharedPool.batches}`, () => structuredAgent(
    withWritingRules(withPromptOverrides(sharedInspectionPrompt(entries), extrasFor(entries[0].item).inspector), WRITING, 'verdict'),
    { label: `inspect-batch:${sharedPool.batches}`, phase: 'Inspect', schema: SCHEMA_BATCH_VERDICT_RETURN, agentType: routeFor(entries[0].item).inspector },
  ))
  const byslug = new Map(((out && Array.isArray(out.verdicts)) ? out.verdicts : []).map((v) => [v && v.slug, v]))
  blog('inspector', `shared inspection of ${entries.map((e) => e.item.slug).join(', ')}: ${out ? 'returned' : 'no result'}`)
  for (const e of entries) {
    const v = byslug.get(e.item.slug)
    e.resolve(v ? { ...v, findings: asFindings(v.findings) } : null)
  }
}

// Runs when no started light item is still on its way to its first inspection. Items that
// would be alone, or that use a different inspector, get null and inspect themselves.
function flushSharedInspection() {
  if (sharedPool.pending > 0 || !sharedPool.queue.length) return
  const queue = sharedPool.queue.splice(0)
  const groups = new Map()
  for (const e of queue) {
    const key = stationOf(e.item) + '|' + routeFor(e.item).inspector
    groups.set(key, [...(groups.get(key) || []), e])
  }
  for (const group of groups.values()) {
    if (group.length < 2) group[0].resolve(null)
    else runSharedInspection(group)
  }
}

async function runItem(item, promises) {
  // Yield one turn so every item's promise is registered in `promises` before any
  // dependency lookup below runs. The dispatch loop that populates `promises` is
  // fully synchronous, but without this yield a dependency declared later in
  // A.items wouldn't have its entry yet when this function reads it.
  await Promise.resolve()

  if (item.status === 'done') {
    blog('landed', `skip ${item.slug}: already landed`)
    return emptyLedgerEntry(item.slug, 'skipped', null)
  }

  // PLAN.md uses snake_case `depends_on`; the Workflow args contract uses camelCase
  // `dependsOn`. Accept either so a Planner that pastes frontmatter fields still works.
  const depSlugs = item.dependsOn || item.depends_on || []
  const depResults = await Promise.all(
    depSlugs.map((dep) => promises[dep] || Promise.resolve({ status: 'missing' })),
  )
  const depsOk = depResults.every((r) => r.status === 'done' || r.status === 'skipped')
  if (!depsOk) {
    const badDeps = depSlugs.filter(
      (dep, i) => depResults[i].status !== 'done' && depResults[i].status !== 'skipped',
    )
    blog('blocked', `blocked-on-dep ${item.slug}: waiting on ${badDeps.join(', ')}`)
    return emptyLedgerEntry(item.slug, 'blocked-on-dep', `unmet dependencies: ${badDeps.join(', ')}`)
  }

  if (breakerTripped) {
    blog('blocked', `breaker tripped: not starting ${item.slug}`)
    return emptyLedgerEntry(item.slug, 'blocked', `circuit breaker: ${breakerReason}`)
  }

  // A job item runs through its proxy, not the cook ladder below.
  if (isProxyItem(item)) return runProxyItem(item)

  // A light item counts as on its way to a shared inspection from the moment it gets a cook
  // slot until it joins one or ends. Items still queued for a slot are not waited on.
  const sharedEligible = sharesInspection(item)
  let sharedHeld = false
  const sharedRelease = () => {
    if (!sharedHeld) return
    sharedHeld = false
    sharedPool.pending -= 1
    flushSharedInspection()
  }

  const workspace = makeWorkspace(item)
  const worktreePath = workspace.path
  const branch = workspace.branch
  const reportPath = `${DISH_DIR}/reports/${item.slug}-cook.md`
  const verdictPath = `${DISH_DIR}/reports/${item.slug}-verdict.md`
  const reportCopy = worktreeCopyOf(worktreePath, reportPath)
  const verdictCopy = worktreeCopyOf(worktreePath, verdictPath)
  const { ladder, inspector } = routeFor(item)

  const attempts = []
  const findingsHistory = []
  const keptVerdicts = []
  let landedRange = null
  let status = null
  let blockedReason = null
  let reconstructed = []

  for (let i = 0; i < ladder.length; i += 1) {
    if (i > 0) sharedRelease()
    // The breaker can trip while this item is mid-ladder (its own attempt, or a sibling's).
    // Once it has, every further rung reproduces the same unretryable failure, so stop here
    // instead of burning the rest of the ladder.
    if (i > 0 && breakerTripped) {
      status = 'blocked'
      blockedReason = `circuit breaker: ${breakerReason}`
      blog('blocked', `breaker tripped mid-ladder: stopping ${item.slug} after attempt ${i}`)
      break
    }
    // Shared resources: an item that can never get them stops before its worktree is made.
    const resourceStop = resourceRefusal(resourceNeeds(item).needs)
    if (resourceStop) {
      status = 'blocked'
      blockedReason = resourceStop
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
      break
    }
    if (i === 0) {
      blog('steward', `dispatch ${item.slug}: preparing worktree`)
      const creation = await guarded(`steward-create:${item.slug}`, () => structuredAgent(stewardCreatePrompt(workspace), {
        label: `steward-create:${item.slug}`,
        phase: 'Cook',
        schema: SCHEMA_STEWARD_RETURN,
        agentType: POLICY.agents.steward,
        effort: STEWARD.effort,
        model: POLICY.stewardModel,
      }))
      if (!creation || !creation.ok) {
        status = 'blocked'
        blockedReason = `steward-create failed: ${creation ? creation.detail : 'agent returned no result'}`
        blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
        break
      }
      seedDeliveryHead(creation.detail)
    }

    // A rework keeps the verdict the attempt before it left, under the next free number.
    if (i > 0) {
      const kept = await keepPreviousVerdict(item, verdictPath, i)
      if (kept) keptVerdicts.push(kept)
    }

    const agentType = ladder[i]
    blog('cook', `dispatch ${item.slug}: cook attempt ${i + 1} (${agentType})`)
    emit(i === 0 ? 'dispatched' : 'rework', { role: 'cook', item: item.slug, attempt: i + 1, station: stationOf(item), kind: item.kind, status: 'cooking', artifactPath: reportPath })
    const taken = await takeResources(item)
    if (taken.blocked) {
      status = 'blocked'
      blockedReason = taken.blocked
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
      break
    }
    await acquireCookSlot()
    if (i === 0 && sharedEligible) {
      sharedHeld = true
      sharedPool.pending += 1
    }
    let cookResult
    try {
      cookResult = await guarded(`cook:${item.slug}:${i}`, () => structuredAgent(
        withWritingRules(
          withPromptOverrides(
            cookPrompt(item, agentType, worktreePath, branch, reportPath, verdictPath, findingsHistory, i, keptVerdicts),
            extrasFor(item).cook,
          ),
          WRITING,
          'report',
        ),
        { label: `cook:${item.slug}:${i}`, phase: 'Cook', schema: SCHEMA_COOK_RETURN, agentType },
      ))
    } finally {
      releaseCookSlot()
    }
    if (cookResult) cookResult = { ...cookResult, filesChanged: asList(cookResult.filesChanged) }
    await giveBackResources(item, taken, cookResult, agentType, i)

    if (!cookResult) {
      attempts.push({ agentType, result: 'failed', cause: 'no-result' })
      blog('cook', `cook attempt ${i + 1} for ${item.slug} returned no result`)
      continue
    }

    if (cookResult.status === 'blocked') {
      attempts.push({ agentType, result: 'blocked', cause: 'blocked-other' })
      status = 'blocked'
      blockedReason = cookResult.blockedReason || 'cook reported blocked'
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
      break
    }

    // The staged-work commit step runs for every done cook: the cook's return has no
    // committed field, so the steward reads the report and commits only when it says
    // committed: false. A cook that committed itself gets 'nothing to commit' back.
    // A refusal here is the second one, so the item stops with its staged work in place.
    // No result at all lets inspection go ahead: landing still refuses a branch with no
    // commits and leaves the worktree alone.
    const commitLabel = `commit:${item.slug}:${i}`
    blog('steward', `commit ${item.slug}: checking for staged work after cook attempt ${i + 1}`)
    const committed = await stewardAgent(commitLabel, 'Cook', stewardCommitPrompt(item, worktreePath, reportPath), SCHEMA_STEWARD_RETURN)
    if (committed && committed.ok === false) {
      attempts.push({ agentType, result: 'blocked', cause: 'blocked-other' })
      status = 'blocked'
      blockedReason = `commit refused twice; staged work kept in ${worktreePath}`
      blog('blocked', `blocked ${item.slug}: ${blockedReason} (${committed.detail})`)
      break
    }
    blog('steward', `commit ${item.slug}: ${committed ? committed.detail : 'commit step returned no result'}`)

    const gate = judgeScopeGate(await stewardAgent(`scope:${item.slug}:${i}`, 'Cook', scopeGatePrompt(item, worktreePath, branch), SCHEMA_STEWARD_RETURN))
    if (gate.state === 'fail') {
      attempts.push({ agentType, result: 'failed', cause: 'scope-fail' })
      findingsHistory.push({ agentType, attempt: i, findings: gate.findings })
      blog('steward', `scope gate FAIL for ${item.slug} attempt ${i + 1}: ${gate.detail}`)
      continue
    }
    const gateWord = { pass: 'passed', flagged: 'flagged tests for the inspector', unknown: 'did not run' }[gate.state]
    blog('steward', `scope gate ${gateWord} for ${item.slug} attempt ${i + 1}: ${gate.detail}`)

    // One inspector dispatch. The redo variant is a fresh inspector with the same prompt plus
    // one sentence telling it the previous inspector's verdict file never reached disk.
    // Findings are read through asFindings so an inspector that returns them as text can't crash the run.
    const inspect = (label, extra) => guarded(label, () => structuredAgent(
      withWritingRules(
        withPromptOverrides(
          inspectorPrompt(item, worktreePath, branch, reportPath, verdictPath, POLICY.workingMemory && (item.heavy || i > 0)) + testFlagsBlock(gate.testFlags) + extra,
          extrasFor(item).inspector,
        ),
        WRITING,
        'verdict',
      ),
      {
        label,
        phase: 'Inspect',
        schema: SCHEMA_VERDICT_RETURN,
        agentType: inspector,
      },
    )).then((r) => (r ? { ...r, findings: asFindings(r.findings) } : r))

    // Asks a steward for the raw output of reading the verdict file and validating it, and
    // judges that output here. Anything short of a clear hit is a miss of some kind.
    const probeVerdict = async (passed) => {
      const probe = await stewardAgent(`probe:${item.slug}:${i}`, 'Inspect', verdictProbePrompt(verdictPath, verdictCopy), SCHEMA_VERDICT_PROBE)
      if (verdictCopy && probe && typeof probe.detail === 'string' && probe.detail.includes(`recovered: ${verdictCopy}`)) {
        blog('steward', `recovered ${item.slug}'s verdict from the item worktree: ${verdictCopy} copied to ${verdictPath}`)
      }
      const judged = judgeVerdictProbe(probe, passed)
      blog('inspector', `verdict file ${judged.state} for ${item.slug} attempt ${i + 1}: ${judged.detail}`)
      return judged
    }

    // When the inspector handed back its verdict text and no file is on disk at all, a steward
    // writes that text out as is and the probe looks again. A file that is already there is
    // never written over: that would put a PASS on disk that no reviewer wrote.
    // A verdict file the workflow wrote out is recorded in `reconstructed` once the item lands.
    let transcribed = false
    const transcribeVerdict = async (passed, judged) => {
      if (judged.state !== 'missing') return judged
      if (!usableVerdictDoc(passed.verdictDoc, passed)) return judged
      const written = await stewardAgent(`transcribe:${item.slug}:${i}`, 'Inspect', verdictTranscribePrompt(verdictPath, passed.verdictDoc), SCHEMA_STEWARD_RETURN)
      blog('inspector', `transcribed the returned verdict for ${item.slug} attempt ${i + 1}: ${written ? written.detail : 'transcriber returned no result'}`)
      const after = await probeVerdict(passed)
      if (after.state === 'hit') transcribed = true
      return after
    }

    // A validator that printed nothing cannot judge any file, so no inspector can fix that.
    // The item blocks with a reason that names the validator, not the verdict.
    const blockOnBrokenValidator = (judged) => {
      attempts.push({ agentType, result: 'failed', cause: 'no-result' })
      status = 'blocked'
      blockedReason = `validator broken, verdict not judged: ${judged.detail}`
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
    }

    blog('inspector', `inspect ${item.slug}: attempt ${i + 1}`)
    let verdictResult = null
    if (sharedHeld && i === 0) {
      verdictResult = await new Promise((resolve) => {
        sharedPool.queue.push({ item, worktreePath, branch, reportPath, verdictPath, resolve })
        sharedRelease()
      })
      if (!verdictResult) blog('inspector', `no shared verdict for ${item.slug}: inspecting it on its own`)
    }
    if (!verdictResult) verdictResult = await inspect(`inspect:${item.slug}:${i}`, '')

    if (!verdictResult) {
      attempts.push({ agentType, result: 'failed', cause: 'no-result' })
      recordInspectorFail(item.slug)
      blog('inspector', `inspector returned no result for ${item.slug} attempt ${i + 1}`)
      continue
    }

    emit('verdict', { role: 'inspector', item: item.slug, attempt: i + 1, station: stationOf(item), kind: item.kind, status: verdictResult.verdict, artifactPath: verdictPath })
    if (verdictResult.verdict === 'FAIL' && !verdictResult.trivialOnly) {
      attempts.push({ agentType, result: 'failed', cause: 'inspector-fail' })
      findingsHistory.push({ agentType, attempt: i, findings: verdictResult.findings || [] })
      recordInspectorFail(item.slug)
      blog('inspector', `verdict FAIL for ${item.slug} attempt ${i + 1}: ${(verdictResult.findings || []).length} findings`)
      continue
    }

    // A PASS only counts once its verdict file is on disk; the steward refuses to land without
    // it. Probe first, then (only when no file exists) write out the inspector's own returned
    // text, then try one fresh inspector, which writes the file itself. Its FAIL is an ordinary
    // FAIL; a second miss blocks the item.
    let judged = await probeVerdict(verdictResult)
    if (judged.state === 'broken') { blockOnBrokenValidator(judged); break }
    if (judged.state !== 'hit') judged = await transcribeVerdict(verdictResult, judged)
    if (judged.state === 'broken') { blockOnBrokenValidator(judged); break }
    if (judged.state !== 'hit') {
      blog('inspector', `no landable verdict file for ${item.slug} attempt ${i + 1}: dispatching a fresh inspector`)
      const redo = await inspect(`inspect:${item.slug}:${i}:redo`, `\n${redoInspectorSentence(verdictPath)}\n`)

      if (redo && redo.verdict === 'FAIL' && !redo.trivialOnly) {
        attempts.push({ agentType, result: 'failed', cause: 'inspector-fail' })
        findingsHistory.push({ agentType, attempt: i, findings: redo.findings || [] })
        recordInspectorFail(item.slug)
        blog('inspector', `redo verdict FAIL for ${item.slug} attempt ${i + 1}: ${(redo.findings || []).length} findings`)
        continue
      }

      // A redo with no return may still have written its file, so the probe decides. The
      // returned verdict to land on is the redo's when there is one.
      const passed = redo || verdictResult
      judged = await probeVerdict(passed)
      if (judged.state !== 'hit' && redo) judged = await transcribeVerdict(redo, judged)
      if (judged.state === 'broken') { blockOnBrokenValidator(judged); break }
      if (judged.state !== 'hit') {
        // Not an inspector FAIL, so it does not count toward the breaker's maxTotalFails.
        attempts.push({ agentType, result: 'failed', cause: 'no-result' })
        status = 'blocked'
        blockedReason = `verdict file ${judged.state === 'invalid' ? 'invalid' : 'missing'} after a fresh inspector: ${verdictPath} (${judged.detail})`
        blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
        break
      }
      verdictResult = passed
    }

    attempts.push({ agentType, result: 'done' })
    findingsHistory.push({ agentType, attempt: i, findings: verdictResult.findings || [] })
    blog('inspector', `verdict PASS for ${item.slug} attempt ${i + 1}${verdictResult.trivialOnly ? ' (trivial findings only)' : ''}; landing`)

    // Champion review: only for items whose kind compares; null for every other item.
    const champion = await prepareChampionReview(item)
    if (champion && champion.failed) {
      status = 'blocked'
      blockedReason = champion.reason
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
      break
    }

    // Both structured returns this dish's retro found going missing on disk are
    // already sitting right here — cookResult from the cook call above, verdictResult
    // from the inspector call just above — so build the self-heal text for each now,
    // before the steward is even dispatched, and hand both through.
    const reportReconstruction = reportReconstructionBlock(item, branch, cookResult)
    const verdictReconstruction = verdictReconstructionBlock(item, i + 1, verdictResult)
    const landResult = await withLandLock(async () => {
      const landed = await landThenPromote(() => stewardAgent(
        `steward-land:${item.slug}`,
        'Land',
        stewardLandPrompt(worktreePath, branch, reportPath, verdictPath, reportReconstruction, verdictReconstruction),
        SCHEMA_STEWARD_RETURN,
      ), item, champion)
      noteLanding(landed)
      return landed
    })

    // The steward copied the cook's own report over from the item worktree instead of rebuilding it.
    if (reportCopy && landResult && typeof landResult.detail === 'string' && landResult.detail.includes(`recovered: ${reportCopy}`)) {
      const kept = (landResult.detail.match(/kept: (\S+)/) || [])[1]
      blog('steward', `recovered ${item.slug}'s report from the item worktree: ${reportCopy} copied to ${reportPath}, no rebuild${kept ? `; the invalid report it replaced is kept as ${kept}` : ''}`)
    }
    // The delivery branch moved under the run, so nothing was rebased or merged. Another cook
    // attempt cannot fix that, so the item stops for the Planner with the steward's detail.
    if (landResult && DELIVERY_MOVED.test(String(landResult.detail || ''))) {
      status = 'blocked'
      blockedReason = landResult.detail
      blog('blocked', `blocked ${item.slug}: ${blockedReason}`)
      break
    }
    if (!landResult || !landResult.ok) {
      status = 'rework-needed'
      blockedReason = landResult ? landResult.detail : 'steward-land returned no result'
      blog('steward', `landing failed for ${item.slug}: ${blockedReason}`)
      break
    }

    reconstructed = asList(landResult.reconstructed)
    if (transcribed && !reconstructed.includes(verdictPath)) reconstructed = [...reconstructed, verdictPath]
    if (reconstructed.length) {
      blog('steward', `self-healed missing or invalid artifact(s) for ${item.slug}: ${reconstructed.join(', ')}`)
    }
    // The commits landed, but the steward kept a worktree that still had uncommitted changes.
    if (typeof landResult.detail === 'string' && landResult.detail.includes('teardown refused:')) {
      blog('steward', landResult.detail)
    }

    status = 'done'
    landedRange = landResult.landedRange || null
    emit('landed', { role: 'steward', item: item.slug, attempt: i + 1, station: stationOf(item), kind: item.kind, status: 'done' })
    blog('landed', `landed ${item.slug}: ${landedRange}`)
    break
  }

  sharedRelease()
  if (!status) {
    recordLadderExhaust(item.slug)
    status = 'blocked'
    blockedReason = `escalation ladder exhausted after ${ladder.length} attempts with no PASS`
  }

  if (status !== 'done') emit('failed', { item: item.slug, station: stationOf(item), kind: item.kind, status })
  return {
    slug: item.slug,
    status,
    attempts,
    landedRange,
    reportPath: callerPath(reportPath),
    verdictPath: callerPath(verdictPath),
    findings: findingsHistory.flatMap((round) => round.findings),
    blockedReason,
    reconstructed: reconstructed.map(callerPath),
  }
}

// Long jobs run by a proxy. A station kind whose agent is a proxy (brigade-proxy or
// brigade-proxy-heavy, or whatever models.proxy and models.proxyHeavy point at) does not cook
// code in a worktree: its proxy starts a local job from the item's locked run recipe and
// returns at once, so no agent holds a turn while the job runs. The item comes back as
// running with its run folder. When the job ends (the job-watch monitor line or brigade-job
// status says so), the session calls execute again with that folder in resume, and a proxy in
// resume mode measures the job, writes its proxy report and frees the leases; then the
// inspector reviews that report. A dead, stalled or timed-out job fails the item with that
// state, and the item's ladder, never the proxy, decides whether another run follows.

// The scripts the proxy runs sit next to the validator the planner passed, or in the plugin.
const JOB_SCRIPTS = A.validator ? String(A.validator).replace(/\/[^/]*$/, '') : '${CLAUDE_PLUGIN_ROOT}/scripts'

// The two proxy rungs for an item's station: models.proxy and models.proxyHeavy when the
// config names them, else the shipped proxies. They are read here rather than in resolvePolicy,
// so a dish with no job items resolves exactly as it always has.
const proxyAgentsOf = (item) => {
  const models = proxyStationConfig(item).models || {}
  return {
    plain: typeof models.proxy === 'string' && models.proxy ? models.proxy : DEFAULT_AGENTS.proxy,
    heavy: typeof models.proxyHeavy === 'string' && models.proxyHeavy ? models.proxyHeavy : DEFAULT_AGENTS.proxyHeavy,
  }
}

// True when an item's route starts on a proxy, so it runs as a job instead of a cook.
function isProxyItem(item) {
  const { plain, heavy } = proxyAgentsOf(item)
  const first = routeFor(item).ladder[0]
  return [plain, heavy, DEFAULT_AGENTS.proxy, DEFAULT_AGENTS.proxyHeavy].includes(first)
}

// The item's ladder in proxy terms: a plain proxy rung stays the configured proxy, and every
// other rung (a heavy cook the kind inherited, or the heavy proxy) becomes the heavy proxy.
function proxyLadder(item) {
  const { plain, heavy } = proxyAgentsOf(item)
  return routeFor(item).ladder.map((agentType) => (agentType === plain || agentType === DEFAULT_AGENTS.proxy ? plain : heavy))
}

const proxyRecipeSha = (item) => item.recipe_sha256 || item.recipeSha256 || null
// The recipe path as the proxy should open it: plans write it relative to the repo.
const proxyRecipePath = (item) => (String(item.recipe || '').startsWith('/') ? item.recipe : A.repoRoot + '/' + item.recipe)
const proxyRunsDir = () => DISH_DIR + '/runs'
// Which rung to launch: item.attempt is 1-based and set by the planner after a failed run.
const proxyRung = (item) => (Number.isInteger(item.attempt) && item.attempt > 0 ? item.attempt - 1 : 0)
// A fresh run folder for one launch, named from the item, the run's stamp and the rung, so a
// relaunch on the next rung never reuses a folder and the same args always give the same name.
const proxyRunDir = (item) => proxyRunsDir() + '/' + item.slug + '-' + String(A.now || 'now').replace(/[^0-9A-Za-z]/g, '') + '-a' + (proxyRung(item) + 1)
const recordedRunDir = (item) => onDisk(item.runDir || item.run_dir || null)
const RESUME = A && Array.isArray(A.resume) ? A.resume.map((dir) => onDisk(String(dir).replace(/\/+$/, ''))) : []
// The run folder this call resumes for an item, if any: the item's recorded folder, or a folder
// directly under runs/ named for the item.
function resumeDirFor(item) {
  const recorded = recordedRunDir(item)
  return RESUME.find((dir) => (recorded && dir === String(recorded).replace(/\/+$/, '')) ||
    (dir.startsWith(proxyRunsDir() + '/' + item.slug + '-') && !dir.slice(proxyRunsDir().length + 1).includes('/'))) || null
}

// Problems with proxy items and resume folders, found before anything is dispatched.
function proxyArgErrors() {
  const items = Array.isArray(A.items) ? A.items.filter(Boolean) : []
  const errors = []
  const proxyItems = items.filter((item) => policyFor(stationOf(item)) && isProxyItem(item))
  for (const item of proxyItems) {
    if (item.status === 'done') continue
    if (typeof item.recipe !== 'string' || !item.recipe) errors.push('proxy item ' + item.slug + ' has no recipe: set recipe to its run recipe path in the plan')
    if (!/^[0-9a-f]{64}$/.test(String(proxyRecipeSha(item) || ''))) errors.push('proxy item ' + item.slug + ' has no recipe_sha256 locked with the plan (64 hex characters)')
  }
  for (const dir of RESUME) {
    if (!dir.startsWith(proxyRunsDir() + '/')) { errors.push('resume folder ' + dir + ' is not under ' + proxyRunsDir()); continue }
    if (!proxyItems.some((item) => resumeDirFor(item) === dir)) errors.push('resume folder ' + dir + ' matches no proxy item in this run')
  }
  return errors
}

const sq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'"

// The resolved config of an item's station, for its resources and corrections.
const proxyStationConfig = (item) => {
  const stationId = stationOf(item)
  if (!stationId || stationId === DISH_STATION) return A.overrides && A.overrides.config ? A.overrides.config : A.overrides || {}
  return stationConfig(stationId)
}

// The exact lease lines for the item's resources, the same leases a cook would take (see
// resourceNeeds above), held by the job's own run folder so brigade-coord res-break --dead can
// free them once the run is proven over.
function proxyLeaseLines(item, runDir) {
  return resourceNeeds(item).needs.map((need) => {
    const limit = need.kind === 'mutex' ? '' : ' --limit ' + need.limit
    const unit = need.unit ? ' --unit ' + sq(need.unit) : ''
    return {
      name: need.lease,
      acquire: COORD + " --repo " + sq(A.repoRoot) + ' res-acquire ' + need.lease + ' ' + dishSlug() + ' --kind ' + need.kind + ' --amount ' + need.amount + limit + unit + ' --run-dir ' + sq(runDir),
      release: COORD + " --repo " + sq(A.repoRoot) + ' res-release ' + need.lease + ' ' + dishSlug() + ' --run-dir ' + sq(runDir),
    }
  })
}

const proxyHeader = (item, mode, runDir, reportPath) => {
  const leases = proxyLeaseLines(item, runDir)
  const corrections = Array.isArray(proxyStationConfig(item).corrections) ? proxyStationConfig(item).corrections : []
  return stationLine(item) + 'You are the proxy for ONE job item, in ' + mode.toUpperCase() + ' mode. Follow the ' + mode + ' steps in your agent instructions, in order.\n\n' +
    'Dish: ' + dishSlug() + '\nItem: ' + item.slug + '\nRepo root: ' + A.repoRoot + '\nRun folder: ' + runDir + '\n' +
    'Recipe: ' + proxyRecipePath(item) + '\nrecipe_sha256 (locked with the approved plan): ' + proxyRecipeSha(item) + '\n' +
    'Scripts folder: ' + JOB_SCRIPTS + ' (brigade-job, brigade-coord, brigade-validate, brigade-ledger, brigade-store)\n' +
    'Stamp for report frontmatter (created:): ' + A.now + '\n' +
    (reportPath ? 'Write your proxy report to: ' + reportPath + '\n' : '') +
    (item.ledger ? 'Recipe ledger: ' + item.ledger + ' (--experiment ' + (item.experiment || item.slug) + (item.parent ? ' --parent ' + item.parent : '') + ')\n' : 'Recipe ledger: none named, so skip the ledger append.\n') +
    '\nLease lines (res-acquire in launch, res-release when the run is finished or fails):\n' +
    (leases.length ? leases.map((l) => '  ' + l.acquire + '\n  ' + l.release).join('\n') : '  none: this item holds no resources') + '\n' +
    (corrections.length ? '\nStation correction commands (use only those the recipe lists, within its bounds):\n' + corrections.map((c) => '  ' + c.name + ': ' + stationCommand(c.command) + ' (bounds ' + JSON.stringify(c.bounds) + ')').join('\n') + '\n' : '') +
    // The recipe's metric commands are copies of the station's, so they may name the variable too.
    (pluginRootNote(item) ? pluginRootNote(item).slice(1) + '\n' : '')
}

const proxyLaunchPrompt = (item, runDir) => proxyHeader(item, 'launch', runDir, null) + '\n' +
  'Start the job and return as soon as brigade-job status shows it started. Never wait for it to finish.\n' +
  'Return status running (with runDir), failed (with the reason, and state when the job died at once) or blocked (a lease was refused).\n\n' +
  'THE PACKET (context only; the recipe is your contract):\n\n' + (item.packet || '(none)') + '\n'

const proxyResumePrompt = (item, runDir, reportPath) => proxyHeader(item, 'resume', runDir, reportPath) + '\n' +
  'The job was launched earlier; this is its resume. Resume is idempotent: if your report already exists for this run folder, ' +
  're-check it against the job files and write the same report.\n' +
  'Return status running (the job has not ended: change nothing), done (the job ended with exit 0 and every metric passed), ' +
  'or failed with state dead, stalled or timed-out, or with reason recipe-changed when the recipe hash differs.\n'

const proxyInspectorPrompt = (item, runDir, reportPath, verdictPath) => stationLine(item) + '\nYou are the Inspector reviewing ONE job item that a proxy ran from a run recipe.\n\n' +
  'Repo root: ' + A.repoRoot + '\nRun folder: ' + runDir + '\nRecipe: ' + proxyRecipePath(item) + ' (recipe_sha256 ' + proxyRecipeSha(item) + ')\n' +
  'Proxy report: ' + reportPath + '\nStamp for verdict frontmatter (created:): ' + A.now + '\n' +
  'Write your verdict to: ' + verdictPath + '\n' +
  'When you return, put the exact full text of the verdict file you wrote in verdictDoc.\n\n' +
  'There is no diff to land. Check the report against the recipe and the run folder: the recipe hash matches, every recipe metric ' +
  'was measured with real command output in Evidence, each pass or fail follows from the value and the threshold, only corrections ' +
  'the recipe lists were applied and within bounds, the stored artifacts carry hashes, and the report claims no quality judgement. ' +
  'Run ' + VALIDATOR + ' on the report. Rule PASS or FAIL with severity-ranked findings; never edit any file but your verdict.\n\n' +
  'THE PACKET:\n\n' + (item.packet || '(none)') + '\n\nVerdict schema: follow this shape exactly:\n' + MD_SCHEMA_BLOCKS.verdict + '\n'

const SCHEMA_PROXY_RETURN = { type: 'object', required: ['status', 'runDir', 'detail'], properties: { status: { enum: ['running', 'done', 'failed', 'blocked'] }, runDir: { type: 'string' }, state: { enum: ['running', 'done', 'dead', 'stalled', 'timed-out'] }, reportPath: { type: 'string' }, reason: { type: 'string' }, detail: { type: 'string' } } }

const proxyEntry = (item, status, fields) => ({
  ...emptyLedgerEntry(item.slug, status, fields.blockedReason || null),
  runDir: callerPath(fields.runDir) || null,
  runState: fields.runState || null,
  nextAttempt: fields.nextAttempt != null ? fields.nextAttempt : null,
  attempts: fields.attempts || [],
  reportPath: callerPath(fields.reportPath) || null,
  verdictPath: callerPath(fields.verdictPath) || null,
  findings: fields.findings || [],
})

// A finished run that did not pass: the item fails with the run's state, and the ladder says
// whether a next rung exists. Only the planner relaunches it, by setting attempt to nextAttempt.
function failProxyRun(item, ladder, rung, agentType, runDir, runState, reason, extra = {}) {
  const nextRung = rung + 1 < ladder.length ? rung + 2 : null
  const attempts = [{ agentType, result: 'failed', cause: 'blocked-other', runState }]
  emit('failed', { role: 'proxy', item: item.slug, attempt: rung + 1, station: stationOf(item), kind: item.kind, status: 'failed', artifactPath: runDir })
  if (nextRung === null) {
    recordLadderExhaust(item.slug)
    blog('blocked', 'job ' + item.slug + ' failed (' + runState + ') on the last rung: ' + reason)
    return proxyEntry(item, 'blocked', { ...extra, runDir, runState, attempts, blockedReason: 'job ' + runState + ' and the ladder is exhausted: ' + reason })
  }
  blog('blocked', 'job ' + item.slug + ' failed (' + runState + '): ' + reason + '; next rung is attempt ' + nextRung)
  return proxyEntry(item, 'failed', { ...extra, runDir, runState, attempts, nextAttempt: nextRung, blockedReason: 'job ' + runState + ': ' + reason })
}

async function launchProxyJob(item, ladder, rung, agentType) {
  const runDir = proxyRunDir(item)
  // Room on the item's shared resources is counted here like a cook's. A launched job keeps its
  // share for the rest of this run, since it still holds the lease; anything else gives it back.
  const taken = await takeResources(item)
  if (taken.blocked) return proxyEntry(item, 'blocked', { runDir, blockedReason: taken.blocked })
  blog('cook', 'launch ' + item.slug + ': job attempt ' + (rung + 1) + ' (' + agentType + ') in ' + runDir)
  await acquireCookSlot()
  let out
  try {
    out = await stewardAgent('proxy-launch:' + item.slug + ':' + rung, 'Cook',
      withPromptOverrides(proxyLaunchPrompt(item, runDir), extrasFor(item).proxy), SCHEMA_PROXY_RETURN, agentType, null)
  } finally {
    releaseCookSlot()
  }
  if (!out || !(out.status === 'running' || out.status === 'done')) await giveBackResources(item, taken, out, agentType, rung)
  if (!out) return proxyEntry(item, 'blocked', { runDir, blockedReason: 'proxy launch returned no result' })
  if (out.status === 'running' || out.status === 'done') {
    emit('dispatched', { role: 'proxy', item: item.slug, attempt: rung + 1, station: stationOf(item), kind: item.kind, status: 'running', artifactPath: runDir })
    blog('cook', 'running ' + item.slug + ': job launched in ' + runDir + '; resume it with this folder once it ends')
    return proxyEntry(item, 'running', { runDir, runState: 'running' })
  }
  if (out.status === 'blocked') return proxyEntry(item, 'blocked', { runDir, blockedReason: out.reason || out.detail })
  return failProxyRun(item, ladder, rung, agentType, runDir, out.state || 'dead', out.reason || out.detail)
}

async function resumeProxyJob(item, ladder, rung, agentType, runDir) {
  const reportPath = DISH_DIR + '/reports/' + item.slug + '-proxy.md'
  const verdictPath = DISH_DIR + '/reports/' + item.slug + '-verdict.md'
  blog('cook', 'resume ' + item.slug + ': job attempt ' + (rung + 1) + ' (' + agentType + ') from ' + runDir)
  const out = await stewardAgent('proxy-resume:' + item.slug + ':' + rung, 'Cook',
    withPromptOverrides(proxyResumePrompt(item, runDir, reportPath), extrasFor(item).proxy), SCHEMA_PROXY_RETURN, agentType, null)
  if (!out) return proxyEntry(item, 'running', { runDir, runState: 'running', blockedReason: 'proxy resume returned no result; resume again' })
  if (out.status === 'running') return proxyEntry(item, 'running', { runDir, runState: 'running' })
  if (out.status === 'blocked') return proxyEntry(item, 'blocked', { runDir, reportPath, blockedReason: out.reason || out.detail })
  if (out.status !== 'done') {
    const reason = out.reason === 'recipe-changed' ? 'the recipe no longer matches recipe_sha256 from the approved plan' : (out.reason || out.detail)
    return failProxyRun(item, ladder, rung, agentType, runDir, out.state || 'dead', reason, { reportPath })
  }
  // The job passed its numbers; the inspector still gates the item.
  const verdict = await stewardAgent('inspect:' + item.slug + ':proxy', 'Inspect',
    withPromptOverrides(proxyInspectorPrompt(item, runDir, reportPath, verdictPath), extrasFor(item).inspector), SCHEMA_VERDICT_RETURN, routeFor(item).inspector, null)
  const findings = asFindings(verdict && verdict.findings)
  emit('verdict', { role: 'inspector', item: item.slug, attempt: rung + 1, station: stationOf(item), kind: item.kind, status: verdict ? verdict.verdict : 'none', artifactPath: verdictPath })
  if (!verdict) return proxyEntry(item, 'blocked', { runDir, runState: 'done', reportPath, verdictPath, blockedReason: 'inspector returned no verdict on the proxy report' })
  if (verdict.verdict === 'FAIL' && !verdict.trivialOnly) {
    recordInspectorFail(item.slug)
    return failProxyRun(item, ladder, rung, agentType, runDir, 'done', 'inspector FAIL on the proxy report', { reportPath, verdictPath, findings })
  }
  blog('inspector', 'verdict PASS for job ' + item.slug + ' attempt ' + (rung + 1))
  return proxyEntry(item, 'done', { runDir, runState: 'done', reportPath, verdictPath, findings, attempts: [{ agentType, result: 'done' }] })
}

// One proxy item: resume it when this call names its run folder, leave it alone while its job
// runs, otherwise launch it on the rung the planner asked for.
async function runProxyItem(item) {
  const ladder = proxyLadder(item)
  const rung = proxyRung(item)
  if (rung >= ladder.length) {
    return proxyEntry(item, 'blocked', { blockedReason: 'attempt ' + (rung + 1) + ' is past the ladder of ' + ladder.length + ' rungs' })
  }
  const agentType = ladder[rung]
  const resumeDir = resumeDirFor(item)
  if (resumeDir) return resumeProxyJob(item, ladder, rung, agentType, resumeDir)
  if (item.status === 'running') {
    blog('cook', 'running ' + item.slug + ': job still running in ' + (recordedRunDir(item) || 'its run folder') + '; not relaunched')
    return proxyEntry(item, 'running', { runDir: recordedRunDir(item), runState: 'running' })
  }
  return launchProxyJob(item, ladder, rung, agentType)
}

// Stops the run before any dispatch when the worktree root or an item's kind is unusable.
function refuseRoute(errors) {
  for (const error of errors) blog('blocked', error)
  return { items: [], stoppedEarly: true, reason: errors.join('; ') }
}

// The busser script sits next to the validator the planner passed, or in the plugin.
const BUSSER = A.validator
  ? `'${String(A.validator).replace(/\/[^/]*$/, '')}/brigade-busser'`
  : '${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser'

// Handoff is the human's checkpoint, so the busser runs in a limited mode here: a dry run,
// then removal of item worktrees and branches the delivery branch already contains. Dish
// scratch, the store and anything else that could lose data wait for the full busser run
// after the PR lands.
const busserPrompt = () => `
You are the busser, run once at handoff after this dish's items have landed. Clean up in
limited mode only: item worktrees and item branches the delivery branch already contains.

1. Make a private receipt file for the preview. Do all of steps 1 to 3 in one shell session,
   so $RECEIPT stays set. mktemp creates a new file, so no existing file is overwritten:
     RECEIPT=$(mktemp "\${TMPDIR:-/tmp}/brigade-busser-preview.XXXXXX") || exit 1
2. Dry run. It changes nothing; its JSON is saved to the receipt and is the only thing you may apply:
     ${BUSSER} --dish ${dishSlug()} --items-only > "$RECEIPT"
   If it exits non-zero or prints no JSON with would_remove, kept and refused rows, stop: do not
   apply, and return ok: false with the error in detail.
3. If would_remove is empty, change nothing and return ok: true, detail "nothing to remove".
   Otherwise apply exactly the saved preview, nothing more:
     ${BUSSER} --dish ${dishSlug()} --items-only --apply --from "$RECEIPT" --record
   The --from receipt narrows the run to the rows you saw; anything that became removable
   after the dry run stays where it is. Leave the receipt file in place.

Never pass --force. Never delete a branch, a worktree or a file yourself, and never touch the
dish folder, its scratch or any stored output: the script decides what is removable, you only
run it. If CLAUDE_PLUGIN_ROOT is empty in your shell, use ${A.repoRoot}/scripts/brigade-busser
when that exists. If the script is missing or fails, return ok: false with its error in detail
and do not work around it.

Return ok and a one-line detail with how many worktrees and branches were removed, kept and refused.
`

// Appends the run's event lines to the dish's events.jsonl through one steward, numbering them
// on from the last line already in the file so seq never repeats across resumes, then hands the
// same lines to events.sink when one is configured: { file } gets them appended, and
// { command: [argv] } runs that program directly (no shell) with the lines on its stdin. The local file is always written first, and a
// sink that fails only earns one warning. Runs when the planner passes eventLog: true, and
// nothing in it can fail the dish.
const EVENTS_SCRIPT = String.raw`const fs=require("fs"),path=require("path");const [file,sink]=process.argv.slice(1);const lines=fs.readFileSync(0,"utf8").split("\n").filter(Boolean).map((l)=>JSON.parse(l));let last=0;try{const prev=fs.readFileSync(file,"utf8").split("\n").filter(Boolean);for(let i=prev.length-1;i>=0;i--){try{last=Number(JSON.parse(prev[i]).seq)||0;break}catch(e){}}}catch(e){}const out=lines.map((l)=>JSON.stringify({...l,seq:++last})).join("\n")+"\n";fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,out);console.log("appended "+lines.length+" lines through seq "+last);if(sink){try{const s=JSON.parse(sink);if(s&&typeof s.file==="string")fs.appendFileSync(s.file.replace(/^~(?=\/|$)/,process.env.HOME||"~"),out);else if(s&&Array.isArray(s.command)&&s.command.length)require("child_process").execFileSync(String(s.command[0]),s.command.slice(1).map(String),{input:out,stdio:["pipe","ignore","pipe"],timeout:10000});else throw new Error("events.sink needs file or command");console.log("sink ok")}catch(e){console.log("sink failed: "+String(e.message).split("\n")[0])}}`
const EVENTS_SINK = (() => {
  const o = A.overrides && A.overrides.config ? A.overrides.config : A.overrides || {}
  const s = o.events && o.events.sink
  if (s && typeof s === 'object' && (typeof s.file === 'string' || Array.isArray(s.command))) return JSON.stringify(s)
  return ''
})()
const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const eventsAppendPrompt = () => `
You are the Steward writing this run's event log. Run exactly this command, once, and change
nothing else:

node -e '${EVENTS_SCRIPT}' ${shellQuote(`${DISH_DIR}/events.jsonl`)} ${shellQuote(EVENTS_SINK)} <<'BRIGADE_EVENTS_EOF'
${EVENTS.map((line) => JSON.stringify(line)).join('\n')}
BRIGADE_EVENTS_EOF

Return ok: true when it printed an "appended" line, with everything it printed as detail.
A "sink failed" line is not your failure: put it in detail and still return ok: true. Any other
failure: return ok: false with the error in detail.
`

async function appendEvents() {
  if (A.eventLog !== true || !EVENTS.length) return
  const out = await stewardAgent('events:append', 'Land', eventsAppendPrompt(), SCHEMA_STEWARD_RETURN)
  if (!out || !out.ok) {
    blog('planner', `warning: the event log was not written: ${out ? out.detail : 'no result'}; the dish is unaffected`)
  } else if (/sink failed/.test(String(out.detail || ''))) {
    blog('planner', `warning: events.sink did not take the lines; events.jsonl was written. ${String(out.detail).split('\n').find((l) => /sink failed/.test(l))}`)
  }
}

// One busser run after the last item lands, when the planner asks for it with busser: true.
// A failed or missing busser is logged and never changes the dish's result.
async function runBusser(results) {
  if (A.busser !== true) return null
  if (!results.some((r) => r && r.status === 'done')) return null
  blog('busser', `dispatch busser at handoff (${POLICY.agents.busser}, items only)`)
  const out = await stewardAgent('busser:handoff', 'Land', busserPrompt(), SCHEMA_STEWARD_RETURN, POLICY.agents.busser)
  if (!out || !out.ok) blog('busser', `busser did not finish cleanup: ${out ? out.detail : 'no result'}; the dish is unaffected`)
  else blog('busser', `busser: ${out.detail}`)
  return out ? { ok: !!out.ok, detail: out.detail } : { ok: false, detail: 'no result' }
}

async function runAll(items) {
  if (!ARGS_CHECK.ok) return invalidArgs()
  const routeErrors = [...(WORKTREES.error ? [WORKTREES.error] : []), ...KIND_ERRORS, ...resourceErrors(items), ...(KIND_ERRORS.length ? [] : proxyArgErrors())]
  if (routeErrors.length) return refuseRoute(routeErrors)
  const promises = {}
  for (const item of items) {
    promises[item.slug] = runItem(item, promises)
  }
  const results = await Promise.all(items.map((item) => promises[item.slug]))
  await runBusser(results)
  await appendEvents()
  return {
    events: EVENTS,
    items: results,
    stoppedEarly: breakerTripped,
    reason: breakerTripped ? breakerReason : null,
    ...championReviewSummary(),
  }
}

// A top-level `await` here would conflict with the top-level `return` below: Node's
// module-type detection has to pick CommonJS, where `await` isn't legal at the top
// level, or ESM, where a bare `return` isn't — no format admits both. So this stays
// a plain `return` of the promise `runAll` produces; the runtime (which already
// treats this whole script body as async) resolves it same as any awaited value.
return runAll(A.items)
// GENERATED by scripts/brigade-bundle from workflows/src/brigade-execute.js — edit the source, then re-run scripts/brigade-bundle
