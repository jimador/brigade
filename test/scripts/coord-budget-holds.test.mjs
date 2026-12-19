// Tests for provisional budget holds in brigade-coord: res-reserve keeps part of a budget aside
// without drawing it, res-finalize draws it when a worker admits the job, and releasing it
// instead gives the amount back. Each test builds a throwaway project folder and points the real
// script at it. Set BRIGADE_SKIP_SLOW=1 to skip the 50-process race.
// Run with `node --test test/scripts/coord-budget-holds.test.mjs`.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-coord-hold-'))
  fs.mkdirSync(path.join(dir, '.brigade'))
  return dir
}

const envFor = (dir) => ({ ...process.env, BRIGADE_PROJECT_DIR: dir, CLAUDE_PROJECT_DIR: '', CODEX_PROJECT_DIR: '' })

function parse(stdout) {
  try {
    return JSON.parse(stdout)
  } catch {
    return null
  }
}

function coord(dir, ...args) {
  const r = spawnSync(process.execPath, [COORD, ...args], { cwd: dir, encoding: 'utf8', env: envFor(dir) })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json: parse(r.stdout) }
}

const runDir = (dir, name) => path.join(dir, 'runs', name)
const recordFile = (dir, name) => path.join(dir, '.brigade', 'coordination', `${name}.res`)

const reserve = (dir, owner, amount, run = owner) => coord(dir, 'res-reserve', 'credits', owner, '--kind', 'budget',
  '--amount', String(amount), '--limit', '10', '--unit', 'usd', '--run-dir', runDir(dir, run))
const draw = (dir, owner, amount, run = owner) => coord(dir, 'res-acquire', 'credits', owner, '--kind', 'budget',
  '--amount', String(amount), '--limit', '10', '--unit', 'usd', '--run-dir', runDir(dir, run))
const finalize = (dir, owner, run = owner) => coord(dir, 'res-finalize', 'credits', owner, '--run-dir', runDir(dir, run))
const status = (dir) => coord(dir, 'res-status', 'credits', '--json').json.resources[0]

test('E5 (OR9): reserving 4 of 10 holds it without drawing it', () => {
  const dir = project()
  const held = reserve(dir, 'dish-a', 4)
  assert.equal(held.code, 0, held.stderr)
  assert.equal(held.json.acquired, true)
  assert.equal(held.json.hold.state, 'reserved')
  const budget = status(dir)
  assert.equal(budget.drawn, 0)
  assert.equal(budget.reserved, 4)
  assert.equal(budget.used, 4)
  assert.equal(budget.remaining, 6)
  assert.deepEqual(budget.holds.map((h) => h.state), ['reserved'])
  const text = coord(dir, 'res-status', 'credits')
  assert.match(text.stdout, /credits \(budget\): 4 of 10 usd used \(0 drawn, 4 reserved\), 6 left/)
  assert.match(text.stdout, /dish-a reserves 4:/)
})

test('E1: a reserve past the limit is refused with the res-acquire body and changes nothing', () => {
  const dir = project()
  assert.equal(reserve(dir, 'dish-a', 6).code, 0)
  const before = fs.readFileSync(recordFile(dir, 'credits'), 'utf8')
  const over = reserve(dir, 'dish-b', 5)
  assert.equal(over.code, 3)
  assert.equal(fs.readFileSync(recordFile(dir, 'credits'), 'utf8'), before)
  const acquireOver = draw(dir, 'dish-b', 5)
  assert.equal(acquireOver.code, 3)
  assert.deepEqual(over.json, acquireOver.json)
  assert.equal(over.json.acquired, false)
  assert.equal(over.json.used, 6)
  assert.equal(over.json.remaining, 4)
  assert.equal(over.json.requested, 5)
  assert.equal(fs.readFileSync(recordFile(dir, 'credits'), 'utf8'), before)
})

test('reserving again for the same owner and run folder reserves nothing more', () => {
  const dir = project()
  assert.equal(reserve(dir, 'dish-a', 4).code, 0)
  const again = reserve(dir, 'dish-a', 4)
  assert.equal(again.code, 0, again.stderr)
  assert.equal(again.json.already_held, true)
  assert.equal(status(dir).reserved, 4)
  assert.equal(status(dir).holds.length, 1)
})

test('E2 (OR14): finalizing on admission draws the hold once, however often it is called', () => {
  const dir = project()
  assert.equal(reserve(dir, 'dish-a', 4).code, 0)
  const first = finalize(dir, 'dish-a')
  assert.equal(first.code, 0, first.stderr)
  assert.deepEqual(first.json, { finalized: true, name: 'credits', amount: 4, drawn: 4 })
  const second = finalize(dir, 'dish-a')
  assert.equal(second.code, 0, second.stderr)
  assert.equal(second.json.already_final, true)
  assert.equal(second.json.drawn, 4)
  const budget = status(dir)
  assert.equal(budget.drawn, 4)
  assert.equal(budget.reserved, 0)
  assert.equal(budget.used, 4)
  assert.deepEqual(budget.holds.map((h) => h.state), ['drawn'])
  const record = JSON.parse(fs.readFileSync(recordFile(dir, 'credits'), 'utf8'))
  assert.equal(record.holds[0].state, undefined)
})

test('finalize with no hold or no resource exits 4', () => {
  const dir = project()
  assert.equal(finalize(dir, 'dish-a').code, 4)
  assert.equal(reserve(dir, 'dish-a', 2).code, 0)
  assert.equal(finalize(dir, 'dish-b').code, 4)
  assert.equal(finalize(dir, 'dish-a', 'elsewhere').code, 4)
  assert.equal(status(dir).drawn, 0)
})

test('E3 (OR14): releasing a reserved hold on refusal gives the amount back', () => {
  const dir = project()
  assert.equal(reserve(dir, 'dish-a', 10).code, 0)
  assert.equal(reserve(dir, 'dish-b', 1).code, 3)
  const released = coord(dir, 'res-release', 'credits', 'dish-a', '--run-dir', runDir(dir, 'dish-a'))
  assert.equal(released.code, 0, released.stderr)
  assert.equal(released.json.drawn, 0)
  assert.equal(released.json.used, 0)
  const full = reserve(dir, 'dish-b', 10)
  assert.equal(full.code, 0, full.stderr)
  assert.equal(status(dir).remaining, 0)
})

test('E6: res-acquire on a reserved hold exits 2 and draws nothing', () => {
  const dir = project()
  assert.equal(reserve(dir, 'dish-a', 4).code, 0)
  const before = fs.readFileSync(recordFile(dir, 'credits'), 'utf8')
  const acquired = draw(dir, 'dish-a', 4)
  assert.equal(acquired.code, 2)
  assert.match(acquired.stderr, /hold is reserved; finalize or release it/)
  assert.equal(fs.readFileSync(recordFile(dir, 'credits'), 'utf8'), before)
})

test('I1: a drawn hold never returns its amount, whether drawn by acquire or by finalize', () => {
  const dir = project()
  assert.equal(draw(dir, 'dish-a', 3).code, 0)
  assert.equal(reserve(dir, 'dish-b', 4).code, 0)
  assert.equal(finalize(dir, 'dish-b').code, 0)
  assert.equal(coord(dir, 'res-release', 'credits', 'dish-a').code, 0)
  assert.equal(coord(dir, 'res-release', 'credits', 'dish-b').code, 0)
  const budget = status(dir)
  assert.equal(budget.drawn, 7)
  assert.equal(budget.used, 7)
  assert.equal(reserve(dir, 'dish-c', 4).code, 3)
  assert.equal(reserve(dir, 'dish-c', 3).code, 0)
})

test('E4: a dish release, a dish break and res-break drop reserved holds and give the amount back', () => {
  const dir = project()
  const owner = coord(dir, 'acquire', 'dish-a', 'claude').json.owner
  coord(dir, 'acquire', 'dish-b', 'claude')
  assert.equal(draw(dir, 'dish-a', 3).code, 0)
  assert.equal(reserve(dir, 'dish-a', 2, 'dish-a-remote').code, 0)
  assert.equal(reserve(dir, 'dish-b', 1).code, 0)
  assert.equal(reserve(dir, 'dish-c', 1).code, 0)
  assert.equal(status(dir).used, 7)

  const released = coord(dir, 'release', 'dish-a', owner)
  assert.equal(released.code, 0, released.stderr)
  assert.deepEqual(released.json.resources_released.map((r) => [r.amount, r.state ?? 'drawn']).sort(),
    [[2, 'reserved'], [3, 'drawn']])
  let budget = status(dir)
  assert.equal(budget.drawn, 3)
  assert.equal(budget.reserved, 2)

  assert.equal(coord(dir, 'break', 'dish-b', '--force').code, 0)
  budget = status(dir)
  assert.equal(budget.reserved, 1)
  assert.equal(budget.used, 4)

  fs.writeFileSync(path.join(runDir(dir, 'dish-c'), 'exit'), '0\n')
  const broken = coord(dir, 'res-break', '--dead', 'credits', runDir(dir, 'dish-c'))
  assert.equal(broken.code, 0, broken.stderr)
  assert.equal(broken.json.drawn, 3)
  assert.equal(broken.json.reserved, 0)
  assert.equal(broken.json.used, 3)
})

test('res-reserve on a mutex or capacity resource exits 2', () => {
  const dir = project()
  const byKind = coord(dir, 'res-reserve', 'gpu', 'dish-a', '--kind', 'capacity', '--amount', '1', '--limit', '2', '--run-dir', runDir(dir, 'a'))
  assert.equal(byKind.code, 2)
  assert.match(byKind.stderr, /res-reserve is for budgets/)
  assert.equal(coord(dir, 'res-acquire', 'gpu', 'dish-a', '--kind', 'capacity', '--limit', '2', '--run-dir', runDir(dir, 'a')).code, 0)
  assert.equal(coord(dir, 'res-acquire', 'lock', 'dish-a', '--kind', 'mutex', '--run-dir', runDir(dir, 'a')).code, 0)
  for (const name of ['gpu', 'lock']) {
    const onRecord = coord(dir, 'res-reserve', name, 'dish-b', '--kind', 'budget', '--amount', '1', '--limit', '1', '--run-dir', runDir(dir, 'b'))
    assert.equal(onRecord.code, 2, name)
    assert.match(onRecord.stderr, /res-reserve is for budgets/)
  }
})

test('a budget with no reserved hold reports reserved 0 and the old status line', () => {
  const dir = project()
  assert.equal(draw(dir, 'dish-a', 6).code, 0)
  const budget = status(dir)
  assert.equal(budget.drawn, 6)
  assert.equal(budget.reserved, 0)
  assert.equal(budget.used, 6)
  assert.match(coord(dir, 'res-status', 'credits').stdout, /credits \(budget\): 6 of 10 usd drawn, 4 left\n {2}dish-a holds 6:/)
})

// Many processes reserve 1 of a budget of 1 at once. The mutex must let exactly one through;
// every other one is refused (exit 3) or gives up waiting (exit 5), and nothing overcommits.
async function race(count) {
  const dir = project()
  const racers = Array.from({ length: count }, (_, n) => new Promise((resolve) => {
    const child = spawn(process.execPath, [COORD, 'res-reserve', 'credits', `dish-${n}`, '--kind', 'budget',
      '--amount', '1', '--limit', '1', '--run-dir', runDir(dir, `r${n}`)], { cwd: dir, env: envFor(dir) })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.on('close', (code) => resolve({ code, json: parse(stdout) }))
  }))
  const results = await Promise.all(racers)
  const codes = results.map((r) => r.code)
  const winners = results.filter((r) => r.json && r.json.acquired === true)
  assert.equal(winners.length, 1, `exit codes: ${codes}`)
  assert.equal(codes.filter((c) => c === 0).length, 1, `exit codes: ${codes}`)
  assert.equal(codes.filter((c) => c === 3 || c === 5).length, count - 1, `exit codes: ${codes}`)
  const budget = coord(dir, 'res-status', 'credits', '--json').json.resources[0]
  assert.ok(budget.used <= budget.limit, `used ${budget.used} of ${budget.limit}`)
  assert.equal(budget.holds.length, 1)
}

test('5 concurrent reserves on a budget of 1 produce exactly one hold', async () => {
  await race(5)
})

test('slow: 50 concurrent reserves on a budget of 1 produce exactly one hold',
  { skip: process.env.BRIGADE_SKIP_SLOW === '1' ? 'BRIGADE_SKIP_SLOW=1' : false },
  async () => {
    await race(50)
  })
