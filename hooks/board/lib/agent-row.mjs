// The words on an agent-panel row for Brigade's own subagents: its role, the packet or
// question it is on, the model it really runs on, how full its context is, and how many
// tokens it has used.
//
// Claude Code asks the hooks module for every agent row. Rows for anyone else's agents get
// null here, so they keep the engine's own drawing. Nothing in this file throws: a row is
// never worth breaking a session over.

// Agent names and the short role each one shows. A user-level copy such as
// brigade-cook-sonnet still reads as its role, because names are matched by containment.
const ROLES = {
  'brigade-cook': 'cook',
  'brigade-cook-heavy': 'cook+',
  'brigade-inspector': 'inspect',
  'brigade-scout': 'scout',
  'brigade-analyst': 'retro',
  'brigade-design': 'design',
  'brigade-busser': 'busser',
  'brigade-proxy': 'proxy',
  'brigade-proxy-heavy': 'proxy',
}

// Longest names first, so brigade-cook-heavy is found before brigade-cook can claim it.
const NAMES = Object.keys(ROLES).sort((a, b) => b.length - a.length)

const MARKS = {
  running: '●',
  in_progress: '●',
  completed: '✓',
  done: '✓',
  failed: '✗',
  killed: '✗',
  error: '✗',
}

const text = value => (typeof value === 'string' ? value : '')

// The role for an agent, read from its type (brigade:brigade-cook) and its name, or null when
// it is not one of Brigade's. The label is left out on purpose: it holds a model's progress
// text, which can mention a brigade agent without being one.
export function roleOf(agent) {
  if (!agent || typeof agent !== 'object') return null
  const haystack = `${text(agent.type)} ${text(agent.name)}`.toLowerCase()
  const name = NAMES.find(candidate => haystack.includes(candidate))
  return name ? ROLES[name] : null
}

// The status mark: the loop's own status first, then the task's when that says nothing useful.
export function markOf(agent) {
  const status = text(agent?.status)
  if (Object.hasOwn(MARKS, status)) return MARKS[status]
  const task = text(agent?.taskStatus)
  if (Object.hasOwn(MARKS, task)) return MARKS[task]
  return '·'
}

// 950 stays 950, 12345 becomes 12k, 1500 becomes 1.5k. Nothing at all for zero or junk.
export function compactTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return ''
  if (n < 1000) return `${Math.round(n)}`
  return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`
}

// The model the row really runs on, squeezed to its family name. A tier promises a model, but an
// org's availableModels list can swap in another one underneath, and only this shows it. Empty
// until Claude Code has resolved the model, which means "not known yet", not "no model".
export function compactModel(id) {
  if (typeof id !== 'string' || !id) return ''
  const family = id.replace(/^.*?claude-/, '').match(/^(opus|sonnet|haiku|fable)/i)
  return family ? family[1].toLowerCase() : ''
}

// What the agent is working on. The Agent call's short description comes first, since workflow
// descriptions are already packet-shaped (cook:auth-guard); the role prefix is dropped because
// the row shows the role already. Control characters go, so a model's text can't restyle the row.
export function subjectOf(agent) {
  const raw = text(agent?.description).trim() || text(agent?.label).trim().split('\n')[0]
  return raw
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .replace(/^(cook|cook-heavy|inspect|verify|review|scout|retro|design|busser|proxy|proxy-heavy)[:/]\s*/i, '')
}

// The row's body for one AgentRow props object, or null to leave the row as the engine draws it.
export function agentRowBody(agent) {
  try {
    const role = roleOf(agent)
    if (!role) return null

    const parts = [`${markOf(agent)} ${role}`]

    const what = subjectOf(agent)
    if (what) parts.push(what)

    const model = compactModel(agent.model)
    if (model) parts.push(model)

    const used = agent.tokenCount
    const window = agent.contextWindowSize
    if (typeof used === 'number' && Number.isFinite(used) && typeof window === 'number' && Number.isFinite(window) && window > 0) {
      parts.push(`${Math.round((used / window) * 100)}% ctx`)
    }

    const tokens = compactTokens(used)
    if (tokens) parts.push(tokens)

    let body = parts.join('  ')
    const width = typeof agent.columns === 'number' && Number.isFinite(agent.columns) && agent.columns > 12 ? Math.floor(agent.columns) : 0
    const chars = Array.from(body)
    if (width && chars.length > width) body = `${chars.slice(0, width - 1).join('')}…`
    return body
  } catch {
    return null
  }
}
