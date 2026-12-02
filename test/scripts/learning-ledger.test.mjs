// Tests for brigade-ledger, the append-only recipe ledger. One test per guarantee:
//   the recipe hash ignores key order, the delta has one sorted entry per changed top-level key,
//   lint --json has a stable shape, ids number themselves, and a duplicate id or an unknown parent
//   is refused. The note command gets a check for a record that carries supersedes and for the
//   code station, which has no station tag.
// Run with `node --test test/scripts/learning-ledger.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const LEDGER = path.join(ROOT, 'scripts', 'brigade-ledger')
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'learning-ledger-')))

// Runs the script with config isolated to a temp HOME and an empty temp repo.
function run(args, { cwd, home } = {}) {
  const env = { ...process.env }
  for (const key of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_HOME', 'CODEX_PROJECT_DIR']) delete env[key]
  if (home) Object.assign(env, home)
  const r = spawnSync(process.execPath, [LEDGER, ...args], { cwd, env, encoding: 'utf8' })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

function recipe(dir, name, value) {
  const file = path.join(dir, name + '.json')
  fs.writeFileSync(file, JSON.stringify(value))
  return file
}

const rows = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))

test('the hash ignores key order, at every depth', () => {
  const dir = temp()
  const ledger = path.join(dir, 'ledger.jsonl')
  const a = recipe(dir, 'a', { w: 512, h: 512, cfg: { scale: 7, sampler: 'euler' }, steps: [1, 2] })
  const b = recipe(dir, 'b', { steps: [1, 2], cfg: { sampler: 'euler', scale: 7 }, h: 512, w: 512 })
  assert.equal(run(['append', ledger, a, '--experiment', 'e1']).code, 0)
  assert.equal(run(['append', ledger, b, '--experiment', 'e1', '--parent', 'r1']).code, 0)
  const [r1, r2] = rows(ledger)
  assert.match(r1.hash, /^sha256:[0-9a-f]{64}$/)
  assert.equal(r1.hash, r2.hash)
  assert.deepEqual(r2.delta, [])
  // Array order is part of the recipe, so it does change the hash.
  const c = recipe(dir, 'c', { w: 512, h: 512, cfg: { scale: 7, sampler: 'euler' }, steps: [2, 1] })
  assert.equal(run(['append', ledger, c, '--experiment', 'e1']).code, 0)
  assert.notEqual(rows(ledger)[2].hash, r1.hash)
})

test('the delta has one sorted entry per top-level change, with from and to as fits', () => {
  const dir = temp()
  const ledger = path.join(dir, 'ledger.jsonl')
  const a = recipe(dir, 'a', { w: 512, seed: 1, prompt: 'a red cube', cfg: { scale: 7 } })
  const b = recipe(dir, 'b', { w: 512, seed: 2, steps: 30, cfg: { scale: 7 } })
  run(['append', ledger, a, '--experiment', 'e1', '--vary', 'seed,steps,prompt'])
  const out = run(['append', ledger, b, '--experiment', 'e1', '--parent', 'r1', '--json'])
  assert.equal(out.code, 0, out.stderr)
  const row = JSON.parse(out.stdout)
  assert.deepEqual(Object.keys(row), ['id', 'hash', 'recipe', 'parent', 'delta', 'experiment'])
  assert.equal(row.parent, 'r1')
  assert.deepEqual(row.delta, [
    { key: 'prompt', change: 'removed', from: 'a red cube' },
    { key: 'seed', change: 'changed', from: 1, to: 2 },
    { key: 'steps', change: 'added', to: 30 },
  ])
  assert.deepEqual(rows(ledger)[0].vary, ['prompt', 'seed', 'steps'])
})

test('lint --json reports ok, rows, experiments and problems with line, row and key', () => {
  const dir = temp()
  const ledger = path.join(dir, 'ledger.jsonl')
  run(['append', ledger, recipe(dir, 'a', { seed: 1, cfg: 7 }), '--experiment', 'e1', '--vary', 'seed'])
  run(['append', ledger, recipe(dir, 'b', { seed: 2, cfg: 7 }), '--experiment', 'e1', '--parent', 'r1'])
  let out = run(['lint', ledger, '--json'])
  assert.equal(out.code, 0)
  assert.deepEqual(JSON.parse(out.stdout), { ok: true, rows: 2, experiments: 1, problems: [] })

  const warned = run(['append', ledger, recipe(dir, 'c', { seed: 2, cfg: 9 }), '--experiment', 'e1', '--parent', 'r2'])
  assert.equal(warned.code, 0)
  assert.match(warned.stderr, /warning: row r3 changes cfg/)
  // A tampered stored delta is caught too: lint recomputes it from the parent.
  fs.appendFileSync(ledger, '{"id":"r4","hash":"sha256:00","recipe":{"seed":3,"cfg":7},"parent":"r1","delta":[],"experiment":"e1"}\nnot json\n')
  out = run(['lint', ledger, '--json'])
  assert.equal(out.code, 1)
  const report = JSON.parse(out.stdout)
  assert.deepEqual(Object.keys(report), ['ok', 'rows', 'experiments', 'problems'])
  assert.equal(report.ok, false)
  assert.equal(report.rows, 5)
  assert.equal(report.experiments, 1)
  assert.deepEqual(report.problems[0], {
    line: 3, row: 'r3', key: 'cfg', problem: 'row r3 (experiment e1): key cfg changed but e1 declares only seed',
  })
  const r4 = report.problems.filter((p) => p.row === 'r4').map((p) => p.problem).join('\n')
  assert.match(r4, /hash does not match/)
  assert.match(r4, /stored delta does not match/)
  assert.ok(report.problems.some((p) => p.line === 5 && p.row === null))
  for (const p of report.problems) assert.equal(typeof p.problem, 'string')
})

test('ids number themselves from the row count', () => {
  const dir = temp()
  const ledger = path.join(dir, 'nested', 'ledger.jsonl')
  const a = recipe(dir, 'a', { seed: 1 })
  assert.equal(run(['append', ledger, a, '--experiment', 'e1']).stdout, 'appended r1 (0 changes)\n')
  assert.equal(run(['append', ledger, a, '--experiment', 'e1', '--parent', 'r1']).stdout, 'appended r2 (0 changes)\n')
  assert.equal(run(['append', ledger, a, '--experiment', 'e1', '--id', 'base']).code, 0)
  assert.deepEqual(rows(ledger).map((r) => r.id), ['r1', 'r2', 'base'])
  assert.equal(run(['append', ledger, a, '--experiment', 'e1']).stdout, 'appended r4 (0 changes)\n')
})

test('a duplicate id is refused', () => {
  const dir = temp()
  const ledger = path.join(dir, 'ledger.jsonl')
  const a = recipe(dir, 'a', { seed: 1 })
  run(['append', ledger, a, '--experiment', 'e1', '--id', 'base'])
  const out = run(['append', ledger, a, '--experiment', 'e1', '--id', 'base'])
  assert.equal(out.code, 1)
  assert.match(out.stderr, /row id base is already in/)
  assert.equal(rows(ledger).length, 1)
})

test('an unknown parent is refused, and so are a missing experiment and a non-object recipe', () => {
  const dir = temp()
  const ledger = path.join(dir, 'ledger.jsonl')
  const a = recipe(dir, 'a', { seed: 1 })
  const out = run(['append', ledger, a, '--experiment', 'e1', '--parent', 'r7'])
  assert.equal(out.code, 1)
  assert.match(out.stderr, /parent r7 names no row/)
  assert.equal(run(['append', ledger, a]).code, 1)
  assert.equal(run(['append', ledger, a, '--experiment', 'bad id']).code, 1)
  assert.equal(run(['append', ledger, recipe(dir, 'list', [1, 2]), '--experiment', 'e1']).code, 1)
  assert.equal(run(['append', ledger]).code, 2)
  assert.equal(run(['append', ledger, a, '--experiment', 'e1', '--bogus']).code, 2)
  assert.equal(fs.existsSync(ledger), false)
})

test('note on the code station has no station tag and keeps a supersedes the record carries', () => {
  const dir = temp()
  const home = path.join(dir, 'home')
  const repo = path.join(dir, 'repo')
  fs.mkdirSync(home)
  fs.mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  const env = { HOME: home, BRIGADE_PROJECT_DIR: repo, CLAUDE_PROJECT_DIR: repo }
  run(['append', path.join(dir, 'l.jsonl'), recipe(dir, 'a', { seed: 1 }), '--experiment', 'e1', '--vary', 'seed'])
  fs.writeFileSync(path.join(dir, 'champ.md'),
    '---\ndoc: champion\ntarget: cube\nrecipe: r1\nsupersedes: notes/patterns/old-cube.md\nscores: { quality: 0.9 }\n---\n')
  const out = run(['note', 'l.jsonl', 'r1', '--champion', 'champ.md', '--out', 'note.md'], { cwd: dir, home: env })
  assert.equal(out.code, 0, out.stderr)
  assert.equal(out.stdout, "'<kb-cli>' --kind pattern --tags recipe,champion --file note.md\n")
  const note = fs.readFileSync(path.join(dir, 'note.md'), 'utf8')
  assert.match(note, /^supersedes: notes\/patterns\/old-cube\.md$/m)
  assert.doesNotMatch(note, /^station:/m)
  assert.match(note, /^\{ quality: 0\.9 \}$/m)
  assert.match(note, /Why this recipe won: to be written by the Planner at retro\./)
  assert.match(note, /## Parent\n\nnone/)
})
