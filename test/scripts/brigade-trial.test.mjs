// Tests for brigade-trial, the script that checks stand-ins and plans design trials. Each test
// copies the fixtures under test/fixtures/trial to a throwaway folder and runs the real script:
//   C1  check prints an ok line and each FAIL reason, writes --out, and exits 1 on a FAIL
//   C2  check exits 0 when every item tells careful from hasty, and --json gives the scores
//   C3  a judge that exits 2 or prints a line check cannot read is a broken stand-in (exit 2)
//   C4  a stand-in holding prompt.md, case.yaml or a graders folder is refused
//   C5  check leaves no temp folders behind
//   P1  plan prints the demo trial's lines exactly and writes plan.json with every run
//   P2  a one-factor full trial prints its single mixing line and needs no confirmation
//   P3  over 60 runs without cost.cap_reason prints the cap line and exits 1
//   P4  confirm runs are written only when confirm_setting is set
//   P5  the pilot stops at 12 runs, and stand-ins are found under the --standins folder
//   P6  plan --json adds the counts and the token guess
//   U1  an unknown command or a missing argument is a usage error (exit 2)
//   Q1  check proves both queue-on-disk items: reference 8/8 and reference 7/7
//   J1  judge scores a build and appends its row through brigade-ledger, so the file still lints
//   J2  judge refuses a missing plan, an unknown run, a repeat run, a missing approval and a full one
//   J3  judge hands the row to brigade-ledger with exactly the agreed arguments and never writes it itself
//   J4  two judges racing for the last approved run record exactly one row
//   J5  a judge that exits 2 or prints a bad line stops judge with exit 2 and no row
//   R1  read prints the scored fixture's lines, checked by hand, and the same numbers as --json
//   R2  read refuses to rank while a main run is missing; a missing pilot run does not matter
//   R3  read flags a factor whose direction differs between models
//   R4  read prints the confirmation line when confirm rows exist, and says when it does not hold
//   R5  read refuses to rank when a recorded recipe or experiment differs from plan.json
//   R6  read calls a confirmation incomplete while any planned confirm run is unscored
//   R7  read prints no noise and makes no holds call when a side has fewer than two runs
//   E1  plan, approve, build and judge every run, then read ranks without refusing
//   G1  plan refuses a trial whose declared layout or columns differ from what its factors need
//   G2  plan refuses a factor id that a run detail uses, and a factor id given twice
//   G3  plan refuses a model listed twice
//   G4  plan refuses a trial name the run ledger would reject as an experiment id
//   G5  plan refuses two runs that come out with the same id
//   G6  plan and judge find a stand-in the plugin ships from any folder, and say where they looked
//   G7  check fails an item whose builds report different totals
//   G8  judge refuses a run whose stand-in item has no passing line in check.txt
//   I1  plan refuses a replan that would drop a recorded run; adding confirm_setting never does
//   I2  read refuses to rank when a recorded run is missing from plan.json
//   I3  a confirmation holds only for a setting that beat setting 1 in the main runs and again here
//   I4  judge refuses a plan.json over the 60-run cap when trial.md gives no cost.cap_reason
//   I5  todo lists the planned runs still to build, cut off at the approval left
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'brigade-trial')
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'trial')
const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trial-test-'))
  scratch.push(dir)
  return dir
}

// A fresh copy of the whole fixture tree, inside a folder whose name has a space in it, so the
// script has to keep paths whole.
function fixtures() {
  const dir = path.join(tempDir(), 'with space')
  fs.cpSync(FIXTURES, dir, { recursive: true })
  return dir
}

function run(args, { cwd = ROOT, env = {} } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, lines: r.stdout.trimEnd().split('\n') }
}

// Rewrites one top-level frontmatter entry of a trial in place (with any indented lines under
// it), or adds it above verdict.
function setKey(file, key, value) {
  const text = fs.readFileSync(file, 'utf8')
  const line = new RegExp('^' + key + ':.*\\n(?:  .*\\n)*', 'm')
  const next = line.test(text)
    ? text.replace(line, key + ': ' + value + '\n')
    : text.replace(/^verdict:/m, key + ': ' + value + '\nverdict:')
  assert.notEqual(next, text, 'could not set ' + key)
  fs.writeFileSync(file, next)
}

const readPlan = (trial) => JSON.parse(fs.readFileSync(path.join(path.dirname(trial), 'plan.json'), 'utf8'))

const TINY_LINES = [
  'ok   tiny/1-sum   base 0/3, reference 3/3, weak 1/3',
  'FAIL tiny/2-ceiling   weak 4/4: the weak answer scores full marks, so this item cannot tell careful from hasty',
  'FAIL tiny/3-free   base 3/3: the untouched stand-in already scores full marks',
  'FAIL tiny/4-broken   reference 2/3: the reference answer does not score full marks',
]

test('C1 check prints the ok line and each FAIL reason, writes --out, and exits 1', () => {
  const dir = fixtures()
  const out = path.join(dir, 'check.txt')
  const r = run(['check', path.join(dir, 'standins', 'tiny'), '--out', out])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.deepEqual(r.lines, TINY_LINES)
  assert.equal(fs.readFileSync(out, 'utf8'), r.stdout)
})

test('C2 check exits 0 when every item tells careful from hasty, and --json gives the scores', () => {
  const dir = fixtures()
  const pair = path.join(dir, 'standins', 'pair')
  const r = run(['check', pair])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, [
    'ok   pair/1-sum   base 0/3, reference 3/3, weak 1/3',
    'ok   pair/2-max   base 0/3, reference 3/3, weak 2/3',
  ])
  const out = path.join(dir, 'check.txt')
  const j = run(['check', pair, '--json', '--out', out])
  assert.equal(j.status, 0, j.stderr)
  const rows = JSON.parse(j.stdout)
  assert.deepEqual(rows[1], {
    standin: 'pair', item: '2-max', ok: true, reason: null,
    base: { valid: 1, passed: 0, total: 3 }, reference: { valid: 1, passed: 3, total: 3 }, weak: { valid: 1, passed: 2, total: 3 },
  })
  // --out keeps the plain lines even when stdout carries JSON.
  assert.equal(fs.readFileSync(out, 'utf8'), r.stdout)
})

test('C3 a judge that exits 2 or prints an unreadable line is a broken stand-in', () => {
  const dir = fixtures()
  const pair = path.join(dir, 'standins', 'pair')
  fs.writeFileSync(path.join(pair, 'judge.sh'), '#!/bin/sh\necho "judging $1" >&2\nexit 2\n')
  const exit2 = run(['check', pair])
  assert.equal(exit2.status, 2, exit2.stdout + exit2.stderr)
  assert.match(exit2.lines[0], /^FAIL pair\/1-sum   broken stand-in: judge\.sh exited 2 on the base folder: judging 1-sum$/)
  fs.writeFileSync(path.join(pair, 'judge.sh'), '#!/bin/sh\necho "$1 looks fine to me"\n')
  const garbled = run(['check', pair])
  assert.equal(garbled.status, 2, garbled.stdout + garbled.stderr)
  assert.match(garbled.lines[1], /^FAIL pair\/2-max   broken stand-in: judge\.sh printed "2-max looks fine to me"/)
  // A broken stand-in outranks a failed proof in the exit code.
  const both = run(['check', path.join(dir, 'standins', 'tiny'), pair])
  assert.equal(both.status, 2)
  assert.deepEqual(both.lines.slice(0, 4), TINY_LINES)
})

test('C4 a stand-in holding something a plugin eval would run is refused', () => {
  const dir = fixtures()
  const r = run(['check', path.join(dir, 'standins', 'has-prompt')])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.deepEqual(r.lines, ['FAIL has-prompt   prompt.md: a plugin eval would read this as an eval case, so the stand-in is refused'])
  const pair = path.join(dir, 'standins', 'pair')
  fs.writeFileSync(path.join(pair, 'items', '1-sum', 'reference', 'case.yaml'), 'x: 1\n')
  fs.mkdirSync(path.join(pair, 'items', '2-max', 'hidden', 'graders'))
  const refused = run(['check', pair])
  assert.equal(refused.status, 1, refused.stdout + refused.stderr)
  assert.deepEqual(refused.lines, [
    'FAIL pair   ' + path.join('items', '1-sum', 'reference', 'case.yaml') + ': a plugin eval would read this as an eval case, so the stand-in is refused',
    'FAIL pair   ' + path.join('items', '2-max', 'hidden', 'graders') + ': a plugin eval would read this as an eval case, so the stand-in is refused',
  ])
})

test('C5 check removes every temp folder it made, after a pass and after a broken judge', () => {
  const dir = fixtures()
  const tmp = tempDir()
  const pair = path.join(dir, 'standins', 'pair')
  assert.equal(run(['check', pair], { env: { TMPDIR: tmp } }).status, 0)
  assert.deepEqual(fs.readdirSync(tmp), [])
  fs.writeFileSync(path.join(pair, 'judge.sh'), '#!/bin/sh\nexit 2\n')
  assert.equal(run(['check', pair], { env: { TMPDIR: tmp } }).status, 2)
  assert.deepEqual(fs.readdirSync(tmp), [])
})

const DEMO_LINES = [
  'trial packet-wording: 4 factors on L8, columns 1,2,4,7',
  'settings: 1:1111 2:1122 3:1212 4:1221 5:2112 6:2121 7:2211 8:2222',
  'this layout keeps single-factor effects clear of two-factor effects only as far as these lines say:',
  '  column 3: steps_style x contract_form + verify_loop x hazard',
  '  column 5: steps_style x verify_loop + contract_form x hazard',
  '  column 6: steps_style x hazard + contract_form x verify_loop',
  'conditions: 1 stand-ins (2 items) x 2 models',
  'pilot: 4 runs (setting 1 on small, each item twice)',
  'main: 32 runs (8 settings x 2 items x 2 models x 1 repeats), 16 runs behind each level of each factor',
  'confirmation: 8 runs reserved (best setting against setting 1)',
  'total: 44 runs, about 4.0M tokens at 90k a run (a guess until the pilot measures it)',
  "not approved: record the operator's yes in trial.md (cost.approved_runs, cost.approved_at) before any run",
]

test('P1 plan prints the demo trial exactly and writes plan.json with every run in order', () => {
  const trial = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  const r = run(['plan', trial])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, DEMO_LINES)
  const plan = readPlan(trial)
  assert.deepEqual(Object.keys(plan), ['trial', 'layout', 'columns', 'factors', 'settings', 'runs', 'reserved_confirm'])
  assert.equal(plan.trial, 'packet-wording')
  assert.equal(plan.layout, 'L8')
  assert.deepEqual(plan.columns, [1, 2, 4, 7])
  assert.equal(plan.settings.length, 8)
  assert.equal(plan.reserved_confirm, 8)
  assert.equal(plan.runs.length, 36)
  assert.equal(new Set(plan.runs.map((x) => x.id)).size, 36, 'run ids must be unique')
  assert.deepEqual(plan.runs.slice(0, 4).map((x) => x.id),
    ['p-1-pair-1-sum-small-1', 'p-1-pair-2-max-small-1', 'p-1-pair-1-sum-small-2', 'p-1-pair-2-max-small-2'])
  assert.deepEqual(plan.runs.slice(4, 8).map((x) => x.id),
    ['m-1-pair-1-sum-small-1', 'm-1-pair-1-sum-mid-1', 'm-1-pair-2-max-small-1', 'm-1-pair-2-max-mid-1'])
  assert.equal(plan.runs.at(-1).id, 'm-8-pair-2-max-mid-1')
  assert.ok(!plan.runs.some((x) => x.phase === 'confirm'))
  assert.deepEqual(plan.runs[6], {
    id: 'm-1-pair-2-max-small-1', phase: 'main', setting: 1,
    levels: { steps_style: 'today', contract_form: 'prose', verify_loop: 'loop', hazard: 'none' },
    standin: 'pair', item: '2-max', model: 'small', repeat: 1,
  })
  assert.deepEqual(plan.runs.at(-1).levels, { steps_style: 'one-per-sentence', contract_form: 'clauses', verify_loop: 'once', hazard: 'named' })
})

test('P2 a one-factor full trial prints its single mixing line and needs no confirmation', () => {
  const trial = path.join(fixtures(), 'trials', 'one-factor', 'trial.md')
  const r = run(['plan', trial])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, [
    'trial one-factor: 1 factors on full',
    'settings: 1:1 2:2',
    '  this layout runs every combination, so nothing is mixed',
    'conditions: 1 stand-ins (2 items) x 1 models',
    'pilot: 4 runs (setting 1 on mid, each item twice)',
    'main: 4 runs (2 settings x 2 items x 1 models x 1 repeats), 2 runs behind each level of each factor',
    'confirmation: not needed (full layout)',
    'total: 8 runs, about 0.7M tokens at 90k a run (a guess until the pilot measures it)',
  ])
  const plan = readPlan(trial)
  assert.equal(plan.layout, 'full')
  assert.deepEqual(plan.columns, [])
  assert.equal(plan.reserved_confirm, 0)
  assert.equal(plan.runs.length, 8)
  // A full layout writes no confirm runs even when confirm_setting is set.
  setKey(trial, 'confirm_setting', '2')
  const again = run(['plan', trial])
  assert.equal(again.status, 0, again.stderr)
  assert.ok(again.lines.includes('confirmation: not needed (full layout)'))
  assert.equal(readPlan(trial).runs.length, 8)
})

test('P3 a trial over 60 runs without cost.cap_reason prints the cap line and exits 1', () => {
  const trial = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  setKey(trial, 'repeats', '2')
  const r = run(['plan', trial])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.lines.includes('main: 64 runs (8 settings x 2 items x 2 models x 2 repeats), 32 runs behind each level of each factor'), r.stdout)
  assert.ok(r.lines.includes('confirmation: 16 runs reserved (best setting against setting 1)'), r.stdout)
  assert.ok(r.lines.includes('total: 84 runs, about 7.6M tokens at 90k a run (a guess until the pilot measures it)'), r.stdout)
  assert.deepEqual(r.lines.slice(-2), [
    'over the 60-run cap: give cost.cap_reason in trial.md or split the trial',
    "not approved: record the operator's yes in trial.md (cost.approved_runs, cost.approved_at) before any run",
  ])
  // plan.json is still written so the operator can see what the trial would take.
  assert.equal(readPlan(trial).runs.length, 68)
  setKey(trial, 'cost', '{ tokens_per_run: 90000, cap_reason: "two repeats to see the noise", approved_runs: 84, approved_at: 2026-12-06T15:00:00Z }')
  const allowed = run(['plan', trial])
  assert.equal(allowed.status, 0, allowed.stdout + allowed.stderr)
  assert.ok(!allowed.stdout.includes('over the 60-run cap'))
  assert.ok(!allowed.stdout.includes('not approved'))
  assert.equal(allowed.lines.at(-1), 'total: 84 runs, about 7.6M tokens at 90k a run (a guess until the pilot measures it)')
})

test('P4 confirm runs are written only once confirm_setting names the best setting', () => {
  const trial = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  assert.equal(run(['plan', trial]).status, 0)
  assert.equal(readPlan(trial).runs.filter((x) => x.phase === 'confirm').length, 0)
  setKey(trial, 'confirm_setting', '6')
  const r = run(['plan', trial])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.lines.includes('confirmation: 8 runs (setting 6 against setting 1)'), r.stdout)
  assert.ok(r.lines.includes('total: 44 runs, about 4.0M tokens at 90k a run (a guess until the pilot measures it)'), r.stdout)
  const plan = readPlan(trial)
  assert.equal(plan.reserved_confirm, 0)
  const confirm = plan.runs.filter((x) => x.phase === 'confirm')
  assert.equal(confirm.length, 8)
  assert.deepEqual(plan.runs.slice(-8).map((x) => x.id), [
    'c-6-pair-1-sum-small-1', 'c-6-pair-1-sum-mid-1', 'c-6-pair-2-max-small-1', 'c-6-pair-2-max-mid-1',
    'c-1-pair-1-sum-small-1', 'c-1-pair-1-sum-mid-1', 'c-1-pair-2-max-small-1', 'c-1-pair-2-max-mid-1',
  ])
  // Setting 6 is 2121 in the settings line.
  assert.deepEqual(confirm[0].levels, { steps_style: 'one-per-sentence', contract_form: 'prose', verify_loop: 'once', hazard: 'none' })
  // A confirm setting that is not a later setting of the layout is refused.
  setKey(trial, 'confirm_setting', '9')
  const bad = run(['plan', trial])
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /confirm_setting must name a setting from 2 to 8 \(got 9\)/)
})

test('P5 the pilot stops at 12 runs, and stand-ins are found under the --standins folder', () => {
  const dir = fixtures()
  const trial = path.join(dir, 'trials', 'demo', 'trial.md')
  // Seven items: the pilot's second pass is cut short after five.
  const items = ['1-a', '2-b', '3-c', '4-d', '5-e', '6-f', '7-g']
  const many = path.join(dir, 'evals', 'standins', 'many')
  fs.mkdirSync(many, { recursive: true })
  fs.writeFileSync(path.join(many, 'standin.md'), '---\ndoc: standin\nschema: 1\nid: many\nitems: [' + items.join(', ') + ']\n---\n')
  setKey(trial, 'standins', '[{ id: many, keeps: [easy-half-answer], drops: [state-on-disk] }]')
  setKey(trial, 'models', '[mid]')
  // The default folder is evals/standins under the working folder.
  const r = run(['plan', trial], { cwd: dir })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.ok(r.lines.includes('conditions: 1 stand-ins (7 items) x 1 models'), r.stdout)
  assert.ok(r.lines.includes('pilot: 12 runs (setting 1 on mid, each item twice, capped at 12)'), r.stdout)
  const pilot = readPlan(trial).runs.filter((x) => x.phase === 'pilot')
  assert.equal(pilot.length, 12)
  assert.equal(pilot[6].id, 'p-1-many-7-g-mid-1')
  assert.equal(pilot[11].id, 'p-1-many-5-e-mid-2')
  // --standins names another folder; without it, a working folder with no evals/standins and a
  // plugin that ships no such stand-in leave nowhere to look.
  const elsewhere = tempDir()
  assert.equal(run(['plan', trial, '--standins', path.join(dir, 'evals', 'standins')], { cwd: elsewhere }).status, 1)
  const missing = run(['plan', trial], { cwd: elsewhere })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /stand-in many not found \(looked in: .*evals\/standins\/many, /)
})

test('P6 plan --json prints plan.json plus the counts and the token guess', () => {
  const trial = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  const r = run(['plan', trial, '--json'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const out = JSON.parse(r.stdout)
  assert.deepEqual(out.counts, { pilot: 4, main: 32, confirm: 0, reserved_confirm: 8, total: 44 })
  assert.equal(out.tokens, 44 * 90000)
  const { counts, tokens, ...content } = out
  assert.deepEqual(content, readPlan(trial))
})

test('U1 an unknown command or a missing argument is a usage error', () => {
  for (const args of [[], ['judge'], ['judge', 'a', 'b'], ['read'], ['read', 'a', 'b'], ['check'], ['plan'], ['check', FIXTURES, '--bogus'], ['check', FIXTURES, '--out']]) {
    const r = run(args)
    assert.equal(r.status, 2, args.join(' ') + ': ' + r.stdout + r.stderr)
    assert.match(r.stderr, /usage: brigade-trial check/)
  }
})

// ---- the queue-on-disk stand-in ----

test('Q1 check proves both queue-on-disk items with full-marks references', () => {
  const r = run(['check', path.join('evals', 'standins', 'queue-on-disk')])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.lines.length, 2, r.stdout)
  assert.match(r.lines[0], /^ok   queue-on-disk\/1-retry-budget   base \d+\/8, reference 8\/8, weak \d+\/8$/)
  assert.match(r.lines[1], /^ok   queue-on-disk\/2-resume-after-crash   base \d+\/7, reference 7\/7, weak \d+\/7$/)
})

// ---- judge ----

const LEDGER = path.join(ROOT, 'scripts', 'brigade-ledger')
const readRows = (dir) => {
  const file = path.join(dir, 'runs.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

// Builds the pair stand-in in a fresh folder and lays an item's reference or weak answer over it
// when asked, the way a finished run would leave it.
function buildPair(dir, answer) {
  const work = fs.mkdtempSync(path.join(tempDir(), 'build-'))
  const pair = path.join(dir, 'standins', 'pair')
  const b = spawnSync('sh', [path.join(pair, 'build.sh')], { cwd: work, encoding: 'utf8' })
  assert.equal(b.status, 0, b.stdout + b.stderr)
  if (answer) fs.cpSync(path.join(pair, 'items', answer.item, answer.side), work, { recursive: true })
  return work
}

// Proves the pair stand-in and keeps the result as check.txt beside the trial, the way an operator
// does before judging any run.
function writeCheck(dir, trialDir) {
  const c = run(['check', path.join(dir, 'standins', 'pair'), '--out', path.join(trialDir, 'check.txt')])
  assert.equal(c.status, 0, c.stdout + c.stderr)
}

// The one-factor trial, planned: 4 pilot and 4 main runs on pair with model mid, 8 approved. The
// pair stand-in's check is written beside it unless the caller says not to.
function plannedOneFactor({ check = true } = {}) {
  const dir = fixtures()
  const trial = path.join(dir, 'trials', 'one-factor', 'trial.md')
  assert.equal(run(['plan', trial]).status, 0)
  if (check) writeCheck(dir, path.dirname(trial))
  return { dir, trial, trialDir: path.dirname(trial) }
}

test('J1 judge scores a build and appends its row through brigade-ledger', () => {
  const { dir, trialDir } = plannedOneFactor()
  const ref = buildPair(dir, { item: '1-sum', side: 'reference' })
  const r = run(['judge', trialDir, 'm-2-pair-1-sum-mid-1', ref, '--tokens', '81234'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'recorded m-2-pair-1-sum-mid-1: score 3/3\n')
  const weak = buildPair(dir, { item: '2-max', side: 'weak' })
  const w = run(['judge', trialDir, 'p-1-pair-2-max-mid-1', weak])
  assert.equal(w.status, 0, w.stdout + w.stderr)
  assert.equal(w.stdout, 'recorded p-1-pair-2-max-mid-1: score 2/3\n')

  const rows = readRows(trialDir)
  assert.equal(rows.length, 2)
  const tool = 'pair/judge.sh'
  const m = (value, unit) => ({ value, unit, tool, tool_version: '1' })
  assert.match(rows[0].hash, /^sha256:[0-9a-f]{64}$/)
  assert.deepEqual({ ...rows[0], hash: 'x' }, {
    id: 'm-2-pair-1-sum-mid-1', hash: 'x',
    recipe: { 'set-shape': 'fragment', standin: 'pair', item: '1-sum', model: 'mid', repeat: 1, phase: 'main', setting: 2 },
    parent: null, delta: [], experiment: 'one-factor', vary: ['set-shape'],
    metrics: { score: m(1, 'share'), passed: m(3, 'checks'), total: m(3, 'checks'), valid: m(1, 'flag'), tokens: m(81234, 'tokens') },
  })
  // 2 of 3 is 0.6667 to four places; no --tokens means no tokens metric.
  assert.deepEqual(rows[1].metrics, { score: m(0.6667, 'share'), passed: m(2, 'checks'), total: m(3, 'checks'), valid: m(1, 'flag') })
  assert.equal(rows[1].recipe.phase, 'pilot')
  const lint = spawnSync(process.execPath, [LEDGER, 'lint', path.join(trialDir, 'runs.jsonl')], { encoding: 'utf8' })
  assert.equal(lint.status, 0, lint.stdout + lint.stderr)
  assert.equal(lint.stdout, 'ok: 2 rows, 1 experiments\n')
  // No lock file is left behind.
  assert.ok(!fs.existsSync(path.join(trialDir, 'runs.jsonl.lock')))
})

test('J2 judge refuses a missing plan, an unknown or repeat run, and a missing or used-up approval', () => {
  const { dir, trial, trialDir } = plannedOneFactor()
  const build = buildPair(dir, { item: '1-sum', side: 'reference' })
  const refused = (args, pattern, rows) => {
    const r = run(['judge', ...args])
    assert.equal(r.status, 1, args.join(' ') + ': ' + r.stdout + r.stderr)
    assert.equal(r.stdout, '')
    assert.equal(r.stderr.trimEnd().split('\n').length, 1, r.stderr)
    assert.match(r.stderr, pattern)
    assert.equal(readRows(trialDir).length, rows)
  }
  const noPlan = path.join(dir, 'trials', 'demo')
  refused([noPlan, 'm-1-pair-1-sum-small-1', build], /no plan\.json in .*demo: run brigade-trial plan first/, 0)
  refused([trialDir, 'm-9-pair-1-sum-mid-1', build], /run m-9-pair-1-sum-mid-1 is not in .*plan\.json/, 0)
  assert.equal(run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build]).status, 0)
  refused([trialDir, 'm-1-pair-1-sum-mid-1', build], /run m-1-pair-1-sum-mid-1 is already recorded in runs\.jsonl/, 1)
  // An approval that is not there yet.
  setKey(trial, 'cost', '{ tokens_per_run: 90000 }')
  refused([trialDir, 'm-2-pair-1-sum-mid-1', build], /trial\.md has no cost\.approved_runs/, 1)
  // An approval already used up: one run approved and one recorded.
  setKey(trial, 'cost', '{ tokens_per_run: 90000, approved_runs: 1, approved_at: 2026-12-06T14:20:00Z }')
  refused([trialDir, 'm-2-pair-1-sum-mid-1', build], /runs\.jsonl already holds 1 runs and only 1 were approved/, 1)
  // A line that does not parse still counts as a run, as brigade-validate counts it.
  setKey(trial, 'cost', '{ tokens_per_run: 90000, approved_runs: 2, approved_at: 2026-12-06T14:20:00Z }')
  fs.appendFileSync(path.join(trialDir, 'runs.jsonl'), 'not json\n')
  const r = run(['judge', trialDir, 'm-2-pair-1-sum-mid-1', build])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /already holds 2 runs and only 2 were approved/)
})

test('J3 judge hands the row to brigade-ledger with the agreed arguments and never writes it itself', () => {
  const { dir, trialDir } = plannedOneFactor()
  // A copy of the script beside a stand-in brigade-ledger that only records how it was called.
  const scripts = path.join(tempDir(), 'scripts')
  fs.mkdirSync(scripts)
  fs.copyFileSync(SCRIPT, path.join(scripts, 'brigade-trial'))
  fs.copyFileSync(path.join(ROOT, 'scripts', 'package.json'), path.join(scripts, 'package.json'))
  fs.symlinkSync(path.join(ROOT, 'scripts', 'lib'), path.join(scripts, 'lib'))
  const calls = path.join(tempDir(), 'calls.json')
  fs.writeFileSync(path.join(scripts, 'brigade-ledger'), [
    "import fs from 'node:fs'",
    'const args = process.argv.slice(2)',
    "const read = (flag) => JSON.parse(fs.readFileSync(args[args.indexOf(flag) + 1], 'utf8'))",
    "fs.writeFileSync(process.env.CALLS, JSON.stringify({ args, recipe: JSON.parse(fs.readFileSync(args[2], 'utf8')), metrics: read('--metrics') }))",
    "if (process.env.REFUSE) { console.error('brigade-ledger: no room'); process.exit(1) }",
  ].join('\n') + '\n')
  const build = buildPair(dir, { item: '2-max', side: 'reference' })
  const judge = (env) => {
    const r = spawnSync(process.execPath, [path.join(scripts, 'brigade-trial'), 'judge', trialDir, 'm-1-pair-2-max-mid-1', build],
      { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CALLS: calls, ...env } })
    return r
  }
  const r = judge({})
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const call = JSON.parse(fs.readFileSync(calls, 'utf8'))
  const [cmd, ledger, recipeFile, ...flags] = call.args
  assert.equal(cmd, 'append')
  assert.equal(ledger, path.join(trialDir, 'runs.jsonl'))
  assert.match(path.basename(recipeFile), /^recipe\.json$/)
  assert.deepEqual(flags.slice(0, 7), ['--experiment', 'one-factor', '--id', 'm-1-pair-2-max-mid-1', '--vary', 'set-shape', '--metrics'])
  assert.equal(flags.length, 8)
  assert.deepEqual(call.recipe, { 'set-shape': 'whole-kind', standin: 'pair', item: '2-max', model: 'mid', repeat: 1, phase: 'main', setting: 1 })
  assert.equal(call.metrics.score.value, 1)
  // The stand-in ledger wrote nothing, and neither did judge.
  assert.ok(!fs.existsSync(path.join(trialDir, 'runs.jsonl')))
  // The temp recipe and metrics files are gone afterwards.
  assert.ok(!fs.existsSync(recipeFile))
  // When the ledger refuses, judge refuses too and says why.
  const no = judge({ REFUSE: '1' })
  assert.equal(no.status, 1, no.stdout + no.stderr)
  assert.match(no.stderr, /brigade-ledger did not record run m-1-pair-2-max-mid-1: brigade-ledger: no room/)
  assert.equal(no.stdout, '')
})

// Runs the script without waiting, so two judges can be in flight at once.
function runAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

test('J4 two judges racing for the last approved run record exactly one row', async () => {
  const { dir, trial, trialDir } = plannedOneFactor()
  setKey(trial, 'cost', '{ tokens_per_run: 90000, approved_runs: 1, approved_at: 2026-12-06T14:20:00Z }')
  const build = buildPair(dir, { item: '1-sum', side: 'reference' })
  for (let round = 0; round < 3; round++) {
    fs.rmSync(path.join(trialDir, 'runs.jsonl'), { force: true })
    const results = await Promise.all([
      runAsync(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build]),
      runAsync(['judge', trialDir, 'm-2-pair-1-sum-mid-1', build]),
    ])
    assert.deepEqual(results.map((r) => r.status).sort(), [0, 1], JSON.stringify(results))
    assert.match(results.find((r) => r.status === 1).stderr, /already holds 1 runs and only 1 were approved/)
    assert.equal(readRows(trialDir).length, 1)
  }
})

test('J5 a judge that exits 2 or prints a bad line stops judge with exit 2 and no row', () => {
  const { dir, trialDir } = plannedOneFactor()
  const build = buildPair(dir, null)
  const judgeSh = path.join(dir, 'standins', 'pair', 'judge.sh')
  fs.writeFileSync(judgeSh, '#!/bin/sh\necho "no cases for $1" >&2\nexit 2\n')
  const exit2 = run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build])
  assert.equal(exit2.status, 2, exit2.stdout + exit2.stderr)
  assert.match(exit2.stderr, /judge\.sh exited 2 on the build folder: no cases for 1-sum/)
  fs.writeFileSync(judgeSh, '#!/bin/sh\necho "$1 passed most of them"\n')
  const garbled = run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build])
  assert.equal(garbled.status, 2, garbled.stdout + garbled.stderr)
  assert.match(garbled.stderr, /judge\.sh printed "1-sum passed most of them" on the build folder/)
  assert.ok(!fs.existsSync(path.join(trialDir, 'runs.jsonl')))
  // A bad --tokens value or a build folder that is not there is a usage error.
  assert.equal(run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build, '--tokens', 'lots']).status, 2)
  assert.equal(run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', path.join(dir, 'nowhere')]).status, 2)
})

// ---- read ----

// The scored fixture: wording [plain, numbered] x tone [calm, urgent] on full, stand-in pair
// (items 1-sum, 2-max, 3 checks each), models small and mid, repeats 2. runs.jsonl was written by
// brigade-ledger and holds 4 pilot rows and all 32 main rows, scored by one rule:
//   pair/1-sum on mid scores 3/3 every time (the ceiling cell);
//   any other run with plain wording scores 1/3 on repeat 1 and 2/3 on repeat 2;
//   any other run with numbered wording scores 2/3 on repeat 1 and 3/3 on repeat 2.
// Scores are stored to four places (0.3333, 0.6667, 1), which moves nothing below by a point.
const SCORED_LINES = [
  // Every one of 1-sum on mid's 8 main runs scored 1, so it is set aside: 24 main runs remain,
  // 12 at each level of each factor.
  'cannot show a difference: pair/1-sum on mid (every run scored full marks)',
  // wording: numbered holds six 2/3 and six 1, mean 5/6; plain holds six 1/3 and six 2/3, mean 1/2.
  // diff = 5/6 - 1/2 = 1/3, so +33. Each side's values sit 1/6 either side of its mean, so the
  // sample variance is 12 x (1/6)^2 / 11 = 1/33, and noise = 2 x sqrt(1/33/12 + 1/33/12)
  // = 2 x sqrt(1/198) = 0.142, so 14. Within small, within mid and within pair the same split
  // gives 1/3 again. 0.33 is over the 0.15 bar and over the noise: holds.
  'factor wording: +33 points, noise +/-14 (12 against 12 runs) | small +33, mid +33, pair +33 | holds',
  // tone: urgent and calm each hold three 1/3, six 2/3 and three 1, mean 2/3, so diff = 0.
  // Variance = 6 x (1/3)^2 / 11 = 2/33, noise = 2 x sqrt(2/33/12 x 2) = 2 x sqrt(1/99) = 0.201, so 20.
  'factor tone: +0 points, noise +/-20 (12 against 12 runs) | small +0, mid +0, pair +0 | below the bar',
  // Settings 1 and 2 are plain: every remaining group means (1/3 + 2/3) / 2 = 50%. Settings 3 and
  // 4 are numbered: (2/3 + 1) / 2 = 83%. On a tie the first group in plan order, pair/small, is named.
  'setting 1 11: mean 50%, worst 50% at pair/small',
  'setting 2 12: mean 50%, worst 50% at pair/small',
  'setting 3 21: mean 83%, worst 83% at pair/small',
  'setting 4 22: mean 83%, worst 83% at pair/small',
]

const scoredDir = () => path.join(fixtures(), 'trials', 'scored')

test('R1 read prints the scored fixture lines checked by hand, and --json gives the same numbers', () => {
  const dir = scoredDir()
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, SCORED_LINES)
  // The fixture ledger is a real one: brigade-ledger lints it clean.
  const lint = spawnSync(process.execPath, [LEDGER, 'lint', path.join(dir, 'runs.jsonl')], { encoding: 'utf8' })
  assert.equal(lint.stdout, 'ok: 36 rows, 1 experiments\n')

  const j = run(['read', dir, '--json'])
  assert.equal(j.status, 0, j.stderr)
  const out = JSON.parse(j.stdout)
  assert.deepEqual(Object.keys(out), ['missing', 'excluded', 'factors', 'settings', 'confirmation'])
  assert.equal(out.missing, 0)
  assert.deepEqual(out.excluded, [{ standin: 'pair', item: '1-sum', model: 'mid', every: 'full marks' }])
  assert.equal(out.factors.length, 2)
  const [wording, tone] = out.factors
  assert.deepEqual(Object.keys(wording), ['id', 'level', 'diff', 'noise', 'n_a', 'n_b', 'per', 'mixed', 'call'])
  assert.equal(wording.id, 'wording')
  assert.equal(wording.level, 'numbered')
  assert.ok(Math.abs(wording.diff - 1 / 3) < 0.001, String(wording.diff))
  assert.ok(Math.abs(wording.noise - 2 * Math.sqrt(1 / 198)) < 0.001, String(wording.noise))
  assert.deepEqual([wording.n_a, wording.n_b, wording.mixed, wording.call], [12, 12, null, 'holds'])
  assert.deepEqual(wording.per.map((p) => p.condition), ['small', 'mid', 'pair'])
  assert.deepEqual([tone.diff, tone.call], [0, 'below the bar'])
  assert.deepEqual(out.settings[0], { setting: 1, digits: '11', mean: 0.5, worst: 0.5, worst_at: 'pair/small' })
  assert.equal(out.confirmation, null)
})

// Drops the rows whose id matches from a trial's runs.jsonl.
function dropRows(dir, match) {
  const file = path.join(dir, 'runs.jsonl')
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l && !match.test(JSON.parse(l).id))
  fs.writeFileSync(file, kept.join('\n') + '\n')
}

test('R2 read refuses to rank while a main run is missing, and ignores a missing pilot run', () => {
  const dir = scoredDir()
  dropRows(dir, /^p-1-pair-1-sum-small-1$/)
  assert.equal(run(['read', dir]).status, 0)
  dropRows(dir, /^m-3-pair-2-max-mid-2$/)
  const r = run(['read', dir])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(r.stdout, 'missing 1 of 32 planned main runs; no ranking\n')
  const j = run(['read', dir, '--json'])
  assert.equal(j.status, 1)
  assert.deepEqual(JSON.parse(j.stdout), { missing: 1, excluded: [], factors: [], settings: [], confirmation: null })
  // No runs at all is every main run missing.
  fs.rmSync(path.join(dir, 'runs.jsonl'))
  assert.equal(run(['read', dir]).stdout, 'missing 32 of 32 planned main runs; no ranking\n')
  // Without a plan there is nothing to read against.
  fs.rmSync(path.join(dir, 'plan.json'))
  const none = run(['read', dir])
  assert.equal(none.status, 1)
  assert.match(none.stderr, /no plan\.json in/)
})

// Rewrites the score of every row whose run the rule gives a number of checks passed (out of 3).
// read only looks at metrics.score, and the hash covers the recipe alone, so the rows still lint.
function rescore(dir, passedOf) {
  const file = path.join(dir, 'runs.jsonl')
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  for (const row of rows) {
    const passed = passedOf(row.recipe)
    if (passed === undefined) continue
    row.metrics.passed.value = passed
    row.metrics.score.value = Math.round((passed / 3) * 1e4) / 1e4
  }
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
}

test('R3 read flags a factor that moves one model up and the other down', () => {
  const dir = scoredDir()
  // Wording now does nothing. Urgent tone helps small and hurts mid by the same third:
  //   small: calm scores 1/3 then 2/3 by repeat, urgent 2/3 then 1;
  //   mid (2-max; 1-sum on mid stays at the ceiling): calm 2/3 then 1, urgent 1/3 then 2/3.
  rescore(dir, (rc) => {
    if (rc.item === '1-sum' && rc.model === 'mid') return 3
    const up = (rc.model === 'small') === (rc.tone === 'urgent')
    return up ? rc.repeat + 1 : rc.repeat
  })
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, [
    'cannot show a difference: pair/1-sum on mid (every run scored full marks)',
    // Each wording level holds three 1/3, six 2/3 and three 1, as tone did in R1: +0, noise 20.
    'factor wording: +0 points, noise +/-20 (12 against 12 runs) | small +0, mid +0, pair +0 | below the bar',
    // urgent: small's 8 runs are four 2/3 and four 1, mid's 4 are two 1/3 and two 2/3, so the sum
    // is 26/3 and the mean 13/18. calm: small four 1/3 and four 2/3, mid two 2/3 and two 1, mean
    // 11/18. diff = 2/18 = 0.111, so +11. Both sides' squared distances from their means add to
    // 204/324, so each variance is 204/324/11 = 0.0572 and noise = 2 x sqrt(2 x 0.0572 / 12)
    // = 0.195, so 20. Within small: 5/6 - 1/2 = +33; within mid: 1/2 - 5/6 = -33; pair is the
    // whole, +11. Small is up by more than the bar and mid down by more than it, so the call
    // carries the mixed-direction warning in front of "below the bar".
    'factor tone: +11 points, noise +/-20 (12 against 12 runs) | small +33, mid -33, pair +11 | mixed direction (small up; mid down); below the bar',
    // Setting 1 (plain, calm): small's four runs mean 1/2, mid's two mean 5/6; overall 11/18 = 61%.
    // Setting 2 (plain, urgent): small 5/6, mid 1/2; overall 13/18 = 72%, worst now mid.
    'setting 1 11: mean 61%, worst 50% at pair/small',
    'setting 2 12: mean 72%, worst 50% at pair/mid',
    'setting 3 21: mean 61%, worst 50% at pair/small',
    'setting 4 22: mean 72%, worst 50% at pair/mid',
  ])
  const tone = JSON.parse(run(['read', dir, '--json']).stdout).factors[1]
  assert.deepEqual(tone.mixed, { up: ['small'], down: ['mid'] })
})

// Adds confirmation runs of setting 4 against setting 1 to the scored plan, laid out as plan lays
// them out, and records a row for each with the given number of checks passed (out of 3).
function addConfirm(dir, passedOf) {
  const planFile = path.join(dir, 'plan.json')
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'))
  const added = []
  for (const n of [4, 1]) {
    const set = plan.settings[n - 1]
    for (const item of ['1-sum', '2-max']) {
      for (const model of ['small', 'mid']) {
        for (const repeat of [1, 2]) {
          added.push({ id: ['c', n, 'pair', item, model, repeat].join('-'), phase: 'confirm', setting: n, levels: set.levels, standin: 'pair', item, model, repeat })
        }
      }
    }
  }
  plan.runs.push(...added)
  fs.writeFileSync(planFile, JSON.stringify(plan, null, 2) + '\n')
  for (const run of added) recordRow(dir, plan.trial, run, run.item === '1-sum' && run.model === 'mid' ? 3 : passedOf(run))
}

// Appends a row for one planned run with the recipe judge would have written for it and a score
// of the given number of checks passed (out of 3). read only looks at the recipe, the experiment
// and metrics.score, so the rest of the row is left out.
function recordRow(dir, trial, run, passed) {
  const recipe = { ...run.levels, standin: run.standin, item: run.item, model: run.model, repeat: run.repeat, phase: run.phase, setting: run.setting }
  const score = { value: Math.round((passed / 3) * 1e4) / 1e4, unit: 'share', tool: 'pair/judge.sh', tool_version: '1' }
  fs.appendFileSync(path.join(dir, 'runs.jsonl'), JSON.stringify({ id: run.id, recipe, experiment: trial, metrics: { score } }) + '\n')
}

// Rewrites a trial's plan.json through the given change.
function replan(dir, change) {
  const file = path.join(dir, 'plan.json')
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
  change(plan)
  fs.writeFileSync(file, JSON.stringify(plan, null, 2) + '\n')
}

test('R4 read prints the confirmation line when confirm rows exist', () => {
  // The main runs predict setting 4 (numbered) beats setting 1 (plain) by a third.
  // Confirmation scores the way the main runs did: setting 4 gets 2/3 then 1 by repeat, setting 1
  // gets 1/3 then 2/3. With 1-sum on mid set aside, 6 runs each side: means 5/6 and 1/2, diff
  // +33. Each side sits 1/6 either side of its mean: variance 6 x (1/6)^2 / 5 = 1/30, noise =
  // 2 x sqrt(1/30/6 x 2) = 2 x sqrt(1/90) = 0.211, so 21. Same direction, over the bar and the
  // noise: holds.
  const dir = scoredDir()
  addConfirm(dir, (run) => (run.setting === 4 ? run.repeat + 1 : run.repeat))
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines.slice(0, -1), SCORED_LINES)
  assert.equal(r.lines.at(-1), 'confirmation: setting 4 against setting 1: +33 points, noise +/-21: holds')
  const c = JSON.parse(run(['read', dir, '--json']).stdout).confirmation
  assert.deepEqual([c.setting, c.n_a, c.n_b, c.holds], [4, 6, 6, true])

  // Turned the other way round, the confirmation contradicts the main runs and does not hold.
  const flipped = scoredDir()
  addConfirm(flipped, (run) => (run.setting === 4 ? run.repeat : run.repeat + 1))
  const f = run(['read', flipped])
  assert.equal(f.status, 0, f.stdout + f.stderr)
  assert.equal(f.lines.at(-1), 'confirmation: setting 4 against setting 1: -33 points, noise +/-21: does not hold')
})

const STALE = '; plan.json changed after runs were judged, so no ranking\n'

// Runs read expecting it to refuse over one recipe difference: exit 1 and the one line on stdout,
// and --json naming the same run, key and values.
function mismatched(dir, mismatch) {
  const r = run(['read', dir])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(r.stdout, 'run ' + mismatch.run + ': recorded ' + mismatch.key + ' ' + mismatch.recorded + ' but plan.json has ' + mismatch.planned + STALE)
  assert.equal(r.stderr, '')
  const j = run(['read', dir, '--json'])
  assert.equal(j.status, 1, j.stdout + j.stderr)
  assert.deepEqual(JSON.parse(j.stdout), { mismatch })
}

test('R5 read refuses to rank when a recorded recipe or experiment differs from plan.json', () => {
  // Reversing wording's levels and replanning swaps every run's wording while the ledger keeps
  // what was really built. Ranking that would credit plain's scores to numbered.
  const reversed = scoredDir()
  replan(reversed, (plan) => {
    plan.factors[0].levels.reverse()
    const flip = (l) => ({ ...l, wording: l.wording === 'plain' ? 'numbered' : 'plain' })
    for (const s of plan.settings) s.levels = flip(s.levels)
    for (const r of plan.runs) r.levels = flip(r.levels)
  })
  mismatched(reversed, { run: 'p-1-pair-1-sum-small-1', key: 'wording', recorded: 'plain', planned: 'numbered' })

  // A trial renamed after its runs were judged.
  const renamed = scoredDir()
  replan(renamed, (plan) => { plan.trial = 'rescored' })
  mismatched(renamed, { run: 'p-1-pair-1-sum-small-1', key: 'experiment', recorded: 'scored', planned: 'rescored' })

  // One main run moved to another model, with another main run missing as well: the difference is
  // reported first, in place of the missing line.
  const moved = scoredDir()
  replan(moved, (plan) => { plan.runs.find((r) => r.id === 'm-3-pair-2-max-mid-2').model = 'small' })
  dropRows(moved, /^m-4-pair-2-max-small-1$/)
  mismatched(moved, { run: 'm-3-pair-2-max-mid-2', key: 'model', recorded: 'mid', planned: 'small' })
})

test('R6 read calls a confirmation incomplete while any planned confirm run is unscored', () => {
  // Only one confirm run on each side is scored: 1 against 2/3 would read +33 and holds, on 2 of
  // the 16 runs the plan asked for.
  const dir = scoredDir()
  addConfirm(dir, (run) => (run.setting === 4 ? run.repeat + 1 : run.repeat))
  dropRows(dir, /^c-(?!4-pair-2-max-small-2$|1-pair-2-max-small-2$)/)
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines.slice(0, -1), SCORED_LINES)
  assert.equal(r.lines.at(-1), 'confirmation: incomplete, 2 of 16 confirm runs scored')
  const j = run(['read', dir, '--json'])
  assert.equal(j.status, 0, j.stderr)
  assert.deepEqual(JSON.parse(j.stdout).confirmation, { complete: false, scored: 2, planned: 16 })
})

const thinDir = () => path.join(fixtures(), 'trials', 'thin')
const thinRun = (id, setting, repeat) => ({ id, phase: 'main', setting, levels: { wording: setting === 1 ? 'plain' : 'numbered' }, standin: 'pair', item: '2-max', model: 'small', repeat })

test('R7 read prints no noise and makes no holds call when a side has fewer than two runs', () => {
  // The thin fixture has one main run and one confirm run per setting: numbered scores 3/3 and
  // plain 1/3, so +67 both times, but one run a side says nothing about run-to-run noise.
  const dir = thinDir()
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(r.lines, [
    'factor wording: +67 points, noise n/a (1 against 1 runs) | small +67, pair +67 | too few runs to estimate noise',
    'setting 1 1: mean 33%, worst 33% at pair/small',
    'setting 2 2: mean 100%, worst 100% at pair/small',
    'confirmation: setting 2 against setting 1: +67 points, noise n/a: too few runs to estimate noise',
  ])
  const out = JSON.parse(run(['read', dir, '--json']).stdout)
  assert.deepEqual([out.factors[0].noise, out.factors[0].call], [null, 'too few runs to estimate noise'])
  assert.deepEqual([out.confirmation.noise, out.confirmation.holds], [null, false])

  // A second plain run still leaves numbered with one: no noise yet.
  replan(dir, (plan) => plan.runs.splice(1, 0, thinRun('m-1-pair-2-max-small-2', 1, 2)))
  recordRow(dir, 'thin', thinRun('m-1-pair-2-max-small-2', 1, 2), 1)
  assert.equal(run(['read', dir]).lines[0], 'factor wording: +67 points, noise n/a (1 against 2 runs) | small +67, pair +67 | too few runs to estimate noise')
  // Two runs a side give a real estimate, even one of zero.
  replan(dir, (plan) => plan.runs.splice(3, 0, thinRun('m-2-pair-2-max-small-2', 2, 2)))
  recordRow(dir, 'thin', thinRun('m-2-pair-2-max-small-2', 2, 2), 3)
  assert.equal(run(['read', dir]).lines[0], 'factor wording: +67 points, noise +/-0 (2 against 2 runs) | small +67, pair +67 | holds')

  // A difference under the bar is below the bar however few the runs.
  const flat = thinDir()
  rescore(flat, (rc) => (rc.phase === 'main' ? 1 : undefined))
  assert.equal(run(['read', flat]).lines[0], 'factor wording: +0 points, noise n/a (1 against 1 runs) | small +0, pair +0 | below the bar')
})

// ---- the whole loop ----

test('E1 plan, approve, build and judge every planned run, then read ranks', () => {
  const dir = fixtures()
  const trial = path.join(dir, 'trials', 'demo', 'trial.md')
  const trialDir = path.dirname(trial)
  const planned = run(['plan', trial])
  assert.equal(planned.status, 0, planned.stdout + planned.stderr)
  assert.ok(planned.lines.includes("not approved: record the operator's yes in trial.md (cost.approved_runs, cost.approved_at) before any run"))
  // The operator says yes to the 44 runs the plan priced.
  setKey(trial, 'cost', '{ tokens_per_run: 90000, approved_runs: 44, approved_at: 2026-12-06T15:00:00Z }')
  const plan = readPlan(trial)
  assert.equal(plan.runs.length, 36)
  writeCheck(dir, trialDir)
  // Runs with one-per-sentence steps get the item's reference answer, the rest stay as built.
  for (const r of plan.runs) {
    const careful = r.levels.steps_style === 'one-per-sentence'
    const build = buildPair(dir, careful ? { item: r.item, side: 'reference' } : null)
    const j = run(['judge', trialDir, r.id, build, '--tokens', '90000'])
    assert.equal(j.status, 0, r.id + ': ' + j.stdout + j.stderr)
    assert.equal(j.stdout, 'recorded ' + r.id + ': score ' + (careful ? 3 : 0) + '/3\n')
    fs.rmSync(build, { recursive: true, force: true })
  }
  const lint = spawnSync(process.execPath, [LEDGER, 'lint', path.join(trialDir, 'runs.jsonl')], { encoding: 'utf8' })
  assert.equal(lint.stdout, 'ok: 36 rows, 1 experiments\n')
  const r = run(['read', trialDir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(!r.stdout.includes('no ranking'))
  // Every main run with careful steps scored 1 and every other scored 0: +100 points, no noise.
  assert.equal(r.lines[0], 'factor steps_style: +100 points, noise +/-0 (16 against 16 runs) | small +100, mid +100, pair +100 | holds')
  assert.equal(r.lines.filter((l) => l.startsWith('factor ')).length, 4)
  assert.equal(r.lines.filter((l) => l.startsWith('setting ')).length, 8)
})

// ---- input guards ----

// Runs plan on a trial expecting a refusal: exit 1, one line on stderr matching the pattern, and
// no plan.json left behind.
function planRefused(trial, expected, opts) {
  fs.rmSync(path.join(path.dirname(trial), 'plan.json'), { force: true })
  const r = run(['plan', trial], opts)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.equal(r.stdout, '')
  assert.equal(r.stderr.trimEnd().split('\n').length, 1, r.stderr)
  if (typeof expected === 'string') assert.equal(r.stderr, 'brigade-trial: ' + expected + '\n')
  else assert.match(r.stderr, expected)
  assert.ok(!fs.existsSync(path.join(path.dirname(trial), 'plan.json')), 'a refused plan must not write plan.json')
  return r
}

// Takes one top-level frontmatter entry out of a trial.
function dropKey(file, key) {
  const text = fs.readFileSync(file, 'utf8')
  const next = text.replace(new RegExp('^' + key + ':.*\\n', 'm'), '')
  assert.notEqual(next, text, 'could not drop ' + key)
  fs.writeFileSync(file, next)
}

test('G1 plan refuses a declared layout or columns that differ from what the factors need', () => {
  const trial = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  setKey(trial, 'layout', 'full')
  planRefused(trial, 'layout: trial.md declares full with columns [1,2,4,7] but these factors need L8 with columns [1,2,4,7]; set both in trial.md')
  setKey(trial, 'layout', 'L8')
  setKey(trial, 'columns', '[1, 2, 4, 3]')
  planRefused(trial, 'layout: trial.md declares L8 with columns [1,2,4,3] but these factors need L8 with columns [1,2,4,7]; set both in trial.md')
  dropKey(trial, 'columns')
  planRefused(trial, 'layout: trial.md declares L8 with columns [] but these factors need L8 with columns [1,2,4,7]; set both in trial.md')
  // A full trial may leave columns out, since missing counts as none.
  const full = path.join(fixtures(), 'trials', 'one-factor', 'trial.md')
  dropKey(full, 'columns')
  assert.equal(run(['plan', full]).status, 0)
  setKey(full, 'layout', 'L8')
  planRefused(full, 'layout: trial.md declares L8 with columns [] but these factors need full with columns []; set both in trial.md')
})

test('G2 plan refuses a factor id that a run detail uses, and a factor id given twice', () => {
  const trial = path.join(fixtures(), 'trials', 'one-factor', 'trial.md')
  for (const id of ['standin', 'item', 'model', 'repeat', 'phase', 'setting']) {
    setKey(trial, 'factors', '[{ id: ' + id + ', levels: [a, b] }]')
    planRefused(trial, 'factor id "' + id + '" is reserved for run details; rename it')
  }
  setKey(trial, 'factors', '[{ id: tone, levels: [calm, urgent] }, { id: tone, levels: [short, long] }]')
  planRefused(trial, 'factor id "tone" appears twice')
})

test('G3 plan refuses a model listed twice', () => {
  const trial = path.join(fixtures(), 'trials', 'one-factor', 'trial.md')
  setKey(trial, 'models', '[mid, small, mid]')
  planRefused(trial, 'model "mid" is listed twice')
})

test('G4 plan refuses a trial name the run ledger cannot take as an experiment id', () => {
  const trial = path.join(fixtures(), 'trials', 'one-factor', 'trial.md')
  for (const name of ['"one factor"', '-one', '.one', 'one/factor']) {
    setKey(trial, 'trial', name)
    const shown = name.replace(/"/g, '')
    planRefused(trial, 'trial name "' + shown + '" cannot be a ledger experiment id; use letters, digits, dots, dashes and underscores, starting with a letter or digit')
  }
  setKey(trial, 'trial', 'One_factor.v2-b')
  assert.equal(run(['plan', trial]).status, 0)
})

test('G5 plan refuses two runs that would share an id', () => {
  const dir = fixtures()
  const trial = path.join(dir, 'trials', 'one-factor', 'trial.md')
  // Stand-in pair item 1-sum and stand-in pair-1 item sum both join to pair-1-sum.
  const other = path.join(dir, 'standins', 'pair-1')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'standin.md'), '---\ndoc: standin\nschema: 1\nid: pair-1\nitems: [sum]\n---\n')
  setKey(trial, 'standins', '[{ id: pair, path: ../../standins/pair }, { id: pair-1, path: ../../standins/pair-1 }]')
  planRefused(trial, 'run id p-1-pair-1-sum-mid-1 appears twice; rename a model, stand-in or item so every run id is unique')
})

test('G6 plan and judge find the stand-ins the plugin ships from any folder, and say where they looked', () => {
  const { dir, trial, trialDir } = plannedOneFactor()
  const elsewhere = tempDir()
  // queue-on-disk ships with the plugin, so a project with no evals/standins of its own still finds it.
  setKey(trial, 'standins', '[queue-on-disk]')
  const r = run(['plan', trial], { cwd: elsewhere })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.ok(r.lines.includes('conditions: 1 stand-ins (2 items) x 1 models'), r.stdout)
  assert.equal(readPlan(trial).runs[0].id, 'p-1-queue-on-disk-1-retry-budget-mid-1')
  // A stand-in found nowhere names every place it was looked for, in order.
  const shipped = path.join(ROOT, 'evals', 'standins', 'nowhere')
  const extra = tempDir()
  setKey(trial, 'standins', '[{ id: nowhere, path: ../gone }]')
  planRefused(trial, /^brigade-trial: stand-in nowhere not found \(looked in: (.+)\)\n$/, { cwd: elsewhere })
  const both = run(['plan', trial, '--standins', extra], { cwd: elsewhere })
  assert.equal(both.status, 1, both.stdout + both.stderr)
  const tried = both.stderr.match(/\(looked in: (.+)\)\n$/)[1].split(', ')
  assert.deepEqual(tried.map((p) => path.basename(p)), ['gone', 'nowhere', 'nowhere', 'nowhere'])
  assert.equal(tried[0], path.join(dir, 'trials', 'gone'))
  assert.equal(tried[1], path.join(extra, 'nowhere'))
  assert.match(tried[2], /evals\/standins\/nowhere$/)
  assert.equal(tried[3], shipped)
  // judge looks the same way: once pair's folder is gone from trial.md, no copy of pair is found.
  setKey(trial, 'standins', '[{ id: pair, path: ../../standins/pair }]')
  assert.equal(run(['plan', trial]).status, 0)
  writeCheck(dir, trialDir)
  setKey(trial, 'standins', '[{ id: pair, path: ../gone }]')
  const build = buildPair(dir, { item: '1-sum', side: 'reference' })
  const j = run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build], { cwd: elsewhere })
  assert.equal(j.status, 1, j.stdout + j.stderr)
  assert.equal(j.stderr.trimEnd().split('\n').length, 1, j.stderr)
  assert.match(j.stderr, /^brigade-trial: stand-in pair not found \(looked in: .*trials\/gone, .*evals\/standins\/pair, .*evals\/standins\/pair\)\n$/)
  assert.deepEqual(readRows(trialDir), [])
})

test('G7 check fails an item whose builds report different totals, whatever the counts say', () => {
  const dir = fixtures()
  const pair = path.join(dir, 'standins', 'pair')
  // A judge that runs twice the checks on the reference answer of 1-sum: 6/6 against 0/3 and 1/3.
  fs.writeFileSync(path.join(pair, 'judge.sh'), [
    '#!/bin/sh',
    'here=$(cd "$(dirname "$0")" && pwd)',
    'if [ "$1" = 1-sum ] && cmp -s "$2/calc.mjs" "$here/items/1-sum/reference/calc.mjs"; then',
    '  echo "1-sum valid=1 passed=6 total=6"',
    '  exit 0',
    'fi',
    'exec node "$here/judge.mjs" "$here/items/$1/hidden/cases.json" "$1" "$2"',
  ].join('\n') + '\n')
  const r = run(['check', pair])
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.deepEqual(r.lines, [
    'FAIL pair/1-sum   totals differ (base 3, reference 6, weak 3): the judge must run the same checks on every build',
    'ok   pair/2-max   base 0/3, reference 3/3, weak 2/3',
  ])
  const j = JSON.parse(run(['check', pair, '--json']).stdout)
  assert.equal(j[0].ok, false)
  assert.deepEqual(j[0].reference, { valid: 1, passed: 6, total: 6 })
})

test('G8 judge refuses a run whose stand-in item has no passing line in check.txt', () => {
  const { dir, trialDir } = plannedOneFactor({ check: false })
  const build = buildPair(dir, { item: '1-sum', side: 'reference' })
  const checkFile = path.join(trialDir, 'check.txt')
  const refused = (expected) => {
    const r = run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build])
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.equal(r.stdout, '')
    assert.equal(r.stderr.trimEnd().split('\n').length, 1, r.stderr)
    if (typeof expected === 'string') assert.equal(r.stderr, 'brigade-trial: ' + expected + '\n')
    else assert.match(r.stderr, expected)
    assert.deepEqual(readRows(trialDir), [])
  }
  refused('no check.txt beside trial.md; run brigade-trial check <stand-in folders> --out ' + checkFile + ' first')
  writeCheck(dir, trialDir)
  const good = fs.readFileSync(checkFile, 'utf8')
  const notPassing = 'check.txt does not show pair/1-sum passing; rerun brigade-trial check before judging'
  // Only the other item passed.
  fs.writeFileSync(checkFile, good.split('\n').filter((l) => !l.includes('pair/1-sum')).join('\n'))
  refused(notPassing)
  // A line for a stand-in whose name only starts or ends the same way does not count.
  fs.writeFileSync(checkFile, good.replace(/pair\/1-sum/, 'pairs/1-sum'))
  refused(notPassing)
  fs.writeFileSync(checkFile, good.replace(/pair\/1-sum/, 'pair/1-sum-old'))
  refused(notPassing)
  // Any FAIL line in the file stops every run, even one whose own item passed.
  fs.writeFileSync(checkFile, good + 'FAIL tiny/3-free   base 3/3: the untouched stand-in already scores full marks\n')
  refused(notPassing)
  fs.writeFileSync(checkFile, good)
  const ok = run(['judge', trialDir, 'm-1-pair-1-sum-mid-1', build])
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.equal(readRows(trialDir).length, 1)
})

// ---- verdict integrity ----

// Runs a command expecting a refusal: exit 1, nothing on stdout and exactly the given line on
// stderr.
function refusedWith(args, line) {
  const r = run(args)
  assert.equal(r.status, 1, args.join(' ') + ': ' + r.stdout + r.stderr)
  assert.equal(r.stdout, '')
  assert.equal(r.stderr, 'brigade-trial: ' + line + '\n')
  return r
}

test('I1 plan refuses a replan that would drop recorded runs, and confirm_setting never does', () => {
  // The scored trial has all 36 runs recorded with two repeats. Planning it again as it stands
  // keeps every recorded run.
  const dir = scoredDir()
  const trial = path.join(dir, 'trial.md')
  const planFile = path.join(dir, 'plan.json')
  assert.equal(run(['plan', trial]).status, 0)
  const kept = fs.readFileSync(planFile, 'utf8')
  // Dropping to one repeat would take the 16 repeat-2 main runs out of the plan, and read would
  // never see their scores again.
  setKey(trial, 'repeats', '1')
  refusedWith(['plan', trial], 'plan would drop 16 recorded runs (first: m-1-pair-1-sum-small-2); keep the factors, levels, stand-ins, models and repeats the recorded runs used')
  assert.equal(fs.readFileSync(planFile, 'utf8'), kept, 'a refused plan must leave plan.json alone')
  // Another model drops every main run but none of the pilot runs, which stay on small.
  setKey(trial, 'repeats', '2')
  setKey(trial, 'models', '[small, large]')
  refusedWith(['plan', trial], 'plan would drop 16 recorded runs (first: m-1-pair-1-sum-mid-1); keep the factors, levels, stand-ins, models and repeats the recorded runs used')
  assert.equal(fs.readFileSync(planFile, 'utf8'), kept)

  // Naming the confirm setting only adds confirm runs, so it never drops a recorded one.
  const demo = path.join(fixtures(), 'trials', 'demo', 'trial.md')
  const demoDir = path.dirname(demo)
  assert.equal(run(['plan', demo]).status, 0)
  for (const r of readPlan(demo).runs.slice(0, 6)) recordRow(demoDir, 'packet-wording', r, 2)
  setKey(demo, 'confirm_setting', '6')
  const confirmed = run(['plan', demo])
  assert.equal(confirmed.status, 0, confirmed.stdout + confirmed.stderr)
  assert.equal(readPlan(demo).runs.filter((x) => x.phase === 'confirm').length, 8)
})

test('I2 read refuses to rank when a recorded run is missing from plan.json', () => {
  // plan.json rewritten for one repeat by hand: the 16 scored repeat-2 main runs fall out, the
  // 16 left are all scored, and a ranking from them would silently ignore half the evidence.
  const dir = scoredDir()
  replan(dir, (plan) => {
    plan.runs = plan.runs.filter((r) => r.phase !== 'main' || r.repeat === 1)
    // A recipe difference and a missing main run as well: the dropped run is reported first.
    plan.runs.find((r) => r.id === 'p-1-pair-1-sum-small-1').model = 'mid'
  })
  dropRows(dir, /^m-4-pair-2-max-mid-1$/)
  const line = 'run m-1-pair-1-sum-small-2 is recorded in runs.jsonl but missing from plan.json; plan.json changed after runs were judged, so no ranking'
  refusedWith(['read', dir], line)
  const j = run(['read', dir, '--json'])
  assert.equal(j.status, 1, j.stdout + j.stderr)
  assert.deepEqual(JSON.parse(j.stdout), { mismatch: { run: 'm-1-pair-1-sum-small-2', key: 'id', recorded: 'm-1-pair-1-sum-small-2', planned: null } })
  assert.equal(j.stderr, 'brigade-trial: ' + line + '\n')
})

test('I3 a confirmation holds only for a setting that beat setting 1 in the main runs and again here', () => {
  // Numbered wording now does worse in the main runs: setting 4 means 1/2 against setting 1's
  // 5/6, so the main runs predict -33. The confirmation agrees, -33 with noise 21 as in R4, but a
  // setting that loses twice is no improvement and must not hold.
  const dir = scoredDir()
  rescore(dir, (rc) => (rc.item === '1-sum' && rc.model === 'mid' ? 3 : rc.wording === 'numbered' ? rc.repeat : rc.repeat + 1))
  addConfirm(dir, (run) => (run.setting === 4 ? run.repeat : run.repeat + 1))
  const r = run(['read', dir])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.lines.at(-1), 'confirmation: setting 4 against setting 1: -33 points, noise +/-21: does not hold (setting 4 did not beat setting 1 in the main runs)')
  const c = JSON.parse(run(['read', dir, '--json']).stdout).confirmation
  assert.deepEqual(Object.keys(c), ['setting', 'diff', 'noise', 'n_a', 'n_b', 'predicted', 'holds'])
  assert.deepEqual([c.setting, c.diff, c.predicted, c.holds], [4, -0.3333, -0.3333, false])

  // A confirmation that comes out ahead still does not hold when the main runs had it losing.
  const turned = scoredDir()
  rescore(turned, (rc) => (rc.item === '1-sum' && rc.model === 'mid' ? 3 : rc.wording === 'numbered' ? rc.repeat : rc.repeat + 1))
  addConfirm(turned, (run) => (run.setting === 4 ? run.repeat + 1 : run.repeat))
  assert.equal(run(['read', turned]).lines.at(-1), 'confirmation: setting 4 against setting 1: +33 points, noise +/-21: does not hold (setting 4 did not beat setting 1 in the main runs)')

  // With one run a side and a setting that lost in the main runs, the loss is the reason given,
  // not the missing noise estimate.
  const thin = thinDir()
  rescore(thin, (rc) => (rc.phase === 'main' ? (rc.wording === 'numbered' ? 1 : 3) : undefined))
  const t = run(['read', thin])
  assert.equal(t.status, 0, t.stdout + t.stderr)
  assert.equal(t.lines.at(-1), 'confirmation: setting 2 against setting 1: +67 points, noise n/a: does not hold (setting 2 did not beat setting 1 in the main runs)')
  assert.equal(JSON.parse(run(['read', thin, '--json']).stdout).confirmation.holds, false)
})

// The demo trial with two repeats: 84 runs, over the 60-run cap. plan says so and exits 1, but
// still writes plan.json, so the operator can see what it holds.
function overCapDemo(cost) {
  const dir = fixtures()
  const trial = path.join(dir, 'trials', 'demo', 'trial.md')
  setKey(trial, 'repeats', '2')
  setKey(trial, 'cost', cost)
  assert.equal(run(['plan', trial]).status, 1)
  assert.equal(readPlan(trial).runs.length, 68)
  return { dir, trial, trialDir: path.dirname(trial) }
}
const OVER_CAP = 'plan.json holds 84 runs, over the 60-run cap with no cost.cap_reason; give the reason in trial.md or split the trial'

test('I4 judge refuses a plan.json over the 60-run cap when trial.md gives no cost.cap_reason', () => {
  const { dir, trial, trialDir } = overCapDemo('{ tokens_per_run: 90000, approved_runs: 84, approved_at: 2026-12-06T15:00:00Z }')
  writeCheck(dir, trialDir)
  const build = buildPair(dir, { item: '1-sum', side: 'reference' })
  refusedWith(['judge', trialDir, 'm-1-pair-1-sum-small-1', build], OVER_CAP)
  assert.deepEqual(readRows(trialDir), [])
  // Once trial.md gives the reason, the same plan.json can be judged.
  setKey(trial, 'cost', '{ tokens_per_run: 90000, cap_reason: "two repeats to see the noise", approved_runs: 84, approved_at: 2026-12-06T15:00:00Z }')
  const ok = run(['judge', trialDir, 'm-1-pair-1-sum-small-1', build])
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.equal(readRows(trialDir).length, 1)
})

test('I5 todo lists the planned runs still to build, cut off at the approval left', () => {
  const { dir, trial, trialDir } = plannedOneFactor()
  const ids = readPlan(trial).runs.map((x) => x.id)
  const fresh = run(['todo', trialDir])
  assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr)
  assert.deepEqual(fresh.lines, [...ids, '8 to build, 8 approved runs left'])

  // Two runs recorded and five approved: three approved runs left for the six still to build.
  const plan = readPlan(trial)
  recordRow(trialDir, 'one-factor', plan.runs[0], 3)
  recordRow(trialDir, 'one-factor', plan.runs[5], 3)
  setKey(trial, 'cost', '{ tokens_per_run: 90000, approved_runs: 5, approved_at: 2026-12-06T14:20:00Z }')
  const cut = run(['todo', trialDir])
  assert.equal(cut.status, 0, cut.stdout + cut.stderr)
  assert.deepEqual(cut.lines, [ids[1], ids[2], ids[3], '3 to build, 3 approved runs left; 3 more need approval'])
  const j = run(['todo', trialDir, '--json'])
  assert.equal(j.status, 0, j.stderr)
  assert.deepEqual(JSON.parse(j.stdout), { todo: [ids[1], ids[2], ids[3]], remaining: 3, unapproved: 3 })
  // A line that does not parse still uses up an approved run, as judge counts it.
  fs.appendFileSync(path.join(trialDir, 'runs.jsonl'), 'not json\n')
  assert.deepEqual(run(['todo', trialDir]).lines, [ids[1], ids[2], '2 to build, 2 approved runs left; 4 more need approval'])

  // todo refuses where judge would: no plan, no approval, or over the cap with no reason.
  refusedWith(['todo', path.join(dir, 'trials', 'demo')], 'no plan.json in ' + path.join(dir, 'trials', 'demo') + ': run brigade-trial plan first')
  setKey(trial, 'cost', '{ tokens_per_run: 90000 }')
  refusedWith(['todo', trialDir], "trial.md has no cost.approved_runs: record the operator's yes before any run")
  const over = overCapDemo('{ tokens_per_run: 90000, approved_runs: 84, approved_at: 2026-12-06T15:00:00Z }')
  refusedWith(['todo', over.trialDir], OVER_CAP)

  // It is in the usage, and without a trial folder it is a usage error.
  assert.match(run(['--help']).stdout, /^       brigade-trial todo  <trial dir> \[--json\]$/m)
  const bare = run(['todo'])
  assert.equal(bare.status, 2, bare.stdout + bare.stderr)
  assert.match(bare.stderr, /usage: brigade-trial check/)
})
