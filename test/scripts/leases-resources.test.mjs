// Tests for brigade-coord's resource leases: mutex, capacity and budget holds kept as plain
// files, the run-folder contract behind res-break --dead, and how dish release and break drop
// a dish's holds. Each test builds a throwaway project folder and points the real script at it.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const COORD = path.join(ROOT, 'scripts', 'brigade-coord')

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-coord-res-'))
  fs.mkdirSync(path.join(dir, '.brigade'))
  return dir
}

const envFor = (dir) => ({ ...process.env, BRIGADE_PROJECT_DIR: dir, CLAUDE_PROJECT_DIR: '', CODEX_PROJECT_DIR: '' })

function coord(dir, ...args) {
  const r = spawnSync(process.execPath, [COORD, ...args], { cwd: dir, encoding: 'utf8', env: envFor(dir) })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {
    json = null
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json }
}

function runDir(dir, name) {
  return path.join(dir, 'runs', name)
}

test('capacity 2 takes two holders, refuses a third, and frees its amount on release', () => {
  const dir = project()
  const take = (owner) => coord(dir, 'res-acquire', 'gpu', owner, '--kind', 'capacity', '--limit', '2', '--unit', 'slots', '--run-dir', runDir(dir, owner))
  assert.equal(take('dish-a').code, 0)
  const second = take('dish-b')
  assert.equal(second.code, 0, second.stderr)
  assert.equal(second.json.used, 2)
  assert.equal(second.json.remaining, 0)
  const third = take('dish-c')
  assert.equal(third.code, 3)
  assert.equal(third.json.acquired, false)
  assert.deepEqual(third.json.holders.map((h) => h.owner), ['dish-a', 'dish-b'])
  const released = coord(dir, 'res-release', 'gpu', 'dish-a', '--run-dir', runDir(dir, 'dish-a'))
  assert.equal(released.code, 0, released.stderr)
  assert.equal(released.json.remaining, 1)
  assert.equal(take('dish-c').code, 0)
})

test('a budget of 10 refuses a draw past 10 and stays drawn after release', () => {
  const dir = project()
  const draw = (owner, amount) => coord(dir, 'res-acquire', 'gpu-hours', owner, '--kind', 'budget', '--amount', String(amount), '--limit', '10', '--unit', 'hours', '--run-dir', runDir(dir, owner))
  assert.equal(draw('dish-a', 6).code, 0)
  assert.equal(coord(dir, 'res-release', 'gpu-hours', 'dish-a').code, 0)
  const over = draw('dish-b', 5)
  assert.equal(over.code, 3)
  assert.equal(over.json.remaining, 4)
  assert.equal(draw('dish-b', 4).code, 0)
  const status = coord(dir, 'res-status', 'gpu-hours', '--json')
  assert.equal(status.code, 0, status.stderr)
  const [budget] = status.json.resources
  assert.equal(budget.drawn, 10)
  assert.equal(budget.remaining, 0)
  const text = coord(dir, 'res-status')
  assert.match(text.stdout, /gpu-hours \(budget\): 10 of 10 hours drawn, 0 left/)
})

test('the first acquire records the limit and a different limit, kind or unit is refused', () => {
  const dir = project()
  assert.equal(coord(dir, 'res-acquire', 'disk', 'dish-a', '--kind', 'capacity', '--amount', '5', '--limit', '50', '--unit', 'GB', '--run-dir', runDir(dir, 'a')).code, 0)
  const limit = coord(dir, 'res-acquire', 'disk', 'dish-b', '--kind', 'capacity', '--amount', '5', '--limit', '80', '--run-dir', runDir(dir, 'b'))
  assert.equal(limit.code, 2)
  assert.match(limit.stderr, /limit 50, not 80/)
  const kind = coord(dir, 'res-acquire', 'disk', 'dish-b', '--kind', 'budget', '--limit', '50', '--run-dir', runDir(dir, 'b'))
  assert.equal(kind.code, 2)
  const unit = coord(dir, 'res-acquire', 'disk', 'dish-b', '--kind', 'capacity', '--limit', '50', '--unit', 'MB', '--run-dir', runDir(dir, 'b'))
  assert.equal(unit.code, 2)
  const record = JSON.parse(fs.readFileSync(path.join(dir, '.brigade', 'coordination', 'disk.res'), 'utf8'))
  assert.equal(record.limit, 50)
  assert.equal(record.holds.length, 1)
})

test('acquiring again for the same owner and run folder returns the same hold', () => {
  const dir = project()
  const take = () => coord(dir, 'res-acquire', 'tokens', 'dish-a', '--kind', 'budget', '--amount', '3', '--limit', '10', '--run-dir', runDir(dir, 'a'))
  assert.equal(take().code, 0)
  const again = take()
  assert.equal(again.code, 0)
  assert.equal(again.json.already_held, true)
  assert.equal(again.json.drawn, 3)
})

test('bad arguments are refused before anything is written', () => {
  const dir = project()
  const cases = [
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--run-dir', 'r'],
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'lock', '--limit', '1', '--run-dir', 'r'],
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--limit', '1'],
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--limit', '-1', '--run-dir', 'r'],
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'mutex', '--amount', '2', '--run-dir', 'r'],
    ['res-acquire', '../gpu', 'dish-a', '--kind', 'mutex', '--run-dir', 'r'],
    ['res-acquire', 'gpu', 'Dish A', '--kind', 'mutex', '--run-dir', 'r'],
    ['res-acquire', 'gpu', 'dish-a', '--kind', 'mutex', '--run-dir', 'r', '--colour', 'red'],
  ]
  for (const args of cases) {
    const r = coord(dir, ...args)
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.stderr}`)
  }
  assert.equal(fs.existsSync(path.join(dir, '.brigade', 'coordination', 'gpu.res')), false)
})

test('two concurrent acquires on a mutex produce exactly one winner', async () => {
  const dir = project()
  const racers = Array.from({ length: 6 }, (_, n) => new Promise((resolve) => {
    const child = spawn(process.execPath, [COORD, 'res-acquire', 'render-farm', `dish-${n}`, '--kind', 'mutex', '--run-dir', runDir(dir, `r${n}`)], { cwd: dir, env: envFor(dir) })
    child.on('close', (code) => resolve(code))
  }))
  const codes = await Promise.all(racers)
  assert.equal(codes.filter((c) => c === 0).length, 1, `exit codes: ${codes}`)
  assert.equal(codes.filter((c) => c === 3).length, codes.length - 1, `exit codes: ${codes}`)
  const record = JSON.parse(fs.readFileSync(path.join(dir, '.brigade', 'coordination', 'render-farm.res'), 'utf8'))
  assert.equal(record.holds.length, 1)
})

test('releasing or breaking a dish lease frees its resource holds, and status is unchanged', () => {
  const dir = project()
  const owner = coord(dir, 'acquire', 'dish-a', 'claude').json.owner
  coord(dir, 'acquire', 'dish-b', 'claude')
  assert.equal(coord(dir, 'res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--limit', '2', '--run-dir', runDir(dir, 'a')).code, 0)
  assert.equal(coord(dir, 'res-acquire', 'gpu', 'dish-b', '--kind', 'capacity', '--limit', '2', '--run-dir', runDir(dir, 'b')).code, 0)
  assert.equal(coord(dir, 'res-acquire', 'budget', 'dish-a', '--kind', 'budget', '--amount', '4', '--limit', '10', '--run-dir', runDir(dir, 'a')).code, 0)

  const status = coord(dir, 'status', 'dish-a')
  assert.deepEqual(Object.keys(status.json), ['held', 'schema', 'dish', 'runtime', 'owner', 'acquired_at', 'heartbeat_at', 'operation_busy'])

  const released = coord(dir, 'release', 'dish-a', owner)
  assert.equal(released.code, 0, released.stderr)
  assert.deepEqual(released.json.resources_released.map((r) => r.name).sort(), ['budget', 'gpu'])
  const after = coord(dir, 'res-status', '--json').json.resources
  const gpu = after.find((r) => r.name === 'gpu')
  const budget = after.find((r) => r.name === 'budget')
  assert.deepEqual(gpu.holds.map((h) => h.owner), ['dish-b'])
  assert.equal(budget.holds.length, 0)
  assert.equal(budget.drawn, 4)

  const broken = coord(dir, 'break', 'dish-b', '--force')
  assert.equal(broken.code, 0, broken.stderr)
  assert.deepEqual(broken.json.resources_released.map((r) => r.name), ['gpu'])
  assert.equal(coord(dir, 'res-status', 'gpu', '--json').json.resources[0].used, 0)
})

test('a dish release with no resource holds prints what it always printed', () => {
  const dir = project()
  const owner = coord(dir, 'acquire', 'plain', 'claude').json.owner
  const released = coord(dir, 'release', 'plain', owner)
  assert.deepEqual(Object.keys(released.json), ['released', 'dish', 'runtime', 'owner', 'paths_released'])
})

test('list shows resource holds in their own section and watch reports them', () => {
  const dir = project()
  const state = path.join(dir, 'watch-state.json')
  assert.deepEqual(coord(dir, 'list').json, { leases: [], resources: [] })
  assert.equal(coord(dir, 'watch', '--once', '--state', state).code, 0)
  coord(dir, 'res-acquire', 'gpu', 'dish-x', '--kind', 'mutex', '--run-dir', runDir(dir, 'x'))
  const list = coord(dir, 'list').json
  assert.deepEqual(list.leases, [])
  assert.equal(list.resources[0].name, 'gpu')
  assert.equal(list.resources[0].holds[0].owner, 'dish-x')
  const held = coord(dir, 'watch', '--once', '--state', state)
  assert.match(held.stdout, /brigade-coord: resource held: gpu by dish-x \(1\)/)
  coord(dir, 'res-release', 'gpu', 'dish-x')
  const gone = coord(dir, 'watch', '--once', '--state', state)
  assert.match(gone.stdout, /brigade-coord: resource released: gpu by dish-x/)
})

test('watch stays quiet about holds of a dish its own runtime holds', () => {
  const dir = project()
  const state = path.join(dir, 'watch-state.json')
  coord(dir, 'acquire', 'mine', 'claude')
  coord(dir, 'watch', '--once', '--state', state, '--runtime', 'claude')
  coord(dir, 'res-acquire', 'gpu', 'mine', '--kind', 'mutex', '--run-dir', runDir(dir, 'm'))
  const out = coord(dir, 'watch', '--once', '--state', state, '--runtime', 'claude')
  assert.doesNotMatch(out.stdout, /resource held/)
})

test('res-status prints each hold\'s heartbeat age from the run folder', () => {
  const dir = project()
  const run = runDir(dir, 'job')
  coord(dir, 'res-acquire', 'gpu', 'dish-a', '--kind', 'mutex', '--run-dir', run)
  const old = new Date(Date.now() - 120000)
  fs.utimesSync(path.join(run, 'heartbeat'), old, old)
  const [gpu] = coord(dir, 'res-status', '--json').json.resources
  assert.ok(Math.abs(gpu.holds[0].heartbeat_age_seconds - 120) <= 5, String(gpu.holds[0].heartbeat_age_seconds))
  assert.equal(gpu.holds[0].run, 'unknown')
  assert.match(coord(dir, 'res-status').stdout, /dish-a holds 1: heartbeat 1[12]\ds ago, run unknown/)
  fs.rmSync(path.join(run, 'heartbeat'))
  assert.equal(coord(dir, 'res-status', '--json').json.resources[0].holds[0].heartbeat_age_seconds, null)
})

test('res-break --dead releases only a run proven over by its exit or pid file', () => {
  const dir = project()
  const take = (run) => coord(dir, 'res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--limit', '4', '--run-dir', run)
  const quiet = runDir(dir, 'quiet')
  const alive = runDir(dir, 'alive')
  const exited = runDir(dir, 'exited')
  const dead = runDir(dir, 'dead')
  for (const run of [quiet, alive, exited, dead]) assert.equal(take(run).code, 0)
  fs.writeFileSync(path.join(alive, 'pid'), `${process.pid}\n`)
  fs.writeFileSync(path.join(exited, 'exit'), '0\n')
  fs.writeFileSync(path.join(dead, 'pid'), '999999\n')

  assert.equal(coord(dir, 'res-break', '--dead', 'gpu', quiet).code, 3)
  assert.equal(coord(dir, 'res-break', '--dead', 'gpu', alive).code, 3)
  const a = coord(dir, 'res-break', '--dead', 'gpu', exited)
  assert.equal(a.code, 0, a.stderr)
  assert.equal(a.json.run, 'exited')
  const b = coord(dir, 'res-break', '--dead', 'gpu', dead)
  assert.equal(b.code, 0, b.stderr)
  assert.equal(b.json.run, 'dead')
  const left = coord(dir, 'res-status', 'gpu', '--json').json.resources[0]
  assert.deepEqual(left.holds.map((h) => path.basename(h.run_dir)).sort(), ['alive', 'quiet'])
  assert.equal(coord(dir, 'res-break', 'gpu', exited).code, 1)
})

test('recover-lock clears a resource mutex a crashed helper left behind', () => {
  const dir = project()
  coord(dir, 'res-acquire', 'gpu', 'dish-a', '--kind', 'mutex', '--run-dir', runDir(dir, 'a'))
  fs.mkdirSync(path.join(dir, '.brigade', 'coordination', '.res-gpu.mutex'))
  const stuck = coord(dir, 'res-release', 'gpu', 'dish-a')
  assert.equal(stuck.code, 5)
  assert.equal(coord(dir, 'recover-lock', '.res-gpu', '--force').code, 0)
  assert.equal(coord(dir, 'res-release', 'gpu', 'dish-a').code, 0)
})
