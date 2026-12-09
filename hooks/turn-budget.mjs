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
// first call and kept in its state, so the config lookup runs at an agent's start, not on every tool
// call. First calls that land at the same moment may each run it, because the lookup sits outside
// the lock so no call waits on it; only one result is kept.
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

// The front matter block of an agent file, or null when the file is missing or has none.
function frontMatter(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return null }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  return front ? front[1] : null
}

// The maxTurns line of a front matter block, or null when it has none. A YAML comment after the
// number is fine, so "maxTurns: 20 # turn cap" still reads as 20.
function maxTurnsOf(front) {
  const m = front && /^maxTurns:\s*(\d+)(?:[ \t]+#.*)?\s*$/m.exec(front)
  return m ? Number(m[1]) : null
}

// The name line of a front matter block, or null when it has none. A quoted name is what sits
// inside the quotes, so a # in there is part of the name. An unquoted one ends where a YAML
// comment starts, so "name: acme # my clone" still names acme.
function nameOf(front) {
  const m = front && /^name:[ \t]*(.*)$/m.exec(front)
  if (!m) return null
  const quoted = /^(['"])(.*?)\1/.exec(m[1])
  if (quoted) return quoted[2]
  return m[1].replace(/(^|\s)#.*$/, '').trim()
}

// Reads the maxTurns line from an agent file's front matter. Null when the file is missing or
// has no such line.
const maxTurnsIn = (file) => maxTurnsOf(frontMatter(file))

function maxTurnsFor(agentType) {
  const name = agentType.slice('brigade:'.length)
  if (!NAME.test(name)) return null
  return maxTurnsIn(path.join(PLUGIN_ROOT, 'agents', `${name}.md`))
}

// Two folders for an agent working in cwd, from one git call. checkout is the root of the checkout
// cwd sits in, which for item work is the worktree itself; its config is the one that applies, and
// it falls back to cwd when git can't say. project is the main checkout, the folder that holds the
// shared .git, and only matters as a fallback when looking for clones: the git-excluded local
// config only lives there, so it should still cover clones working in item worktrees. A bare repo,
// no git at all, or a slow git leaves project at cwd.
function gitDirs(cwd) {
  let out = ''
  try {
    out = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    })
  } catch (err) {
    // Outside a work tree git still prints the common dir before it fails on the top level, so a
    // plain failure keeps what it printed. A timeout or a missing git keeps nothing.
    if (typeof err.status === 'number' && typeof err.stdout === 'string') out = err.stdout
  }
  // Paths are kept exactly as git printed them, since a folder name can end in a space. Only the
  // empty field after the last newline is dropped.
  const lines = out.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const [common, top] = lines
  return {
    project: common && path.basename(common) === '.git' ? path.dirname(common) : cwd,
    checkout: top || cwd,
  }
}

// Runs one brigade-config command with --json and returns the parsed answer. Throws on any
// failure, including a slow config, so callers decide what silence means. A deadline, when given,
// caps the wait so a run of these calls can't hold up the tool for long.
function brigadeConfig(args, project, deadline = Date.now() + 5000) {
  const timeout = Math.min(5000, deadline - Date.now())
  if (timeout <= 0) throw new Error('out of time')
  const raw = execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'brigade-config'), ...args, '--json'], {
    env: { ...process.env, BRIGADE_PROJECT_DIR: project }, stdio: ['ignore', 'pipe', 'ignore'], timeout,
  })
  return JSON.parse(raw)
}

// How long the clone check may spend asking one config location, across every config call it
// makes there. BRIGADE_TURN_BUDGET_TEST_LOOKUP_MS exists only for tests, like the reclaim pause:
// it lets a test shrink the wait so a slow config is quick to fake. Real runs never set it.
const CLONE_LOOKUP_MS = Number(process.env.BRIGADE_TURN_BUDGET_TEST_LOOKUP_MS) || 10000

// Which models map names this agent for a role: null when none does, { station: null } when the
// default answer does, or { station: id } for the first station, in name order, whose map does.
// brigade-config sorts station names only within each config location, so the hook sorts them
// again: without that, a station in an earlier location would win over one whose name comes first.
// The operator may have set the clone up for the default station or only for one other station, and the caller needs to know which, because that same station's
// budgets size the clone. Any failure counts as not named, so an agent we can't be sure about
// stays silent.
function namedInModels(name, project, deadline = Date.now() + CLONE_LOOKUP_MS) {
  const names = (models) => !!models && typeof models === 'object' && Object.values(models).includes(name)
  try {
    if (names(brigadeConfig(['get', 'models'], project, deadline).value)) return { station: null }
    const { stations } = brigadeConfig(['stations'], project, deadline)
    const ids = stations.map((s) => s && s.id).filter((id) => typeof id === 'string').sort()
    for (const id of ids) {
      if (names(brigadeConfig(['get', 'models', '--station', id], project, deadline).value)) return { station: id }
    }
  } catch { /* silent */ }
  return null
}

// True when a folder entry is a plain file, or a symlink that points at one. A broken link or one
// we can't stat doesn't count.
function isRegularFile(dir, e) {
  if (e.isFile()) return true
  if (!e.isSymbolicLink()) return false
  try { return fs.statSync(path.join(dir, e.name)).isFile() } catch { return false }
}

// Every markdown file under dir, this folder's files first and then each subfolder, all in name
// order, so the same tree always gives the same answer. Only regular files count: a FIFO or other
// special file named *.md is skipped, because reading a FIFO waits for a writer and would hang the
// hook. Symlinked folders are skipped so a loop can't trap the hook, and the depth is capped for
// the same reason.
function* markdownFiles(dir, depth = 0) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const e of entries) if (e.name.endsWith('.md') && isRegularFile(dir, e)) yield path.join(dir, e.name)
  if (depth >= 8) return
  for (const e of entries) if (e.isDirectory()) yield* markdownFiles(path.join(dir, e.name), depth + 1)
}

// A clone agent's maxTurns, plus the folder and station whose config named it, or null when it
// isn't one or its definition doesn't set maxTurns. A clone counts only when a models map names it
// for some role, so any other agent (a general-purpose helper, another plugin's agent) stays
// silent. The checkout's own config is asked first. Only when it doesn't name the clone, and the
// main checkout is a different folder, is the main checkout's config asked, so a local-only
// setting there still covers worktrees. Each ask gets its own CLONE_LOOKUP_MS, so a slow checkout
// config can't use up the time the fallback needs. That makes the whole check at most twice
// CLONE_LOOKUP_MS plus git's 2 seconds, well inside the 60 seconds Claude Code gives the hook.
// Claude Code knows an agent by the name in its front matter, wherever the file sits under an
// agents folder, so that is how its file is found. The session's own checkout comes first, since
// that is the project Claude Code runs in even when it is a worktree, then the main checkout, then
// the user's folder. The first match is the definition Claude Code runs, so its maxTurns is the
// answer even when it has none; a definition it hides is never used.
function cloneMaxTurns(name, { project, checkout }) {
  let configDir = checkout
  let named = namedInModels(name, checkout, Date.now() + CLONE_LOOKUP_MS)
  if (!named && project !== checkout) {
    // The fallback gets a fresh deadline of its own, set only now.
    configDir = project
    named = namedInModels(name, project, Date.now() + CLONE_LOOKUP_MS)
  }
  if (!named) return null
  const userDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  const roots = checkout === project ? [project] : [checkout, project]
  const dirs = [...roots.map((root) => path.join(root, '.claude', 'agents')), path.join(userDir, 'agents')]
  for (const dir of dirs) {
    for (const file of markdownFiles(dir)) {
      const front = frontMatter(file)
      if (nameOf(front) !== name) continue
      const maxTurns = maxTurnsOf(front)
      return maxTurns ? { maxTurns, config: configDir, station: named.station } : null
    }
  }
  return null
}

// The budgets that apply, from the given station when one is named, else from the default answer.
function readBudgets(project, station = null) {
  const out = { ...DEFAULTS }
  try {
    const args = station ? ['get', 'budgets', '--station', station] : ['get', 'budgets']
    const v = brigadeConfig(args, project).value || {}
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
    // Config comes from the checkout the agent runs in, so a worktree's own settings apply to it.
    // A clone that config doesn't name is also looked up in the main checkout's config, and then
    // takes its budgets from that same folder and the station that named it.
    const dirs = gitDirs(cwd)
    const found = plugin
      ? { maxTurns: maxTurnsFor(type), config: dirs.checkout, station: null }
      : cloneMaxTurns(type, dirs)
    const maxTurns = found ? found.maxTurns : null
    seed = { count: 0, maxTurns, budgets: maxTurns ? readBudgets(found.config, found.station) : DEFAULTS, soft: false, final: false, start: false }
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
