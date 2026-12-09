// Tests for hooks/turn-budget.mjs, the PostToolUse turn-budget warning. Each test drives the
// real hook with real-shaped hook input against a throwaway project and a fake home.
// Run with `node --test test/scripts/*.test.mjs`.
//
// Contract (C5):
//   R1 silent unless agent_id is set and agent_type starts with "brigade:"
//   R2 silent when the agent file has no maxTurns
//   E1 soft warning exactly once, at ceil(maxTurns * softFraction)
//   E2 final warning exactly once, at maxTurns - finalReserve
//   E3 each warning appends one line to <cwd>/.brigade/state/turn-budget.jsonl
//   E4 budgets.enabled false is silent
//   I1 exit 0 with no output on any internal error, including garbage stdin
//   E5 call 1 tells the agent its budget and where the soft and final warnings land
//   E6 the start notice fires at most once per agent_id, only on call 1
//   I2 the start notice writes no state line; only soft and final are logged
//   I3 when a warning fires on call 1, that warning goes out and the start notice does not
//   E7 when the wrap-up point is at or after the final point, the start notice names only the final warning
//   I4 when the wrap-up point comes before the final point, the start notice and every other message are unchanged
//   L1 calls that overlap for one agent are all counted, and the start notice goes out exactly once
//   N1 sixty calls in parallel bursts send one start, one wrap-up and one final notice and count to 60
//   N2 a leftover <id>.lock or <id>.reclaim file changes nothing
//   N3 no test run leaves a .lock or .reclaim file behind
//   N4 when two first calls race to publish the agent's seed, both use the one published first
//
// There is no lock. The hook counts a call by appending one byte to <id>.calls and reading the
// file's size, and sends a notice only when it is the call that creates that notice's marker file.
//   C1 a user-level clone agent named in the config's models map gets the notice and warnings, sized from its own file
//   C2 a project-level clone file wins over the user-level one
//   C3 CLAUDE_CONFIG_DIR, when set, is where the user-level clone file is looked up
//   C4 an agent type the models map does not name stays silent, even with an agent file
//   C5 a configured clone with no agent file stays silent with exit 0
//   C6 the first call's coverage decision is kept in the agent's state, so a later config change does not flip it
//   C7 a brigade: agent never asks the config for the models map
//   C8 a config that answers with bad JSON leaves a clone silent with exit 0
//   C9 a clone run from a git worktree answers to the main checkout's config, local layer included, for models and budgets
//   C10 a clone named only in one station's models map is covered
//   C11 a clone's file is found by its front matter name, in a subfolder too, not by its file name
//   C12 the first definition found wins: a project one with no maxTurns leaves the clone silent
//   C13 a clone named only in one station's models map takes its budgets from that station
//   C14 an agent definition in the worktree the clone runs in wins over the main checkout's and the user's
//   C15 a name line with a trailing YAML comment still names the clone; a # inside quotes is part of the name
//   C16 config comes from the checkout the agent runs in, so a linked worktree's own config can switch budgets off
//   C17 a maxTurns line with a trailing YAML comment still sizes the clone
//   C18 checkout paths are kept exactly as git prints them, so a worktree folder ending in a space is found
//   C19 with stations in two config locations, the first by name wins, not the first brigade-config lists
//   C20 a FIFO named like an agent file is skipped, not read, so the hook can't hang on it
//   C21 a slow checkout config still leaves the main-checkout fallback its own time
//   G1 a linked worktree whose folder name holds a newline reads its own config and agent file
//   G2 a --separate-git-dir repo's worktree reaches the main work tree's local config through CLAUDE_PROJECT_DIR
//   G3 a bare repo's second worktree reaches the first one's local config through CLAUDE_PROJECT_DIR
//   G4 with cwd in a subfolder, that subfolder's .claude/agents wins over the checkout root's
//   G5 a .claude/agents folder below cwd is never scanned
//   G6 a CLAUDE_PROJECT_DIR that shares no git folder with the agent's checkout is ignored
//
// The execute workflow opens each item agent's prompt with a "Brigade station: <id>" line, and the
// hook reads it from the agent's own transcript to pick that station's budgets.
//   D1 a clone named by two stations takes the budgets of the station that dispatched it
//   D2 a marker for a station whose budgets are off keeps the agent silent, and so does one whose map skips the clone
//   D3 the workflow layout (subagents/workflows/<run>/) and array content are read
//   D4 no transcript gives today's rule
//   D5 a station id the config does not list gives today's rule
//   D6 a marker only in the fourth user entry is ignored
//   D7 a plugin agent dispatched under a station takes that station's budgets
//   D8 the real workflow layout, a harness preamble then two-space-indented prompt lines, is read
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOOK = path.join(ROOT, 'hooks', 'turn-budget.mjs')

// Every throwaway folder setup made, so N3 can look through them all at the end.
const made = []

function setup({ config = null, brigadeDir = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-budget-'))
  made.push(base)
  const project = path.join(base, 'project')
  fs.mkdirSync(project)
  if (brigadeDir) fs.mkdirSync(path.join(project, '.brigade'))
  if (config) fs.writeFileSync(path.join(project, 'brigade.config.json'), JSON.stringify(config))
  const home = path.join(base, 'home')
  fs.mkdirSync(home)
  return { project, home, data: path.join(base, 'data'), base }
}

function fire(env, input, { raw = null, pluginRoot = ROOT, extraEnv = {}, timeout } = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: raw ?? JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd: env.project, ...input }),
    encoding: 'utf8',
    timeout,
    env: { PATH: process.env.PATH, HOME: env.home, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_PLUGIN_DATA: env.data, ...extraEnv },
  })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

const cook = (id = 'agent1') => ({ agent_id: id, agent_type: 'brigade:brigade-cook' }) // maxTurns 60
const context = (out) => JSON.parse(out).hookSpecificOutput.additionalContext
// How many calls the hook has counted for an agent: one byte per call in <id>.calls.
const calls = (env, id) => fs.statSync(path.join(env.data, 'turn-budget', `${id}.calls`)).size
const stateLines = (env) => {
  const f = path.join(env.project, '.brigade', 'state', 'turn-budget.jsonl')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
}

// Runs calls 1..n and returns the outputs of the calls that spoke, keyed by call number.
function run(env, input, n) {
  const spoke = {}
  for (let i = 1; i <= n; i++) {
    const r = fire(env, input)
    assert.equal(r.status, 0)
    if (r.out) spoke[i] = r.out
  }
  return spoke
}

test('R1 main-session input is silent', () => {
  const env = setup()
  const spoke = run(env, {}, 60)
  assert.deepEqual(spoke, {})
  assert.deepEqual(stateLines(env), [])
})

test('R1 a non-brigade agent is silent, and so is an agent_type without agent_id', () => {
  const env = setup()
  assert.deepEqual(run(env, { agent_id: 'x1', agent_type: 'other:brigade-cook' }, 60), {})
  assert.deepEqual(run(env, { agent_type: 'brigade:brigade-cook' }, 60), {})
  assert.deepEqual(run(env, { agent_id: 'x2' }, 60), {})
})

test('R2 a brigade agent with no agent file is silent', () => {
  const env = setup()
  assert.deepEqual(run(env, { agent_id: 'n1', agent_type: 'brigade:no-such-agent' }, 60), {})
})

test('R2 an agent file with no maxTurns is silent', () => {
  const env = setup()
  const root = path.join(env.base, 'plugin')
  fs.mkdirSync(path.join(root, 'agents'), { recursive: true })
  fs.writeFileSync(path.join(root, 'agents', 'plain.md'), '---\nname: plain\n---\nbody\n')
  const spoke = {}
  for (let i = 1; i <= 30; i++) {
    const r = fire(env, { agent_id: 'p1', agent_type: 'brigade:plain' }, { pluginRoot: root })
    assert.equal(r.status, 0)
    if (r.out) spoke[i] = r.out
  }
  assert.deepEqual(spoke, {})
})

test('E1 soft warning fires exactly once, at call 45 of 60, with the specified text', () => {
  const env = setup()
  const spoke = run(env, cook(), 56)
  assert.deepEqual(Object.keys(spoke), ['1', '45'])
  const text = context(spoke[45])
  assert.equal(JSON.parse(spoke[45]).hookSpecificOutput.hookEventName, 'PostToolUse')
  assert.match(text, /^Turn budget: you have used 45 of 60 turns\. Wrap up now: stop new work, commit what passes, and write your artifact\./)
  assert.match(text, /status blocked, is the expected outcome; never claim done, skip the gate, or weaken a test to finish\.$/)
})

test('E2 final warning fires exactly once, at call 57 of 60', () => {
  const env = setup()
  const spoke = run(env, cook(), 60)
  assert.deepEqual(Object.keys(spoke), ['1', '45', '57'])
  assert.equal(context(spoke[57]), 'Final turns: write your report or brief now and stop.')
})

test('E1 counters are per agent_id and the heavy agent uses its own maxTurns', () => {
  const env = setup()
  run(env, cook('a'), 44)
  const heavy = { agent_id: 'h', agent_type: 'brigade:brigade-cook-heavy' } // maxTurns 80, soft 60
  const spoke = run(env, heavy, 60)
  assert.deepEqual(Object.keys(spoke), ['1', '60'])
  assert.match(context(spoke[60]), /used 60 of 80 turns/)
  assert.match(context(fire(env, cook('a')).out), /used 45 of 60 turns/)
})

test('E1 config softFraction and finalReserve move the warning points', () => {
  const env = setup({ config: { budgets: { softFraction: 0.5, finalReserve: 10 } } })
  const spoke = run(env, cook(), 60)
  assert.deepEqual(Object.keys(spoke), ['1', '30', '50'])
})

test('E3 each warning appends one state line when .brigade exists', () => {
  const env = setup()
  run(env, cook(), 60)
  const lines = stateLines(env)
  assert.equal(lines.length, 2)
  assert.deepEqual(lines.map((l) => [l.event, l.count]), [['soft', 45], ['final', 57]])
  for (const l of lines) {
    assert.equal(l.agent_id, 'agent1')
    assert.equal(l.agent_type, 'brigade:brigade-cook')
    assert.equal(l.maxTurns, 60)
    assert.ok(!Number.isNaN(Date.parse(l.at)))
  }
})

test('E3 no .brigade directory means no state file, and the warning still fires', () => {
  const env = setup({ brigadeDir: false })
  const spoke = run(env, cook(), 45)
  assert.deepEqual(Object.keys(spoke), ['1', '45'])
  assert.equal(fs.existsSync(path.join(env.project, '.brigade')), false)
})

test('E5 start notice fires once, at call 1, with the budget numbers', () => {
  const env = setup()
  const spoke = run(env, cook(), 3)
  assert.deepEqual(Object.keys(spoke), ['1'])
  assert.equal(context(spoke[1]), 'Turns available: this run has 60 turns. A wrap-up warning comes at turn 45 and a final one at turn 57. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.')
})

test("E5 the heavy agent's notice names its own budget", () => {
  const env = setup()
  const spoke = run(env, { agent_id: 'h1', agent_type: 'brigade:brigade-cook-heavy' }, 1)
  assert.match(context(spoke[1]), /^Turns available: this run has 80 turns\. A wrap-up warning comes at turn 60 and a final one at turn 77\./)
})

test('E7 a budget with no room for the wrap-up warning announces only the final one', () => {
  const env = setup({ config: { budgets: { softFraction: 0.75, finalReserve: 15 } } })
  const spoke = run(env, cook(), 1)
  assert.deepEqual(Object.keys(spoke), ['1'])
  assert.equal(context(spoke[1]), 'Turns available: this run has 60 turns. A final warning comes at turn 45. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.')
})

test('I2 the start notice writes no state line', () => {
  const env = setup()
  run(env, cook(), 1)
  assert.deepEqual(stateLines(env), [])
})

test('I3 a budget whose final warning lands on call 1 sends only the final warning', () => {
  const env = setup()
  const root = path.join(env.base, 'plugin')
  fs.mkdirSync(path.join(root, 'agents'), { recursive: true })
  fs.writeFileSync(path.join(root, 'agents', 'tiny.md'), '---\nname: tiny\nmaxTurns: 4\n---\nbody\n')
  const spoke = {}
  for (let i = 1; i <= 3; i++) {
    const r = fire(env, { agent_id: 't1', agent_type: 'brigade:tiny' }, { pluginRoot: root })
    assert.equal(r.status, 0)
    if (r.out) spoke[i] = r.out
  }
  assert.deepEqual(Object.keys(spoke), ['1'])
  assert.equal(context(spoke[1]), 'Final turns: write your report or brief now and stop.')
})

test('E4 budgets.enabled false is silent and writes no state', () => {
  const env = setup({ config: { budgets: { enabled: false } } })
  assert.deepEqual(run(env, cook(), 60), {})
  assert.deepEqual(stateLines(env), [])
})

test('I1 garbage stdin exits 0 with no output', () => {
  const env = setup()
  for (const raw of ['', 'not json', '{"agent_id":', '[]', 'null', '\u0000\u0001']) {
    const r = fire(env, {}, { raw })
    assert.equal(r.status, 0, JSON.stringify(raw))
    assert.equal(r.out, '')
  }
})

test('I1 an unwritable counter directory exits 0 with no output', () => {
  const env = setup()
  fs.writeFileSync(env.data, 'a file, not a directory')
  const spoke = run(env, cook(), 50)
  assert.deepEqual(spoke, {})
})

// Starts one hook process without waiting for it, so several can overlap.
function fireAsync(env, input, extraEnv = {}, pluginRoot = ROOT) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK], {
      env: { PATH: process.env.PATH, HOME: env.home, CLAUDE_PLUGIN_ROOT: pluginRoot, CLAUDE_PLUGIN_DATA: env.data, ...extraEnv },
    })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.on('close', (status) => resolve({ status, out }))
    child.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', cwd: env.project, ...input }))
  })
}

test('L1 eight overlapping calls for a fresh agent send one start notice and count to 8', async () => {
  const env = setup()
  const results = await Promise.all(Array.from({ length: 8 }, () => fireAsync(env, cook('race'))))
  for (const r of results) assert.equal(r.status, 0)
  const notices = results.filter((r) => r.out && context(r.out).startsWith('Turns available:'))
  assert.equal(notices.length, 1)
  const count = () => calls(env, 'race')
  assert.equal(count(), 8)
  // A lost count is rare in any one burst, so keep going in bursts of 8 up to call 56 and check
  // nothing went missing and the wrap-up warning at call 45 went out once.
  let warnings = 0
  for (let round = 2; round <= 7; round++) {
    const burst = await Promise.all(Array.from({ length: 8 }, () => fireAsync(env, cook('race'))))
    warnings += burst.filter((r) => r.out && context(r.out).startsWith('Turn budget:')).length
    assert.equal(count(), round * 8)
  }
  assert.equal(warnings, 1)
})

// Writes an agent file with the given maxTurns into <dir>/agents/<name>.md.
function agentFile(dir, name, maxTurns) {
  fs.mkdirSync(path.join(dir, 'agents'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'agents', `${name}.md`), `---\nname: ${name}\nmaxTurns: ${maxTurns}\n---\nbody\n`)
}

test('N1 sixty calls in parallel bursts send one start, one wrap-up and one final notice and count to 60', async () => {
  const env = setup()
  // Any one burst only sometimes hits a bad interleaving, so run five rounds, each for a fresh agent.
  for (let round = 1; round <= 5; round++) {
    const id = `burst${round}`
    const texts = []
    for (let burst = 0; burst < 5; burst++) {
      const results = await Promise.all(Array.from({ length: 12 }, () => fireAsync(env, cook(id))))
      for (const r of results) assert.equal(r.status, 0)
      for (const r of results) if (r.out) texts.push(context(r.out))
    }
    const kinds = texts.map((t) => t.split(':')[0]).sort()
    assert.deepEqual(kinds, ['Final turns', 'Turn budget', 'Turns available'], `round ${round}: notices`)
    assert.equal(calls(env, id), 60, `round ${round}: count`)
  }
})

test('N2 a leftover lock and reclaim file change nothing', () => {
  const env = setup()
  const dir = path.join(env.data, 'turn-budget')
  fs.mkdirSync(dir, { recursive: true })
  // One looks freshly taken and one looks long abandoned; the hook pays no attention to either.
  const lock = path.join(dir, 'left.lock')
  const guard = path.join(dir, 'left.reclaim')
  fs.writeFileSync(lock, '12345\n')
  fs.writeFileSync(guard, '12345\n')
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(guard, old, old)
  const spoke = run(env, cook('left'), 60)
  assert.deepEqual(Object.keys(spoke), ['1', '45', '57'])
  assert.equal(calls(env, 'left'), 60)
  assert.equal(fs.readFileSync(lock, 'utf8'), '12345\n')
  assert.equal(fs.readFileSync(guard, 'utf8'), '12345\n')
  // Planted by this test, so cleared here; N3 checks the hook never leaves one of its own.
  fs.rmSync(lock)
  fs.rmSync(guard)
})

test('N4 two calls racing to publish the seed both use the one that got there first', async () => {
  const env = setup()
  // A stub brigade-config whose first caller is told budgets that put the final warning on call 1,
  // and then waits a second before answering, so it publishes last. Every later caller is told a
  // wrap-up point of 10 at once. A call that kept its own seed would send the final warning.
  const root = path.join(env.base, 'racing-plugin')
  agentFile(root, 'twenty', 20)
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  const first = path.join(env.base, 'first-asker')
  fs.writeFileSync(path.join(root, 'scripts', 'brigade-config'), `const fs = require('node:fs')
let value = { softFraction: 0.5 }
try {
  fs.closeSync(fs.openSync(${JSON.stringify(first)}, 'wx'))
  value = { finalReserve: 19 }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
} catch { /* someone asked first */ }
process.stdout.write(JSON.stringify({ value }))
`)
  const input = { agent_id: 'seed1', agent_type: 'brigade:twenty' }
  const results = await Promise.all([1, 2].map(() => fireAsync(env, input, {}, root)))
  for (const r of results) assert.equal(r.status, 0)
  const said = results.filter((r) => r.out).map((r) => context(r.out))
  assert.equal(said.length, 1, JSON.stringify(said))
  assert.match(said[0], /^Turns available: this run has 20 turns\. A wrap-up warning comes at turn 10 and a final one at turn 17\./)
  const dir = path.join(env.data, 'turn-budget')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'seed1.json'), 'utf8')).budgets.softFraction, 0.5)
  assert.equal(calls(env, 'seed1'), 2)
  // Both temp files were removed, the losing one included.
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [])
})

// Like run, but passes options through to fire.
function runWith(env, input, n, opts) {
  const spoke = {}
  for (let i = 1; i <= n; i++) {
    const r = fire(env, input, opts)
    assert.equal(r.status, 0)
    if (r.out) spoke[i] = r.out
  }
  return spoke
}

const clone = (id = 'clone1', type = 'acme-scout-clone') => ({ agent_id: id, agent_type: type })

test('C1 a configured clone gets the same notice and warnings as a plugin agent with its maxTurns', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const spoke = run(env, clone(), 20)
  assert.equal(context(spoke[1]), 'Turns available: this run has 20 turns. A wrap-up warning comes at turn 15 and a final one at turn 17. Spend the turns the work needs, and have your report, brief or verdict written before the final warning.')

  // A plugin agent with maxTurns 20 speaks at exactly the same calls.
  const root = path.join(env.base, 'plugin')
  agentFile(root, 'twenty', 20)
  const plugin = runWith(env, { agent_id: 'p20', agent_type: 'brigade:twenty' }, 20, { pluginRoot: root })
  assert.deepEqual(Object.keys(spoke), Object.keys(plugin))
  assert.deepEqual(Object.keys(spoke), ['1', '15', '17'])
  assert.match(context(spoke[15]), /^Turn budget: you have used 15 of 20 turns\./)
  assert.equal(context(spoke[17]), 'Final turns: write your report or brief now and stop.')
  const lines = stateLines(env).filter((l) => l.agent_id === 'clone1')
  assert.deepEqual(lines.map((l) => [l.event, l.count, l.agent_type]), [['soft', 15, 'acme-scout-clone'], ['final', 17, 'acme-scout-clone']])
})

test('C2 a project-level clone file wins over the user-level one', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  agentFile(path.join(env.project, '.claude'), 'acme-scout-clone', 12)
  const spoke = run(env, clone(), 1)
  assert.match(context(spoke[1]), /^Turns available: this run has 12 turns\./)
})

test('C3 CLAUDE_CONFIG_DIR is where the user-level clone file is found', () => {
  const env = setup({ config: { models: { cook: 'acme-cook-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-cook-clone', 20)
  const configDir = path.join(env.base, 'claude-config')
  agentFile(configDir, 'acme-cook-clone', 16)
  const spoke = runWith(env, clone('c16', 'acme-cook-clone'), 1, { extraEnv: { CLAUDE_CONFIG_DIR: configDir } })
  assert.match(context(spoke[1]), /^Turns available: this run has 16 turns\./)
})

test('C4 an agent type the config does not name stays silent, even with an agent file', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-other', 20)
  assert.deepEqual(run(env, clone('o1', 'acme-other'), 5), {})
  assert.deepEqual(stateLines(env), [])
})

test('C5 a configured clone with no agent file stays silent with exit 0', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  assert.deepEqual(run(env, clone(), 20), {})
})

test("C6 the first call's decision sticks: a clone named in the config later stays silent", () => {
  const env = setup()
  agentFile(path.join(env.home, '.claude'), 'acme-late', 20)
  assert.deepEqual(run(env, clone('late1', 'acme-late'), 1), {})
  fs.writeFileSync(path.join(env.project, 'brigade.config.json'), JSON.stringify({ models: { scout: 'acme-late' } }))
  assert.deepEqual(run(env, clone('late1', 'acme-late'), 5), {})
  const saved = JSON.parse(fs.readFileSync(path.join(env.data, 'turn-budget', 'late1.json'), 'utf8'))
  assert.equal(saved.maxTurns, null)
  // A fresh agent of the same type is covered now, so the silence above came from the saved decision.
  assert.match(context(fire(env, clone('late2', 'acme-late')).out), /^Turns available: this run has 20 turns\./)
})

// A fake plugin root whose brigade-config appends the key it was asked for to calls.log and
// prints the given text.
function fakePlugin(env, output) {
  const root = path.join(env.base, 'fake-plugin')
  agentFile(root, 'twenty', 20)
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  const log = path.join(env.base, 'calls.log')
  fs.writeFileSync(path.join(root, 'scripts', 'brigade-config'),
    `const fs = require('node:fs')\nfs.appendFileSync(${JSON.stringify(log)}, process.argv[3] + '\\n')\nprocess.stdout.write(${JSON.stringify(output)})\n`)
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [])
  return { root, calls }
}

test('C7 a brigade: agent never asks the config for the models map', () => {
  const env = setup()
  const { root, calls } = fakePlugin(env, JSON.stringify({ value: {} }))
  const spoke = runWith(env, { agent_id: 'p1', agent_type: 'brigade:twenty' }, 3, { pluginRoot: root })
  assert.deepEqual(Object.keys(spoke), ['1'])
  assert.deepEqual(calls(), ['budgets'])
})

test('C8 a config that answers with bad JSON leaves a clone silent with exit 0', () => {
  const env = setup()
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const { root, calls } = fakePlugin(env, 'not json')
  assert.deepEqual(runWith(env, clone(), 5, { pluginRoot: root }), {})
  assert.deepEqual(calls(), ['models'])
})

// Runs git in the throwaway project with a test identity and no signing, away from the real
// user's git config.
function git(env, ...args) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=alex', '-c', 'user.email=alex@example.com', ...args], {
    cwd: env.project, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: env.home, GIT_CONFIG_NOSYSTEM: '1' },
  })
  assert.equal(r.status, 0, r.stderr)
}

test("C9 a clone working in a git worktree is covered by the main checkout's local config", () => {
  const env = setup()
  git(env, 'init', '-q')
  fs.writeFileSync(path.join(env.project, 'README.md'), 'acme\n')
  git(env, 'add', 'README.md')
  git(env, 'commit', '-q', '-m', 'init')
  const worktree = path.join(env.base, 'worktree')
  git(env, 'worktree', 'add', '-q', worktree)
  // The local layer is git-excluded in real projects, so only the main checkout has it.
  fs.writeFileSync(path.join(env.project, '.brigade', 'config.local.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { softFraction: 0.5 } }))
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('wt1'), cwd: worktree })
  assert.equal(r.status, 0)
  // The wrap-up point at turn 10 shows the budgets came from the main checkout too.
  assert.match(context(r.out), /^Turns available: this run has 20 turns\. A wrap-up warning comes at turn 10 and a final one at turn 17\./)
})

test("C10 a clone named only in one station's models map is covered", () => {
  const env = setup()
  fs.writeFileSync(path.join(env.project, 'brigade.config-acme.json'), JSON.stringify({ models: { scout: 'acme-scout-clone' } }))
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const spoke = run(env, clone('st1'), 1)
  assert.match(context(spoke[1]), /^Turns available: this run has 20 turns\./)
})

test('C11 a clone file in a subfolder is found by its front matter name, not its file name', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  const agents = path.join(env.home, '.claude', 'agents')
  fs.mkdirSync(path.join(agents, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(agents, 'sub', 'whatever.md'), '---\nname: acme-scout-clone\nmaxTurns: 18\n---\nbody\n')
  // A file named after the clone that defines some other agent is not the clone.
  fs.writeFileSync(path.join(agents, 'acme-scout-clone.md'), '---\nname: acme-other\nmaxTurns: 30\n---\nbody\n')
  const spoke = run(env, clone('sub1'), 1)
  assert.match(context(spoke[1]), /^Turns available: this run has 18 turns\./)
})

test('C12 a project definition with no maxTurns shadows a user one that has it, so the clone stays silent', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 18)
  fs.mkdirSync(path.join(env.project, '.claude', 'agents'), { recursive: true })
  fs.writeFileSync(path.join(env.project, '.claude', 'agents', 'acme-scout-clone.md'), '---\nname: acme-scout-clone\n---\nbody\n')
  assert.deepEqual(run(env, clone('sh1'), 20), {})
})

test("C13 a clone named only in one station takes that station's budgets", () => {
  // The station switches budgets off, so the clone it names stays silent.
  const off = setup()
  fs.writeFileSync(path.join(off.project, 'brigade.config-acme.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { enabled: false } }))
  agentFile(path.join(off.home, '.claude'), 'acme-scout-clone', 20)
  assert.deepEqual(run(off, clone('st-off'), 20), {})
  assert.deepEqual(stateLines(off), [])

  // The station keeps 5 turns in reserve, so the final warning lands at 15, not 17.
  const env = setup()
  fs.writeFileSync(path.join(env.project, 'brigade.config-acme.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { finalReserve: 5 } }))
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const spoke = run(env, clone('st-reserve'), 20)
  assert.match(context(spoke[1]), /^Turns available: this run has 20 turns. A final warning comes at turn 15./)
  assert.deepEqual(Object.keys(spoke), ['1', '15'])
  assert.equal(context(spoke[15]), 'Final turns: write your report or brief now and stop.')
})

test("C14 a worktree's own agent definition wins over the user one", () => {
  const env = setup()
  git(env, 'init', '-q')
  fs.writeFileSync(path.join(env.project, 'README.md'), 'acme\n')
  git(env, 'add', 'README.md')
  git(env, 'commit', '-q', '-m', 'init')
  const worktree = path.join(env.base, 'worktree')
  git(env, 'worktree', 'add', '-q', worktree)
  fs.writeFileSync(path.join(env.project, '.brigade', 'config.local.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone', cook: 'acme-cook-clone' } }))
  agentFile(path.join(worktree, '.claude'), 'acme-scout-clone', 33)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('wt-own'), cwd: worktree })
  assert.equal(r.status, 0)
  assert.match(context(r.out), /^Turns available: this run has 33 turns./)

  // With no definition in the worktree, the main checkout's still beats the user's.
  agentFile(path.join(env.project, '.claude'), 'acme-cook-clone', 25)
  agentFile(path.join(env.home, '.claude'), 'acme-cook-clone', 20)
  const main = fire(env, { ...clone('wt-main', 'acme-cook-clone'), cwd: worktree })
  assert.equal(main.status, 0)
  assert.match(context(main.out), /^Turns available: this run has 25 turns./)
})

test('C15 a name line with a trailing comment still names the clone', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone', cook: 'acme-cook-clone' } } })
  const agents = path.join(env.home, '.claude', 'agents')
  fs.mkdirSync(agents, { recursive: true })
  fs.writeFileSync(path.join(agents, 'scout.md'), '---\nname: acme-scout-clone # personal clone\nmaxTurns: 18\n---\nbody\n')
  assert.match(context(fire(env, clone('cm1')).out), /^Turns available: this run has 18 turns./)

  // Inside quotes a # is part of the name, so this file does not define acme-cook-clone, and the
  // one after it in name order does.
  fs.writeFileSync(path.join(agents, 'a-cook.md'), '---\nname: "acme-cook-clone # not a comment"\nmaxTurns: 30\n---\nbody\n')
  fs.writeFileSync(path.join(agents, 'b-cook.md'), '---\nname: acme-cook-clone\nmaxTurns: 14\n---\nbody\n')
  assert.match(context(fire(env, clone('cm2', 'acme-cook-clone')).out), /^Turns available: this run has 14 turns./)
})

// A git repo in the throwaway project with one commit, plus a linked worktree at <base>/<name>.
// Detached, so a folder name that is not a valid branch name still works.
function repoWithWorktree(env, name) {
  git(env, 'init', '-q')
  fs.writeFileSync(path.join(env.project, 'README.md'), 'acme\n')
  git(env, 'add', 'README.md')
  git(env, 'commit', '-q', '-m', 'init')
  const worktree = path.join(env.base, name)
  git(env, 'worktree', 'add', '-q', '--detach', worktree)
  return worktree
}

test("C16 a linked worktree's own config silences a built-in cook", () => {
  const env = setup()
  const worktree = repoWithWorktree(env, 'worktree')
  // Only the worktree switches budgets off; the main checkout has no budgets setting at all.
  fs.writeFileSync(path.join(worktree, 'brigade.config.json'), JSON.stringify({ budgets: { enabled: false } }))
  const r = fire(env, { ...cook('wt-quiet'), cwd: worktree })
  assert.equal(r.status, 0)
  assert.equal(r.out, '')
  // The same cook in the main checkout still hears its notice, so the silence came from the worktree.
  assert.match(context(fire(env, cook('main-loud')).out), /^Turns available: this run has 60 turns\./)
})

test('C17 a maxTurns line with a trailing comment still sizes the clone', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  const agents = path.join(env.home, '.claude', 'agents')
  fs.mkdirSync(agents, { recursive: true })
  fs.writeFileSync(path.join(agents, 'scout.md'), '---\nname: acme-scout-clone\nmaxTurns: 20 # turn cap\n---\nbody\n')
  assert.match(context(fire(env, clone('mt1')).out), /^Turns available: this run has 20 turns\./)
})

test('C18 a worktree path ending in a space still finds its own agent file', () => {
  const env = setup()
  const worktree = repoWithWorktree(env, 'worktree ')
  fs.writeFileSync(path.join(env.project, '.brigade', 'config.local.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' } }))
  agentFile(path.join(worktree, '.claude'), 'acme-scout-clone', 33)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('wt-space'), cwd: worktree })
  assert.equal(r.status, 0)
  assert.match(context(r.out), /^Turns available: this run has 33 turns\./)
})

test('C19 the first station by name sizes a clone even when it lives in a later config location', () => {
  // brigade-config lists the team location's stations before the local one's, so it lists zeta
  // first. The hook walks stations in name order, so alpha, the local one, is the station that counts.
  const env = setup()
  fs.writeFileSync(path.join(env.project, 'brigade.config-zeta.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { enabled: false } }))
  fs.writeFileSync(path.join(env.project, '.brigade', 'config.local-alpha.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { finalReserve: 5 } }))
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const spoke = run(env, clone('st-order'), 20)
  assert.match(context(spoke[1]), /^Turns available: this run has 20 turns. A final warning comes at turn 15./)
  assert.deepEqual(Object.keys(spoke), ['1', '15'])
})

test('C20 a FIFO named like an agent file is skipped, not read', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  // The project folder is searched first, and aaa.md sorts first in it. Reading it would wait
  // forever for a writer, so the hook only gets through if it never opens it.
  const agents = path.join(env.project, '.claude', 'agents')
  fs.mkdirSync(agents, { recursive: true })
  const made = spawnSync('mkfifo', [path.join(agents, 'aaa.md')], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const r = fire(env, clone('fifo1'), { timeout: 15000 })
  assert.equal(r.status, 0, 'the hook finished instead of hanging on the FIFO')
  assert.match(context(r.out), /^Turns available: this run has 20 turns\./)
})

test('C21 a slow checkout config still leaves the fallback its own time', () => {
  const env = setup()
  const worktree = repoWithWorktree(env, 'worktree')
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  // A stub brigade-config that takes 1.5 seconds and names nothing when asked about the worktree,
  // and names the clone at once when asked about the main checkout. Git may print the folders
  // through a symlinked temp path, so both sides are compared by their real paths.
  const root = path.join(env.base, 'slow-plugin')
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(root, 'scripts', 'brigade-config'), `const fs = require('node:fs')
const asked = fs.realpathSync(process.env.BRIGADE_PROJECT_DIR)
const [cmd, key] = process.argv.slice(2)
let answer = { value: null }
if (asked === fs.realpathSync(${JSON.stringify(worktree)})) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
  if (cmd === 'stations') answer = { stations: [] }
} else if (cmd === 'get' && key === 'models' && !process.argv.includes('--station')) {
  answer = { value: { scout: 'acme-scout-clone' } }
} else if (cmd === 'stations') {
  answer = { stations: [] }
}
process.stdout.write(JSON.stringify(answer))
`)
  // Each config location gets one second here, so the worktree's ask runs out and the main
  // checkout's ask still needs time of its own to name the clone.
  const r = fire(env, { ...clone('slow1'), cwd: worktree }, { pluginRoot: root, extraEnv: { BRIGADE_TURN_BUDGET_TEST_LOOKUP_MS: '1000' } })
  assert.equal(r.status, 0)
  assert.notEqual(r.out, '', 'the hook stayed silent, so the fallback never got to ask')
  assert.match(context(r.out), /^Turns available: this run has 20 turns\./)
})

// Runs git in any folder with the same test identity as git(), for fixtures that need a repo
// somewhere other than the throwaway project.
function gitAt(env, cwd, ...args) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=alex', '-c', 'user.email=alex@example.com', ...args], {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: env.home, GIT_CONFIG_NOSYSTEM: '1' },
  })
  assert.equal(r.status, 0, r.stderr)
}

// A repo whose shared git folder is <base>/sep.gitdir, with the project as its main work tree and a
// detached linked worktree at <base>/<name>.
function separateGitDir(env, name) {
  git(env, 'init', '-q', '--separate-git-dir', path.join(env.base, 'sep.gitdir'))
  fs.writeFileSync(path.join(env.project, 'README.md'), 'acme\n')
  git(env, 'add', 'README.md')
  git(env, 'commit', '-q', '-m', 'init')
  const worktree = path.join(env.base, name)
  git(env, 'worktree', 'add', '-q', '--detach', worktree)
  return worktree
}

// Writes a local config layer that names the clone for the scout role.
function localConfig(dir, extra = {}) {
  fs.mkdirSync(path.join(dir, '.brigade'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.brigade', 'config.local.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, ...extra }))
}

test('G1 a worktree whose folder name holds a newline reads its own config and agent file', () => {
  const env = setup()
  const worktree = repoWithWorktree(env, 'nl-a\nb')
  // Only the worktree names the clone, and its wrap-up point of 17 of 33 shows its budgets applied.
  fs.writeFileSync(path.join(worktree, 'brigade.config.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { softFraction: 0.5 } }))
  agentFile(path.join(worktree, '.claude'), 'acme-scout-clone', 33)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('wt-nl'), cwd: worktree })
  assert.equal(r.status, 0)
  assert.notEqual(r.out, '', 'the hook stayed silent, so it lost the worktree path')
  assert.match(context(r.out), /^Turns available: this run has 33 turns\. A wrap-up warning comes at turn 17 and a final one at turn 30\./)
})

test('G2 a --separate-git-dir worktree finds the main work tree through CLAUDE_PROJECT_DIR', () => {
  const env = setup()
  const worktree = separateGitDir(env, 'sep-wt')
  localConfig(env.project)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('sep1'), cwd: worktree }, { extraEnv: { CLAUDE_PROJECT_DIR: env.project } })
  assert.equal(r.status, 0)
  assert.notEqual(r.out, '', 'the main work tree\'s local config was never asked')
  assert.match(context(r.out), /^Turns available: this run has 20 turns\./)
})

test('G3 a worktree of a bare repo finds the first worktree through CLAUDE_PROJECT_DIR', () => {
  const env = setup()
  git(env, 'init', '-q')
  fs.writeFileSync(path.join(env.project, 'README.md'), 'acme\n')
  git(env, 'add', 'README.md')
  git(env, 'commit', '-q', '-m', 'init')
  const bare = path.join(env.base, 'bare.git')
  git(env, 'clone', '-q', '--bare', env.project, bare)
  const first = path.join(env.base, 'wt-one')
  const second = path.join(env.base, 'wt-two')
  gitAt(env, bare, 'worktree', 'add', '-q', '--detach', first)
  gitAt(env, bare, 'worktree', 'add', '-q', '--detach', second)
  localConfig(first)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('bare1'), cwd: second }, { extraEnv: { CLAUDE_PROJECT_DIR: first } })
  assert.equal(r.status, 0)
  assert.notEqual(r.out, '', 'the first worktree\'s local config was never asked')
  assert.match(context(r.out), /^Turns available: this run has 20 turns\./)
})

test("G4 an agent file in the cwd's own .claude/agents wins over the checkout root's", () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  git(env, 'init', '-q')
  const sub = path.join(env.project, 'sub')
  agentFile(path.join(sub, '.claude'), 'acme-scout-clone', 20)
  agentFile(path.join(env.project, '.claude'), 'acme-scout-clone', 30)
  const r = fire(env, { ...clone('sub-cwd'), cwd: sub })
  assert.equal(r.status, 0)
  assert.match(context(r.out), /^Turns available: this run has 20 turns\./)
})

test('G5 an agent file in a subfolder below cwd is never found', () => {
  const env = setup({ config: { models: { scout: 'acme-scout-clone' } } })
  git(env, 'init', '-q')
  agentFile(path.join(env.project, 'sub', '.claude'), 'acme-scout-clone', 20)
  assert.deepEqual(run(env, clone('below1'), 3), {})
})

test('G6 a CLAUDE_PROJECT_DIR in an unrelated repo is ignored', () => {
  const env = setup()
  const worktree = separateGitDir(env, 'sep-wt')
  // The unrelated repo names the clone and the repo the agent works in does not, so a hook that
  // trusted CLAUDE_PROJECT_DIR without checking the shared git folder would speak.
  const other = path.join(env.base, 'other')
  fs.mkdirSync(other)
  gitAt(env, other, 'init', '-q')
  localConfig(other)
  agentFile(path.join(other, '.claude'), 'acme-scout-clone', 20)
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
  const r = fire(env, { ...clone('stray1'), cwd: worktree }, { extraEnv: { CLAUDE_PROJECT_DIR: other } })
  assert.equal(r.status, 0)
  assert.equal(r.out, '')
})

// Writes a fake transcript folder the way Claude Code lays one out and returns the parent
// session's transcript_path. The agent's own file goes to <session>/subagents/agent-<id>.jsonl,
// or under subagents/workflows/<run>/ when a run is given. Each entry is either a user message's
// content (a string or an array of blocks) or { assistant: text } for an assistant turn between them.
function transcript(env, id, entries, { run: runId = null } = {}) {
  const dir = path.join(env.base, 'transcripts')
  const session = path.join(dir, 'session1')
  const sub = runId ? path.join(session, 'subagents', 'workflows', runId) : path.join(session, 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(dir, 'session1.jsonl'), '')
  const lines = entries.map((e) => (e && e.assistant !== undefined
    ? { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: e.assistant }] } }
    : { type: 'user', message: { role: 'user', content: e } }))
  fs.writeFileSync(path.join(sub, `agent-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return path.join(dir, 'session1.jsonl')
}

// Two stations that both name the clone, with different budgets. Without a marker alpha wins,
// being first by name, and its 5-turn reserve puts the final warning at 15. Media's wrap-up point
// of 0.5 puts its warnings at 10 and 17, so the notice shows which station sized the clone.
function twoStations(env, extra = {}) {
  fs.writeFileSync(path.join(env.project, 'brigade.config-alpha.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { finalReserve: 5 } }))
  fs.writeFileSync(path.join(env.project, 'brigade.config-media.json'),
    JSON.stringify({ models: { scout: 'acme-scout-clone' }, budgets: { softFraction: 0.5 } }))
  for (const [id, config] of Object.entries(extra)) {
    fs.writeFileSync(path.join(env.project, `brigade.config-${id}.json`), JSON.stringify(config))
  }
  agentFile(path.join(env.home, '.claude'), 'acme-scout-clone', 20)
}
const ALPHA_RULE = /^Turns available: this run has 20 turns\. A final warning comes at turn 15\./
const MEDIA_RULE = /^Turns available: this run has 20 turns\. A wrap-up warning comes at turn 10 and a final one at turn 17\./

test("D1 a clone named by two stations takes the dispatching station's budgets", () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'd1', ['Brigade station: media\nScout the acme repo.'])
  const r = fire(env, { ...clone('d1'), transcript_path: tp })
  assert.equal(r.status, 0)
  assert.match(context(r.out), MEDIA_RULE)
  // The same clone with no marker still goes by the first station in name order.
  assert.match(context(fire(env, clone('d1-plain')).out), ALPHA_RULE)
})

test('D2 a marker for a station whose budgets are off keeps the agent silent', () => {
  const env = setup()
  twoStations(env, { quiet: { models: { scout: 'acme-scout-clone' }, budgets: { enabled: false } } })
  const tp = transcript(env, 'd2', ['Brigade station: quiet\nScout the acme repo.'])
  assert.deepEqual(runWith(env, { ...clone('d2'), transcript_path: tp }, 20, {}), {})
  const cookTp = transcript(env, 'd2-cook', ['Brigade station: quiet\nCook the acme item.'])
  assert.deepEqual(runWith(env, { ...cook('d2-cook'), transcript_path: cookTp }, 60, {}), {})
})

test('D2 a clone that the dispatching station does not name stays silent', () => {
  const env = setup()
  twoStations(env, { other: { budgets: { finalReserve: 2 } } })
  const tp = transcript(env, 'd2-other', ['Brigade station: other\nScout the acme repo.'])
  assert.deepEqual(runWith(env, { ...clone('d2-other'), transcript_path: tp }, 20, {}), {})
})

test('D3 the workflow layout and array content are read', () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'd3', [[{ type: 'text', text: 'Brigade station: media\nScout the acme repo.' }]], { run: 'wf_run7' })
  const r = fire(env, { ...clone('d3'), transcript_path: tp })
  assert.equal(r.status, 0)
  assert.match(context(r.out), MEDIA_RULE)
})

test("D4 no transcript gives today's rule", () => {
  const env = setup()
  twoStations(env)
  const missing = path.join(env.base, 'transcripts', 'nobody.jsonl')
  assert.match(context(fire(env, { ...clone('d4'), transcript_path: missing }).out), ALPHA_RULE)
  assert.match(context(fire(env, { ...clone('d4-none'), transcript_path: 42 }).out), ALPHA_RULE)
})

test('D4 a FIFO where the transcript should be is skipped, not read', () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'other', ['Brigade station: media'])
  const made = spawnSync('mkfifo', [path.join(env.base, 'transcripts', 'session1', 'subagents', 'agent-d4-fifo.jsonl')], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const r = fire(env, { ...clone('d4-fifo'), transcript_path: tp }, { timeout: 15000 })
  assert.equal(r.status, 0, 'the hook finished instead of hanging on the FIFO')
  assert.match(context(r.out), ALPHA_RULE)
})

test("D5 a station id the config does not list gives today's rule", () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'd5', ['Brigade station: nosuch\nScout the acme repo.'])
  assert.match(context(fire(env, { ...clone('d5'), transcript_path: tp }).out), ALPHA_RULE)
})

test('D6 a marker only in the fourth user entry is ignored', () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'd6', [
    'First message.', { assistant: 'ok' },
    'Second message.', { assistant: 'ok' },
    [{ type: 'text', text: 'Third message.' }], { assistant: 'ok' },
    'Brigade station: media',
  ])
  assert.match(context(fire(env, { ...clone('d6'), transcript_path: tp }).out), ALPHA_RULE)
})

test("D7 a plugin agent dispatched under a station takes that station's budgets", () => {
  const env = setup()
  fs.writeFileSync(path.join(env.project, 'brigade.config-media.json'), JSON.stringify({ budgets: { softFraction: 0.5 } }))
  const tp = transcript(env, 'd7', ['Brigade station: media\nCook the acme item.'])
  const r = fire(env, { ...cook('d7'), transcript_path: tp })
  assert.equal(r.status, 0)
  assert.match(context(r.out), /^Turns available: this run has 60 turns\. A wrap-up warning comes at turn 30 and a final one at turn 57\./)
  // With no marker the cook keeps the default answer's wrap-up point of 45.
  assert.match(context(fire(env, cook('d7-plain')).out), /A wrap-up warning comes at turn 45 /)
})

test('D8 the real workflow layout, with an indented prompt after a harness preamble, is read', () => {
  const env = setup()
  twoStations(env)
  const tp = transcript(env, 'd8', [
    '[Workflow harness - user request] The harness relays the user request, indented below.\n  scout the acme repo',
    '[Workflow harness - computed task] The task text below was computed at runtime by a workflow script.\n' +
      '\n' +
      '  Brigade station: media\n' +
      '  You are scouting ONE question in an automated pipeline.\n' +
      '  Write your brief to /path/to/repo/.brigade/brief.md',
  ], { run: 'wf_abc123' })
  const r = fire(env, { ...clone('d8'), transcript_path: tp })
  assert.equal(r.status, 0)
  assert.match(context(r.out), MEDIA_RULE)
})

test('doctor rejects out-of-range budgets', () => {
  const env = setup({ config: { budgets: { softFraction: 1.5, finalReserve: 0, enabled: 'yes' } } })
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-config'), 'doctor'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: env.home, BRIGADE_PROJECT_DIR: env.project },
  })
  assert.equal(r.status, 1)
  assert.match(r.stderr + r.stdout, /budgets\.softFraction/)
  assert.match(r.stderr + r.stdout, /budgets\.finalReserve/)
  assert.match(r.stderr + r.stdout, /budgets\.enabled/)
})

test('N3 no test run leaves a lock or reclaim file behind', () => {
  // Runs last, so it sees what every earlier test left in its data folder.
  const left = []
  const walk = (d) => {
    let entries
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.isDirectory()) walk(path.join(d, e.name))
      else if (/\.(lock|reclaim)$/.test(e.name)) left.push(path.join(d, e.name))
    }
  }
  for (const base of made) walk(path.join(base, 'data'))
  assert.ok(made.length > 40, 'the earlier tests made their folders')
  assert.deepEqual(left, [])
})
