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
// Claude Code only. Codex hook parity is unverified.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const DEFAULTS = { enabled: true, softFraction: 0.75, finalReserve: 3 }
const PLUGIN_ROOT = process.env.CLAUDE_PLUGIN_ROOT ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function maxTurnsFor(agentType) {
  const name = agentType.slice('brigade:'.length)
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return null
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'agents', `${name}.md`), 'utf8')
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const m = front && /^maxTurns:\s*(\d+)\s*$/m.exec(front[1])
  return m ? Number(m[1]) : null
}

function readBudgets(cwd) {
  const out = { ...DEFAULTS }
  try {
    const raw = execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'brigade-config'), 'get', 'budgets', '--json'], {
      env: { ...process.env, BRIGADE_PROJECT_DIR: cwd }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
    })
    const v = JSON.parse(raw).value || {}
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
      // A lock this old was left by a process that was killed while holding it, since the real
      // work takes milliseconds. Clear it once; if it comes back, someone live has it.
      if (!clearedStale) {
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) {
            clearedStale = true
            fs.rmSync(lock, { force: true })
            continue
          }
        } catch { /* it went away on its own; just try again */ }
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
  if (!id || typeof id !== 'string' || typeof type !== 'string' || !type.startsWith('brigade:')) return
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return
  const cwd = input.cwd || process.cwd()

  const dir = path.join(process.env.CLAUDE_PLUGIN_DATA || os.tmpdir(), 'turn-budget')
  const file = path.join(dir, `${id}.json`)
  // Work out the starting state first, outside the lock: it can run the config subprocess, and
  // holding the lock through that would make every other call for this agent wait on it.
  let seed = readState(file)
  if (!seed) {
    const maxTurns = maxTurnsFor(type)
    seed = { count: 0, maxTurns, budgets: maxTurns ? readBudgets(cwd) : DEFAULTS, soft: false, final: false, start: false }
  }
  if (!seed.maxTurns || !seed.budgets.enabled) return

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
