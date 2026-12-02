// Tests for the champion review settings under review.compare, read through brigade-config.
//   C1  the defaults: critics null, gating false, scoreRecord null, and doctor is quiet
//   C2  a relative scoreRecord in a file resolves against that file's folder
//   C3  a relative scoreRecord from --set resolves against the repo root
//   C4  doctor --json carries the gating note and still reports ok
//   C5  only the last result line of a text score counts
// Each test builds a throwaway repo under the system temp folder and runs the real script.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

// A fresh repo folder with an empty personal home, plus whatever files the test asks for.
function fixture(t, files = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-config-compare-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.brigade'), { recursive: true })
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), text)
  }
  return dir
}

function run(dir, ...args) {
  const env = { ...process.env, BRIGADE_STATION: '', BRIGADE_PROJECT_DIR: dir, BRIGADE_HOME: path.join(dir, 'home') }
  delete env.CLAUDE_PROJECT_DIR
  delete env.CODEX_PROJECT_DIR
  return spawnSync(CONFIG, args, { encoding: 'utf8', env })
}

const local = (compare) => ({ '.brigade/config.local.json': JSON.stringify({ review: { compare } }) })
const compareNotes = (dir, ...args) => {
  const result = run(dir, 'doctor', '--json', ...args)
  const out = JSON.parse(result.stdout)
  return { status: result.status, ok: out.ok, notes: out.notes.filter((n) => n.startsWith('review.compare')) }
}

test('C1: the defaults leave gating off and doctor quiet', (t) => {
  const dir = fixture(t)
  const result = run(dir, 'get', 'review.compare', '--json')
  assert.equal(result.status, 0, result.stderr)
  const got = JSON.parse(result.stdout)
  assert.deepEqual(got.value, { critics: null, gating: false, scoreRecord: null })
  assert.equal(got.from, 'defaults')
  assert.deepEqual(compareNotes(dir).notes, [])
})

test('C2: a relative scoreRecord in a file resolves against that file', (t) => {
  const dir = fixture(t, local({ gating: true, scoreRecord: 'scores/judge.json' }))
  const result = run(dir, 'get', 'review.compare.scoreRecord')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), path.join(dir, '.brigade', 'scores', 'judge.json'))
})

test('C3: a relative scoreRecord from --set resolves against the repo root', (t) => {
  const dir = fixture(t, { 'judge.txt': 'result: PASS\n' })
  const { status, ok, notes } = compareNotes(dir, '--set', 'review.compare.gating=true', '--set', 'review.compare.scoreRecord=judge.txt')
  assert.equal(status, 0)
  assert.equal(ok, true)
  assert.deepEqual(notes, [])
})

test('C4: doctor --json carries the gating note and stays ok', (t) => {
  const dir = fixture(t, local({ gating: true }))
  const { status, ok, notes } = compareNotes(dir)
  assert.equal(status, 0)
  assert.equal(ok, true)
  assert.equal(notes.length, 1)
  assert.match(notes[0], /scoreRecord is not set/)
  assert.match(notes[0], /brigade-judge-score/)
})

test('C5: only the last result line of a text score counts', (t) => {
  const dir = fixture(t, {
    ...local({ gating: true, scoreRecord: 'score.txt' }),
    '.brigade/score.txt': 'result: PASS\ncases: 3\nresult: FAIL\n',
  })
  assert.match(compareNotes(dir).notes.join('\n'), /does not hold a passing brigade-judge-score output/)
  fs.writeFileSync(path.join(dir, '.brigade', 'score.txt'), 'cases: 3\r\nresult: PASS\r\n')
  assert.deepEqual(compareNotes(dir).notes, [])
  fs.writeFileSync(path.join(dir, '.brigade', 'score.txt'), '{ "result": "FAIL" }\n')
  assert.match(compareNotes(dir).notes.join('\n'), /does not hold a passing/)
})
