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
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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
  // --standins names another folder; without it, a working folder with no evals/standins fails.
  const elsewhere = tempDir()
  assert.equal(run(['plan', trial, '--standins', path.join(dir, 'evals', 'standins')], { cwd: elsewhere }).status, 1)
  const missing = run(['plan', trial], { cwd: elsewhere })
  assert.equal(missing.status, 2)
  assert.match(missing.stderr, /broken stand-in: stand-in many: cannot read/)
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
  for (const args of [[], ['judge'], ['check'], ['plan'], ['check', FIXTURES, '--bogus'], ['check', FIXTURES, '--out']]) {
    const r = run(args)
    assert.equal(r.status, 2, args.join(' ') + ': ' + r.stdout + r.stderr)
    assert.match(r.stderr, /usage: brigade-trial check/)
  }
})
