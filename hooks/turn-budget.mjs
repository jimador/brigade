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
// call. First calls that land at the same moment may each run it, and the first to publish its
// result wins; every call then goes by that one.
//
// There is no lock, so a paused or killed call can never hold up or break another. Each call
// counts itself by appending one byte to <id>.calls and reading the file's size. Each notice has
// a marker file, <id>.start, <id>.soft or <id>.final, and only the call that creates the marker
// sends the notice, so it goes out once however the calls overlap.
//
// An agent the execute workflow dispatched is sized by its own station: the hook reads the
// station's id from the first lines of the agent's transcript and takes that station's budgets.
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

// One path from git, or '' when git can't say. Each path gets its own call: git ends every path
// with a newline and doesn't escape one inside it, so two paths in one answer can't be told apart
// when a folder name holds a newline. One answer holds one path, so dropping the single newline git
// adds reads it whole. Nothing else is trimmed, since a folder name can end in a space. A failure,
// a timeout or a missing git gives ''.
function gitPath(cwd, flag) {
  try {
    const out = execFileSync('git', ['rev-parse', '--path-format=absolute', flag], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    })
    return out.endsWith('\n') ? out.slice(0, -1) : out
  } catch {
    return ''
  }
}

// The real path of a folder, or the path as given when it can't be resolved. Git prints real
// paths while the hook input and CLAUDE_PROJECT_DIR may go through a symlink, such as macOS's /var.
function realPath(p) {
  try { return fs.realpathSync(p) } catch { return p }
}

// Two folders for an agent working in cwd. checkout is the root of the checkout cwd sits in, which
// for item work is the worktree itself; its config is the one that applies, and it falls back to
// cwd when git can't say. project is the main checkout. It only matters as a fallback when looking
// for clones: the git-excluded local config lives there, and it should still cover clones working
// in item worktrees.
//
// When the shared git folder is named .git, the main checkout is the folder that holds it. A bare
// repo or one made with --separate-git-dir has no such folder, and git can't name its main work
// tree, so the hook asks CLAUDE_PROJECT_DIR, the folder the session started in: when git there
// reports the same shared git folder, that folder's checkout is the main one. Otherwise project is
// the agent's own checkout, so there is no fallback. Each git call has a 2-second cap, so this
// takes at most 8 seconds.
function gitDirs(cwd) {
  const common = gitPath(cwd, '--git-common-dir')
  const checkout = gitPath(cwd, '--show-toplevel') || cwd
  if (!common) return { project: checkout, checkout }
  if (path.basename(common) === '.git') return { project: path.dirname(common), checkout }
  const started = process.env.CLAUDE_PROJECT_DIR
  if (started && realPath(gitPath(started, '--git-common-dir')) === realPath(common)) {
    const top = gitPath(started, '--show-toplevel')
    if (top) return { project: top, checkout }
  }
  return { project: checkout, checkout }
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
// makes there. BRIGADE_TURN_BUDGET_TEST_LOOKUP_MS exists only for tests: it lets a test shrink the
// wait so a slow config is quick to fake. Real runs never set it.
const CLONE_LOOKUP_MS = Number(process.env.BRIGADE_TURN_BUDGET_TEST_LOOKUP_MS) || 10000

// True when a models map gives some role to this agent name.
const namesAgent = (models, name) => !!models && typeof models === 'object' && Object.values(models).includes(name)

// The ids of every station brigade-config lists for one config location. Throws on any failure,
// like brigadeConfig itself.
function stationIds(project, deadline) {
  const { stations } = brigadeConfig(['stations'], project, deadline)
  return stations.map((s) => s && s.id).filter((id) => typeof id === 'string')
}

// Which models map names this agent for a role: null when none does, { station: null } when the
// default answer does, or { station: id } for the first station, in name order, whose map does.
// brigade-config sorts station names only within each config location, so the hook sorts them
// again: without that, a station in an earlier location would win over one whose name comes first.
// The operator may have set the clone up for the default station or only for one other station,
// and the caller needs to know which, because that same station's budgets size the clone. Any
// failure counts as not named, so an agent we can't be sure about stays silent.
function namedInModels(name, project, deadline = Date.now() + CLONE_LOOKUP_MS) {
  try {
    if (namesAgent(brigadeConfig(['get', 'models'], project, deadline).value, name)) return { station: null }
    for (const id of stationIds(project, deadline).sort()) {
      if (namesAgent(brigadeConfig(['get', 'models', '--station', id], project, deadline).value, name)) return { station: id }
    }
  } catch { /* silent */ }
  return null
}

// The execute workflow starts every item agent's prompt with a line "Brigade station: <id>", naming
// the station the item runs in. The hook input says which agent made the call but not which station
// sent it, so the hook reads that line back from the agent's own transcript. Claude Code has already
// written that file by the agent's first tool call. The workflow harness indents every line of the
// prompt it passes on, so leading spaces are allowed. Only the first three user entries count,
// because the prompt is always among them and anything later could be text the agent read.
const STATION_LINE = /^\s*Brigade station: ([A-Za-z0-9._-]+)\s*$/
const TRANSCRIPT_BYTES = 256 * 1024
const RUN_FOLDERS = 200

// Up to the first TRANSCRIPT_BYTES of a file as text, or null when it is missing or not a regular
// file. The file is opened without waiting, so a FIFO left where a transcript should be can't hang
// the hook, and it is checked to be a regular file before anything is read.
function readHead(file) {
  let fd
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)) } catch { return null }
  try {
    if (!fs.fstatSync(fd).isFile()) return null
    const buf = Buffer.alloc(TRANSCRIPT_BYTES)
    let got = 0
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, got)
      if (n === 0) break
      got += n
    }
    return buf.toString('utf8', 0, got)
  } catch {
    return null
  } finally {
    fs.closeSync(fd)
  }
}

// The start of this agent's own transcript, or null when it can't be found. The session's
// transcript_path is <dir>/<session>.jsonl. An Agent-tool subagent writes to
// <dir>/<session>/subagents/agent-<id>.jsonl, and a workflow agent to a run folder under
// subagents/workflows/. Only the first RUN_FOLDERS run folders are looked at, so a session with a
// huge number of runs can't slow the hook down. The id has already passed the NAME check, so it
// can't climb out of the folder.
function agentTranscript(transcriptPath, id) {
  if (typeof transcriptPath !== 'string' || !transcriptPath) return null
  const sub = path.join(path.dirname(transcriptPath), path.basename(transcriptPath, '.jsonl'), 'subagents')
  const direct = readHead(path.join(sub, `agent-${id}.jsonl`))
  if (direct !== null) return direct
  let runs
  try { runs = fs.opendirSync(path.join(sub, 'workflows')) } catch { return null }
  try {
    for (let i = 0; i < RUN_FOLDERS; i++) {
      const run = runs.readSync()
      if (!run) break
      const text = readHead(path.join(sub, 'workflows', run.name, `agent-${id}.jsonl`))
      if (text !== null) return text
    }
  } finally {
    runs.closeSync()
  }
  return null
}

// The station named by the "Brigade station:" line in the agent's first three user entries, or
// null when there is none. User content is either a string or a list of blocks, and only text
// blocks are read. Lines that don't parse, including one cut off at the read limit, are skipped.
// Any failure means no station.
function dispatchStation(transcriptPath, id) {
  try {
    const text = agentTranscript(transcriptPath, id)
    if (text === null) return null
    let users = 0
    for (const line of text.split('\n')) {
      let entry
      try { entry = JSON.parse(line) } catch { continue }
      if (!entry || entry.type !== 'user') continue
      const content = entry.message && entry.message.content
      const texts = typeof content === 'string'
        ? [content]
        : Array.isArray(content)
          ? content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text)
          : []
      for (const t of texts) {
        for (const l of t.split('\n')) {
          const m = STATION_LINE.exec(l)
          if (m) return m[1]
        }
      }
      if (++users >= 3) break
    }
  } catch { /* no station */ }
  return null
}

// The config folder whose brigade-config lists this station, the checkout first and then the main
// checkout when that is another folder, or null when neither does. A plugin agent takes its budgets
// from there. Both asks share one CLONE_LOOKUP_MS, so a slow config can't hold up the tool for long.
function stationHome(station, { project, checkout }) {
  const deadline = Date.now() + CLONE_LOOKUP_MS
  for (const place of project !== checkout ? [checkout, project] : [checkout]) {
    try {
      if (stationIds(place, deadline).includes(station)) return place
    } catch { /* not listed here */ }
  }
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

// The .claude/agents folders Claude Code reads for an agent in cwd, closest first: the one in cwd
// and in each parent up to the checkout root, then the main checkout root's when that is another
// folder. Claude Code walks up from the working directory and never down, so a folder below cwd is
// left out. A cwd outside the checkout gives cwd and then the checkout root.
function projectAgentDirs(cwd, { project, checkout }) {
  const top = realPath(checkout)
  let here = realPath(cwd)
  const rel = path.relative(top, here)
  const roots = []
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    roots.push(here)
    if (here !== top) roots.push(top)
  } else {
    for (;;) {
      roots.push(here)
      if (here === top) break
      here = path.dirname(here)
    }
  }
  const main = realPath(project)
  if (!roots.includes(main)) roots.push(main)
  return roots.map((root) => path.join(root, '.claude', 'agents'))
}

// Which config folder names a clone, and for which station: { config, station } or null. The
// checkout's own config is asked first. Only when it doesn't name the clone, and the main checkout
// is a different folder, is the main checkout's config asked, so a local-only setting there still
// covers worktrees.
//
// When the agent's prompt named the station that dispatched it, that station decides, in whichever
// of the two folders lists it: the clone is covered only when that station's models map names it,
// and stays silent otherwise. A station neither folder lists is ignored, and the usual rules apply.
//
// Each folder gets one CLONE_LOOKUP_MS for every config call made there, starting at its first
// call, so a slow checkout config can't use up the time the fallback needs. That keeps the whole
// check at most twice CLONE_LOOKUP_MS, plus 8 seconds of git calls, well inside the 60 seconds
// Claude Code gives the hook.
function cloneNamed(name, station, { project, checkout }) {
  const places = project !== checkout ? [checkout, project] : [checkout]
  const deadlines = new Map()
  const deadline = (place) => {
    if (!deadlines.has(place)) deadlines.set(place, Date.now() + CLONE_LOOKUP_MS)
    return deadlines.get(place)
  }
  if (station) {
    let listed = false
    for (const place of places) {
      try {
        if (!stationIds(place, deadline(place)).includes(station)) continue
        listed = true
        const models = brigadeConfig(['get', 'models', '--station', station], place, deadline(place)).value
        if (namesAgent(models, name)) return { config: place, station }
      } catch { /* not named here */ }
    }
    if (listed) return null
  }
  for (const place of places) {
    const named = namedInModels(name, place, deadline(place))
    if (named) return { config: place, station: named.station }
  }
  return null
}

// A clone agent's maxTurns, plus the folder and station whose config named it, or null when it
// isn't one or its definition doesn't set maxTurns. A clone counts only when a models map names it
// for some role, so any other agent (a general-purpose helper, another plugin's agent) stays
// silent.
// Claude Code knows an agent by the name in its front matter, wherever the file sits under an
// agents folder, so that is how its file is found. The folders go in the order Claude Code reads
// them: cwd's .claude/agents and each parent's up to the checkout root, then the main checkout's,
// then the user's folder. The first match is the definition Claude Code runs, so its maxTurns is
// the answer even when it has none; a definition it hides is never used.
function cloneMaxTurns(name, cwd, { project, checkout }, station = null) {
  const named = cloneNamed(name, station, { project, checkout })
  if (!named) return null
  const userDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  const dirs = [...projectAgentDirs(cwd, { project, checkout }), path.join(userDir, 'agents')]
  for (const dir of dirs) {
    for (const file of markdownFiles(dir)) {
      const front = frontMatter(file)
      if (nameOf(front) !== name) continue
      const maxTurns = maxTurnsOf(front)
      return maxTurns ? { maxTurns, config: named.config, station: named.station } : null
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

const readState = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

// Publishes this call's seed as <id>.json unless another call got there first. The seed is written
// in full to a temp file named with this process's pid, then hard-linked into place: the link fails
// when <id>.json already exists, so the first call to publish wins and nobody ever sees a half-written
// file. The temp file goes either way. Any error other than losing the race is thrown, and the
// caller stays silent.
function publishSeed(file, seed) {
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(seed))
  try {
    fs.linkSync(temp, file)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

// Counts this call and returns the count. Each call appends one byte to <id>.calls in a single
// write on a file opened for appending, which the system never interleaves, so after every call has
// finished the file holds exactly one byte per call. The count is the size read straight after the
// write. Two calls that overlap can read the same size, so a count can run a little ahead of the
// call's real place, but never behind it: the call whose byte reaches a warning point always sees
// that point or a later one.
function countCall(calls) {
  const fd = fs.openSync(calls, 'a')
  try {
    fs.writeSync(fd, '.')
    return fs.fstatSync(fd).size
  } finally {
    fs.closeSync(fd)
  }
}

// Creates a notice's marker file and says whether this call made it. Only one process can create a
// given file with the wx flag, so only one call ever wins a notice. Any error other than finding the
// marker already there is thrown, and the caller stays silent.
function claim(marker) {
  try {
    fs.closeSync(fs.openSync(marker, 'wx'))
    return true
  } catch (err) {
    if (err.code === 'EEXIST') return false
    throw err
  }
}

// The markers a notice takes on its way out, its own last. A warning also takes the earlier notices'
// markers, whether or not they are already there, so none of them can go out after it: a start notice
// never follows a warning, and a late wrap-up warning never follows the final one.
const MARKERS = { start: ['start'], soft: ['start', 'soft'], final: ['start', 'soft', 'final'] }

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
  // The seed is the agent's maxTurns and budgets. Working it out can run the config subprocess, and
  // nothing else waits on it: calls that start together may each work one out, and the first to
  // publish wins.
  let seed = readState(file)
  const fresh = !seed
  if (fresh) {
    // Config comes from the checkout the agent runs in, so a worktree's own settings apply to it.
    // A clone that config doesn't name is also looked up in the main checkout's config, and then
    // takes its budgets from that same folder and the station that named it. When the agent's
    // prompt names the station that dispatched it, and the config lists that station, its budgets
    // apply instead of the default answer's.
    const dirs = gitDirs(cwd)
    let found
    if (plugin) {
      const maxTurns = maxTurnsFor(type)
      const station = maxTurns ? dispatchStation(input.transcript_path, id) : null
      const home = station ? stationHome(station, dirs) : null
      found = { maxTurns, config: home || dirs.checkout, station: home ? station : null }
    } else {
      found = cloneMaxTurns(type, cwd, dirs, dispatchStation(input.transcript_path, id))
    }
    const maxTurns = found ? found.maxTurns : null
    seed = { maxTurns, budgets: maxTurns ? readBudgets(found.config, found.station) : DEFAULTS }
  }
  // A plugin agent's file is cheap to read again, so a silent one saves nothing. A clone's first
  // call still goes on to save its decision, even a silent one, so later calls skip the config.
  if ((!seed.maxTurns || !seed.budgets.enabled) && !(fresh && !plugin)) return

  fs.mkdirSync(dir, { recursive: true })
  if (fresh) {
    // Whoever published first, every call goes by the seed that is now on disk.
    publishSeed(file, seed)
    seed = readState(file)
    if (!seed) return
  }
  const { maxTurns, budgets } = seed
  if (!maxTurns || !budgets.enabled) return

  const count = countCall(path.join(dir, `${id}.calls`))
  const { event, text } = noticeFor(count, maxTurns, budgets)
  for (const name of MARKERS[event]) {
    // The earlier markers only need to exist. The last one is this notice's own, and losing it
    // means another call already sent this notice.
    const won = claim(path.join(dir, `${id}.${name}`))
    if (name === event && !won) return
  }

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

// The notice a call with this count would send: the final warning from the final point on, the
// wrap-up warning from the wrap-up point on, and the start notice before that. Whether it goes out
// depends on whether this call wins its marker. In a run of one call at a time, call 1 wins the
// start notice, so it still goes out on call 1 and only there.
function noticeFor(count, maxTurns, budgets) {
  const softAt = Math.ceil(maxTurns * budgets.softFraction)
  const finalAt = maxTurns - budgets.finalReserve
  if (count >= finalAt) {
    return { event: 'final', text: 'Final turns: write your report or brief now and stop.' }
  }
  if (count >= softAt) {
    return { event: 'soft', text: `Turn budget: you have used ${count} of ${maxTurns} turns. Wrap up now: stop new work, commit what passes, and write your artifact. An incomplete report that names what is left, with status blocked, is the expected outcome; never claim done, skip the gate, or weaken a test to finish.` }
  }
  // The start notice is never logged. It only names the wrap-up warning when that warning can
  // actually fire before the final one.
  return {
    event: 'start',
    text: softAt >= finalAt
      ? `Turns available: this run has ${maxTurns} turns. A final warning comes at turn ${finalAt}. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.`
      : `Turns available: this run has ${maxTurns} turns. A wrap-up warning comes at turn ${softAt} and a final one at turn ${finalAt}. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.`,
  }
}

try { main() } catch { /* never block a tool */ }
process.exit(0)
