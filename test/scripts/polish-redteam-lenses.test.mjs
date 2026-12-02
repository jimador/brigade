// brigade-pr redteam puts the active station's review lenses into the red-team brief, so a
// station dish is hunted through its own lenses without the planner adding them by hand. The
// code station's brief, and the brief with no station at all, stay byte for byte what they were:
// fixtures/redteam-brief-code.md is that brief as written before station lenses existed, with the
// timestamp and the head sha swapped for placeholders.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const PR = path.join(ROOT, 'scripts', 'brigade-pr')
const GOLDEN = path.join(HERE, 'fixtures', 'redteam-brief-code.md')

// A repo with one commit on main and a feature branch one commit ahead, a fake home, and a PATH
// with a stub `claude` so the red team has a tool to plan around. `files` are config files
// written at the repo root.
function fixture(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-redteam-lenses-'))
  const g = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=alex', '-c', 'user.email=alex@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { stdio: 'pipe' }).toString()
  g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'README.md'), 'acme\n')
  g('add', 'README.md')
  g('commit', '-q', '-m', 'base')
  g('switch', '-q', '-c', 'feat/widgets')
  fs.writeFileSync(path.join(dir, 'widget.js'), 'export const widget = 1\n')
  g('add', 'widget.js')
  g('commit', '-q', '-m', 'widgets')
  fs.mkdirSync(path.join(dir, 'home'))
  fs.mkdirSync(path.join(dir, '.brigade'))
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(data))
  const bin = path.join(dir, 'stub-bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const PATH = [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter)
  return { dir, head: g('rev-parse', 'HEAD').trim(), PATH }
}

// Runs redteam with a brief and returns the JSON plan and the brief with the timestamp and the
// head sha replaced, so two runs can be compared byte for byte.
function redteam({ dir, head, PATH }, extraEnv = {}) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir, BRIGADE_HOME: path.join(dir, 'home'), PATH }
  for (const name of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT',
    'BRIGADE_USER_DISK_BUDGET_GB', 'BRIGADE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[name]
  const briefFile = path.join(dir, 'brief.md')
  fs.rmSync(briefFile, { force: true })
  const r = spawnSync(process.execPath, [PR, 'redteam', '--brief', briefFile, '--json'], { cwd: dir, encoding: 'utf8', env: { ...env, ...extraEnv } })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const text = fs.readFileSync(briefFile, 'utf8').replace(/^created: .*$/m, 'created: <created>').split(head).join('<head>')
  return { plan: JSON.parse(r.stdout), text }
}

const DEMO_LENSES = [
  { id: 'demo-reach', title: 'Reach', lens: 'A cue that asks a controller for a channel it does not have.' },
  { id: 'scope', title: 'Show scope', lens: 'Changes to a show the ticket never named.' },
]

test('with no station, or the code station, the brief is byte for byte what it was', () => {
  const golden = fs.readFileSync(GOLDEN, 'utf8')
  assert.equal(redteam(fixture()).text, golden)
  assert.equal(redteam(fixture(), { BRIGADE_STATION: 'code' }).text, golden)
  assert.equal(redteam(fixture({ 'brigade.config.json': { station: 'code' } })).text, golden)
})

test('the active station adds its review lenses to the brief and the plan', () => {
  const fx = fixture({ 'brigade.config-demo.json': { review: { lenses: DEMO_LENSES } } })
  const { plan, text } = redteam(fx, { BRIGADE_STATION: 'demo' })
  assert.deepEqual(plan.lenses, ['correctness', 'failure', 'security', 'concurrency', 'compatibility', 'tests', 'scope', 'demo-reach'])
  assert.match(text, /^lenses: \[correctness, failure, security, concurrency, compatibility, tests, scope, demo-reach\]$/m)
  assert.match(text, /^- Reach\. A cue that asks a controller for a channel it does not have\.$/m)
  // A station lens with a red-team lens's id takes that lens's place in the list.
  assert.match(text, /^- Show scope\. Changes to a show the ticket never named\.\n- Reach\. /m)
  assert.doesNotMatch(text, /^- Scope\. /m)
})

test('a station named in the repo config is read the same way as BRIGADE_STATION', () => {
  const fx = fixture({ 'brigade.config.json': { station: 'demo' }, 'brigade.config-demo.json': { review: { lenses: DEMO_LENSES } } })
  assert.ok(redteam(fx).plan.lenses.includes('demo-reach'))
})
