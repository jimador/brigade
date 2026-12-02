// Tests for brigade-event, the planner's helper that writes dish and phase changes to a dish's
// events.jsonl in the same format execute uses for item changes. One test per guarantee:
//   1  emit writes a v 1 line with the folder name as dish, seq 1 and role planner
//   2  seq stays monotonic across a resume and across a mix with execute's own appends, and a
//      trailing partial line is skipped when finding the last seq
//   3  a { file } sink from a personal config gets the identical line
//   4  a { command } sink gets the line on stdin, with its arguments passed literally (no shell)
//   5  a failing command sink is one warning, exit 0, and the local line is still written
//   6  a command sink from the team file is refused and never runs
//   7  an unknown event is a usage error (exit 2)
//   8  last on a missing file prints 0
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'brigade-event')
const NOW = '2026-01-01T00:00:00Z'

// A fresh HOME and a fresh git repo, so no real config can leak into a test.
function sandbox() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'learning-events-')))
  const home = path.join(dir, 'home')
  const repo = path.join(dir, 'repo')
  fs.mkdirSync(path.join(home, '.brigade'), { recursive: true })
  fs.mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  const env = { ...process.env, HOME: home, BRIGADE_PROJECT_DIR: repo, CLAUDE_PROJECT_DIR: repo, BRIGADE_EVENT_NOW: NOW }
  for (const key of Object.keys(env)) {
    if (key.startsWith('BRIGADE_') && !['BRIGADE_PROJECT_DIR', 'BRIGADE_EVENT_NOW'].includes(key)) delete env[key]
  }
  delete env.CODEX_PROJECT_DIR
  const dish = path.join(repo, '.brigade', 'dishes', 'sample-dish')
  return { dir, home, repo, env, dish }
}

const run = (box, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: box.dir, env: box.env, encoding: 'utf8' })
const readLines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const warnings = (stderr) => stderr.split('\n').filter((l) => l.startsWith('brigade-event: warning: events.sink'))
const globalConfig = (box, config) => fs.writeFileSync(path.join(box.home, '.brigade', 'config.json'), JSON.stringify(config))

// The append command execute's steward runs, taken from the generated workflow.
const WORKFLOW = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
const EVENTS_SCRIPT = WORKFLOW.match(/const EVENTS_SCRIPT = String\.raw`([^`]*)`/)[1]
function executeAppends(file, events) {
  const input = events.map((event) => JSON.stringify({ v: 1, dish: 'sample-dish', seq: 0, event, role: 'steward', item: 'a', ts: NOW })).join('\n') + '\n'
  return execFileSync(process.execPath, ['-e', EVENTS_SCRIPT, file, ''], { input, encoding: 'utf8' })
}

test('1: emit writes a v 1 line named after the dish folder, seq 1, role planner', () => {
  const box = sandbox()
  const r = run(box, 'emit', box.dish, 'intake')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'appended intake seq 1\n')
  const text = fs.readFileSync(path.join(box.dish, 'events.jsonl'), 'utf8')
  assert.equal(text, JSON.stringify({ v: 1, dish: 'sample-dish', seq: 1, event: 'intake', role: 'planner', ts: NOW }) + '\n')
  const full = run(box, 'emit', box.dish, 'plan-approved', '--station', 'code', '--status', 'ok', '--detail', 'three items', '--json')
  assert.equal(full.status, 0, full.stderr)
  const line = JSON.parse(full.stdout)
  assert.deepEqual(Object.keys(line), ['v', 'dish', 'seq', 'event', 'role', 'station', 'status', 'detail', 'ts'])
  assert.deepEqual(line, { v: 1, dish: 'sample-dish', seq: 2, event: 'plan-approved', role: 'planner', station: 'code', status: 'ok', detail: 'three items', ts: NOW })
  assert.equal(r.stderr + full.stderr, '')
})

test('2: seq stays monotonic across a resume and a mix with execute, skipping a partial last line', () => {
  const box = sandbox()
  const file = path.join(box.dish, 'events.jsonl')
  fs.mkdirSync(box.dish, { recursive: true })
  const kinds = ['dispatched', 'verdict', 'landed']
  const seeded = Array.from({ length: 12 }, (_, i) => JSON.stringify({ v: 1, dish: 'sample-dish', seq: i + 1, event: kinds[i % 3], role: 'steward', item: 'a', attempt: 1, ts: NOW }))
  // A crash mid-write left half a line with no newline at the end.
  fs.writeFileSync(file, seeded.join('\n') + '\n{"v":1,"dish":"sample-dish","seq":99,"ev')
  assert.equal(run(box, 'last', box.dish).stdout, '12\n')
  assert.equal(run(box, 'emit', box.dish, 'resumed').stdout, 'appended resumed seq 13\n')
  assert.equal(run(box, 'emit', box.dish, 'execute').stdout, 'appended execute seq 14\n')
  // execute's own append carries on after the planner's lines...
  assert.match(executeAppends(file, ['dispatched', 'verdict', 'landed']), /through seq 17/)
  // ...and the planner carries on after execute's.
  assert.equal(run(box, 'emit', box.dish, 'handoff').stdout, 'appended handoff seq 18\n')
  assert.equal(run(box, 'last', box.dish).stdout, '18\n')
  const seqs = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .flatMap((l) => { try { return [JSON.parse(l).seq] } catch { return [] } })
  assert.deepEqual(seqs, Array.from({ length: 18 }, (_, i) => i + 1))
  // The partial line is left alone as a line of its own; every other line still parses.
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 19)
})

test('3: a file sink from a personal config gets the identical line', () => {
  const box = sandbox()
  globalConfig(box, { events: { sink: { file: '~/sink.jsonl' } } })
  const r = run(box, 'emit', box.dish, 'handoff', '--status', 'done')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  const local = fs.readFileSync(path.join(box.dish, 'events.jsonl'), 'utf8')
  assert.equal(fs.readFileSync(path.join(box.home, 'sink.jsonl'), 'utf8'), local)
})

test('4: a command sink gets the line on stdin and its arguments literally, with no shell', () => {
  const box = sandbox()
  const out = path.join(box.dir, 'command-sink.json')
  const program = 'const fs=require("fs");fs.writeFileSync(process.argv[1],JSON.stringify({stdin:fs.readFileSync(0,"utf8"),argv:process.argv.slice(2)}))'
  const tricky = ['$(touch pwned)', '; touch pwned', '`touch pwned`', '| touch pwned']
  globalConfig(box, { events: { sink: { command: [process.execPath, '-e', program, out, ...tricky] } } })
  const r = run(box, 'emit', box.dish, 'retro')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  const got = JSON.parse(fs.readFileSync(out, 'utf8'))
  assert.equal(got.stdin, fs.readFileSync(path.join(box.dish, 'events.jsonl'), 'utf8'))
  assert.deepEqual(got.argv, tricky)
  for (const where of [box.dir, box.repo, box.home, process.cwd()]) assert.ok(!fs.existsSync(path.join(where, 'pwned')), 'a shell ran in ' + where)
})

test('5: a failing command sink is one warning, exit 0, and the local line is written', () => {
  const box = sandbox()
  globalConfig(box, { events: { sink: { command: [process.execPath, '-e', 'console.error("boom\\nsecond line");process.exit(3)'] } } })
  const r = run(box, 'emit', box.dish, 'execute')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, 'appended execute seq 1\n')
  assert.equal(warnings(r.stderr).length, 1)
  assert.equal(r.stderr.trim().split('\n').length, 1)
  assert.equal(readLines(path.join(box.dish, 'events.jsonl')).length, 1)
})

test('6: a command sink in the team file is refused and never runs', () => {
  const box = sandbox()
  const marker = path.join(box.dir, 'team-ran')
  fs.writeFileSync(path.join(box.repo, 'brigade.config.json'), JSON.stringify({
    events: { sink: { command: [process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1],"x")', marker] } },
  }))
  const r = run(box, 'emit', box.dish, 'intake')
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!fs.existsSync(marker), 'the team command ran')
  assert.equal(warnings(r.stderr).length, 1)
  assert.match(r.stderr, /refused/)
  assert.equal(readLines(path.join(box.dish, 'events.jsonl')).length, 1)
})

test('7: an unknown event is a usage error naming the allowed ones', () => {
  const box = sandbox()
  const r = run(box, 'emit', box.dish, 'landed')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /intake, plan-approved, execute, handoff, retro, resumed/)
  assert.ok(!fs.existsSync(path.join(box.dish, 'events.jsonl')))
  assert.equal(run(box, 'emit', box.dish).status, 2)
  assert.equal(run(box, 'emit', box.dish, 'intake', '--bogus').status, 2)
})

test('8: last on a missing file prints 0', () => {
  const box = sandbox()
  const r = run(box, 'last', path.join(box.dir, 'no-such-dish'))
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '0\n')
})
