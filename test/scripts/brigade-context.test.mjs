// Tests for the planner context budget: brigade-context reading a fixture transcript, brigade-status
// passing its lines through, and brigade-config doctor checking policy.plannerContextBudget.
// Run with `node --test test/scripts/*.test.mjs`.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const temps = []
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }) })

function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-ctx-')))
  temps.push(dir)
  return dir
}

const turn = (usage, extra = {}) => JSON.stringify({ type: 'assistant', message: { usage }, ...extra })

function transcript(dir, rows) {
  const file = path.join(dir, 'session.jsonl')
  fs.writeFileSync(file, rows.join('\n') + '\n')
  return file
}

function run(cmd, args, env, cwd) {
  return spawnSync(cmd, args, { encoding: 'utf8', cwd, env: { ...process.env, ...env } })
}

test('prints the size and no nudge while under budget', () => {
  const file = transcript(tempDir(), [turn({ input_tokens: 10, cache_read_input_tokens: 40000, cache_creation_input_tokens: 5000 })])
  const r = run(path.join(ROOT, 'scripts/brigade-context'), ['--transcript', file, '--budget', '120000'], {})
  assert.equal(r.status, 0)
  assert.match(r.stdout, /context: ~45k tokens \(planner budget 120k\)/)
  assert.doesNotMatch(r.stdout, /over budget/)
})

test('uses the last main-session turn and recommends a fresh session when over budget', () => {
  const file = transcript(tempDir(), [
    turn({ input_tokens: 1, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 }),
    turn({ input_tokens: 5, cache_read_input_tokens: 150000, cache_creation_input_tokens: 2000 }),
    turn({ input_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 }, { isSidechain: true }),
  ])
  const r = run(path.join(ROOT, 'scripts/brigade-context'), ['--transcript', file, '--budget', '120000'], {})
  assert.match(r.stdout, /~152k tokens/)
  assert.match(r.stdout, /over budget: .*state\/planner\.md.*fresh session/)
})

test('prints nothing and exits 0 when no transcript can be found', () => {
  const dir = tempDir()
  const r = run(path.join(ROOT, 'scripts/brigade-context'), [], { CLAUDE_CONFIG_DIR: dir, BRIGADE_TRANSCRIPT_PATH: '' }, dir)
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})

test('brigade-status shows the context section, nudge included', () => {
  const dir = tempDir()
  fs.mkdirSync(path.join(dir, '.brigade'))
  const file = transcript(dir, [turn({ input_tokens: 1, cache_read_input_tokens: 130000, cache_creation_input_tokens: 0 })])
  const r = run(path.join(ROOT, 'scripts/brigade-status'), [], { BRIGADE_PROJECT_DIR: dir, BRIGADE_TRANSCRIPT_PATH: file }, dir)
  assert.match(r.stdout, /## context\n  context: ~130k tokens/)
  assert.match(r.stdout, /over budget/)
})

function doctor(budget) {
  const dir = tempDir()
  fs.mkdirSync(path.join(dir, '.brigade'))
  fs.writeFileSync(path.join(dir, '.brigade', 'config.local.json'), JSON.stringify({ policy: { plannerContextBudget: budget } }))
  return run(path.join(ROOT, 'scripts/brigade-config'), ['doctor'], { BRIGADE_PROJECT_DIR: dir, HOME: dir }, dir)
}

test('doctor accepts a sensible plannerContextBudget', () => {
  const r = doctor(150000)
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

for (const bad of [0, 100, 250000, 120000.5, -5]) {
  test(`doctor rejects plannerContextBudget ${bad}`, () => {
    const r = doctor(bad)
    assert.notEqual(r.status, 0)
    assert.match(r.stdout + r.stderr, /plannerContextBudget/)
  })
}

test('finds the project folder when the path has characters other than slash and dot', () => {
  const cfg = tempDir()
  const proj = path.join(tempDir(), 'my_repo+x')
  fs.mkdirSync(proj)
  const folder = path.join(cfg, 'projects', proj.replace(/[^A-Za-z0-9]/g, '-'))
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'a.jsonl'), turn({ input_tokens: 5, cache_read_input_tokens: 20000 }) + '\n')
  const other = tempDir()
  const viaEnv = run(path.join(ROOT, 'scripts/brigade-context'), [], { CLAUDE_CONFIG_DIR: cfg, BRIGADE_TRANSCRIPT_PATH: '', BRIGADE_PROJECT_DIR: proj }, other)
  assert.match(viaEnv.stdout, /~20k tokens/)
  const viaFlag = run(path.join(ROOT, 'scripts/brigade-context'), ['--project', proj], { CLAUDE_CONFIG_DIR: cfg, BRIGADE_TRANSCRIPT_PATH: '', BRIGADE_PROJECT_DIR: '' }, other)
  assert.match(viaFlag.stdout, /~20k tokens/)
})

test('brigade-status skips the context line when BRIGADE_SKIP_CONTEXT is set', () => {
  const dir = tempDir()
  fs.mkdirSync(path.join(dir, '.brigade'))
  const file = transcript(dir, [turn({ input_tokens: 1, cache_read_input_tokens: 130000 })])
  const r = run(path.join(ROOT, 'scripts/brigade-status'), [], { BRIGADE_PROJECT_DIR: dir, BRIGADE_TRANSCRIPT_PATH: file, BRIGADE_SKIP_CONTEXT: '1' }, dir)
  assert.doesNotMatch(r.stdout, /## context/)
})
