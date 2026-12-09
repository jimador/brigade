#!/usr/bin/env node
// PostToolUse hook (matcher "*"): tells a running brigade subagent its turn budget on its
// first tool call, then warns it as it nears its maxTurns.
//
// Counts tool calls per agent_id. Tool calls are at least the turns, so a warning never
// comes late. On the first call it says how many turns the run has and where the warnings
// land, so the agent can plan against the real limit. After that it warns once at the soft
// point and once at the final point. Every message goes out as additionalContext, which
// reaches the subagent. Silent for the main session and for any
// agent that is not a brigade agent. Any error exits 0 with no output: it never blocks a tool.
// Every brigade: agent whose file sets maxTurns is covered, the busser (brigade:brigade-busser)
// included, with no list to keep in step.
//
// A user-level or project-level clone that the config's models map names for a role (say a
// sonnet scout clone) is covered too, sized from its own agent file. Claude Code reports such an
// agent by its bare name, with no brigade: prefix. Whether an agent is covered is settled on its
// first call and kept in its state, so the config lookup runs once per agent, not per tool call.
//
// Claude Code only. Codex hook parity is unverified.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DEFAULTS = { enabled: true, softFraction: 0.75, finalReserve: 3 }
const PLUGIN_ROOT = process.env.CLAUDE_PLUGIN_ROOT ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const NAME = /^[A-Za-z0-9_-]+$/

// Reads the maxTurns line from an agent file's front matter. Null when the file is missing or
// has no such line.
function maxTurnsIn(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return null }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const m = front && /^maxTurns:\s*(\d+)\s*$/m.exec(front[1])
  return m ? Number(m[1]) : null
}

function maxTurnsFor(agentType) {
  const name = agentType.slice('brigade:'.length)
  if (!NAME.test(name)) return null
  return maxTurnsIn(path.join(PLUGIN_ROOT, 'agents', `${name}.md`))
}

// Asks brigade-config for one merged setting and returns its value. Throws on any failure,
// including a slow config, so callers decide what silence means.
function configValue(key, cwd) {
  const raw = execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'brigade-config'), 'get', key, '--json'], {
    env: { ...process.env, BRIGADE_PROJECT_DIR: cwd }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
  })
  return JSON.parse(raw).value
}

// The maxTurns of a clone agent, or null when it isn't one. A clone counts only when the models
// map names it for some role, so any other agent (a general-purpose helper, another plugin's
// agent) stays silent. Its file is looked up in the project first, then in the user's Claude
// config folder, and the first one with a maxTurns line wins.
function cloneMaxTurns(name, cwd) {
  try {
    const models = configValue('models', cwd)
    if (!models || typeof models !== 'object' || !Object.values(models).includes(name)) return null
  } catch { return null }
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  for (const dir of [path.join(cwd, '.claude'), configDir]) {
    const turns = maxTurnsIn(path.join(dir, 'agents', `${name}.md`))
    if (turns) return turns
  }
  return null
}

function readBudgets(cwd) {
  const out = { ...DEFAULTS }
  try {
    const v = configValue('budgets', cwd) || {}
    if (typeof v.enabled === 'boolean') out.enabled = v.enabled
    if (typeof v.softFraction === 'number' && v.softFraction > 0 && v.softFraction < 1) out.softFraction = v.softFraction
    if (Number.isInteger(v.finalReserve) && v.finalReserve >= 1) out.finalReserve = v.finalReserve
  } catch { /* defaults */ }
  return out
}

// Sleeps without spinning the CPU. The hook is a short-lived process, so blocking is fine here.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

const LOCK_WAIT_MS = 2000
const LOCK_STALE_MS = 10000
// Test-only: how long a hook waits between finding a lock stale and clearing it. The tests set it
// so that several calls all see the same stale lock before any of them clears it, which is the
// moment a careless reclaim goes wrong. Real runs never set it, so it is zero.
const RECLAIM_PAUSE_MS = Number(process.env.BRIGADE_TURN_BUDGET_TEST_RECLAIM_PAUSE_MS) || 0

// True when the lock was last touched long enough ago that its owner must be gone. The real work
// takes milliseconds, so a lock this old was left by a process that was killed while holding it.
function isStale(file) {
  try { return Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS } catch { return false }
}

// Clears a lock its owner left behind, without ever clearing a lock someone took a moment ago.
// Clearing needs care because of what happens when two calls both see the same old lock: the first
// clears it and takes a fresh one, and if the second then clears by name on its old sighting, it
// deletes that fresh lock and both calls update the count at once. So a call only clears the lock
// while holding a second, short-lived lock, <id>.reclaim, and looks at the lock again under it: it
// goes only if it is still old. Nobody can take a fresh lock while the old one is still in place,
// and nobody else clears it while this call holds the reclaim lock, so what gets removed is the old
// lock just looked at. Returns true when this call did the check, false when another call is doing
// it, and null when the reclaim lock can't be made at all.
function reclaim(lock) {
  const guard = path.join(path.dirname(lock), path.basename(lock, '.lock') + '.reclaim')
  let fd
  try {
    fd = fs.openSync(guard, 'wx')
  } catch (err) {
    if (err.code !== 'EEXIST') return null
    // A reclaim takes microseconds, so a reclaim lock this old was left by a call killed halfway
    // through one. Clear it, or this agent's lock could never be cleared again. This clear goes by
    // name, but it can only go wrong after a kill inside that tiny window, and the caller waits a
    // poll before it tries for the reclaim lock again.
    if (isStale(guard)) fs.rmSync(guard, { force: true })
    return false
  }
  try {
    if (isStale(lock)) fs.rmSync(lock, { force: true })
    return true
  } finally {
    fs.closeSync(fd)
    fs.rmSync(guard, { force: true })
  }
}

// Runs fn while holding <id>.lock, a file that only one process can create. When an agent makes
// several tool calls at once, Claude Code starts one hook process per call, and without the lock
// they all read the same count, all bump it to the same number, and all think they are call 1.
// Returns false without running fn when the lock can't be had, so the caller stays silent.
function withLock(lock, fn) {
  const until = Date.now() + LOCK_WAIT_MS
  let clearedStale = false
  let fd
  for (;;) {
    try {
      fd = fs.openSync(lock, 'wx')
      break
    } catch (err) {
      if (err.code !== 'EEXIST') return false
      // Try to clear a stale lock once; if a lock comes back after that, someone live has it.
      if (!clearedStale && isStale(lock)) {
        if (RECLAIM_PAUSE_MS) pause(RECLAIM_PAUSE_MS)
        const checked = reclaim(lock)
        if (checked === null) return false
        if (checked) {
          clearedStale = true
          continue
        }
      }
      if (Date.now() > until) return false
      pause(20)
    }
  }
  try {
    fs.writeSync(fd, process.pid + '\n')
    fn()
    return true
  } finally {
    fs.closeSync(fd)
    fs.rmSync(lock, { force: true })
  }
}

const readState = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  const { agent_id: id, agent_type: type } = input
  if (!id || typeof id !== 'string' || typeof type !== 'string') return
  const plugin = type.startsWith('brigade:')
  // Anything else is a clone candidate only when it is a bare agent name.
  if (!plugin && !NAME.test(type)) return
  if (!NAME.test(id)) return
  const cwd = input.cwd || process.cwd()

  const dir = path.join(process.env.CLAUDE_PLUGIN_DATA || os.tmpdir(), 'turn-budget')
  const file = path.join(dir, `${id}.json`)
  // Work out the starting state first, outside the lock: it can run the config subprocess, and
  // holding the lock through that would make every other call for this agent wait on it.
  let seed = readState(file)
  const fresh = !seed
  if (fresh) {
    const maxTurns = plugin ? maxTurnsFor(type) : cloneMaxTurns(type, cwd)
    seed = { count: 0, maxTurns, budgets: maxTurns ? readBudgets(cwd) : DEFAULTS, soft: false, final: false, start: false }
  }
  // A plugin agent's file is cheap to read again, so a silent one saves nothing. A clone's first
  // call still goes on to save its decision, even a silent one, so later calls skip the config.
  if ((!seed.maxTurns || !seed.budgets.enabled) && !(fresh && !plugin)) return

  fs.mkdirSync(dir, { recursive: true })
  let state, event, text
  const locked = withLock(path.join(dir, `${id}.lock`), () => {
    // Read again under the lock: another call may have written since the first read.
    state = readState(file) || seed
    ;({ event, text } = decide(state))
    fs.writeFileSync(file, JSON.stringify(state))
  })
  if (!locked || !event) return
  const { count, maxTurns } = state

  const stateDir = path.join(cwd, '.brigade')
  if (event !== 'start' && fs.existsSync(stateDir)) {
    try {
      fs.mkdirSync(path.join(stateDir, 'state'), { recursive: true })
      fs.appendFileSync(path.join(stateDir, 'state', 'turn-budget.jsonl'),
        JSON.stringify({ agent_id: id, agent_type: type, event, count, maxTurns, at: new Date().toISOString() }) + '\n')
    } catch { /* the warning still goes out */ }
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }))
}

// Counts this call and picks the message it should send, if any. Changes state in place.
function decide(state) {
  if (!state.maxTurns || !state.budgets.enabled) return { event: null, text: null }
  state.count += 1
  const { maxTurns, budgets, count } = state
  const softAt = Math.ceil(maxTurns * budgets.softFraction)
  const finalAt = maxTurns - budgets.finalReserve
  let event = null
  let text = null
  if (count >= finalAt && !state.final) {
    event = 'final'; state.final = true
    text = 'Final turns: write your report or brief now and stop.'
  } else if (count >= softAt && count < finalAt && !state.soft) {
    event = 'soft'; state.soft = true
    text = `Turn budget: you have used ${count} of ${maxTurns} turns. Wrap up now: stop new work, commit what passes, and write your artifact. An incomplete report that names what is left, with status blocked, is the expected outcome; never claim done, skip the gate, or weaken a test to finish.`
  } else if (count === 1 && !state.start) {
    // The start notice only goes out when no warning claims call 1, and it is never logged.
    // It only names the wrap-up warning when that warning can actually fire before the final one.
    event = 'start'; state.start = true
    text = softAt >= finalAt
      ? `Turns available: this run has ${maxTurns} turns. A final warning comes at turn ${finalAt}. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.`
      : `Turns available: this run has ${maxTurns} turns. A wrap-up warning comes at turn ${softAt} and a final one at turn ${finalAt}. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.`
  }
  return { event, text }
}

try { main() } catch { /* never block a tool */ }
process.exit(0)
