// Tests for the design trial and stand-in types in brigade-validate. Each rule gets a passing and
// a failing fixture, written to a throwaway folder and checked by the real script:
//   T1  the trial frontmatter from SCHEMAS.md passes with all eight sections, and a bad enum fails
//   T2  the layout and columns are the ones the factors need, and factors that fit no layout fail
//   T3  a trial with a verdict needs check.txt, approved runs, and no more runs than approved
//   T4  keep needs three discriminating stand-ins and every property kept twice
//   T5  the stand-in frontmatter passes, and a bad score or an empty list fails
//   T6  every stand-in item has task.md, hidden/, reference/ and weak/
//   T7  nothing in a stand-in folder looks like a plugin eval case
//   T8  a dish folder scan checks trials/<name>/trial.md
//   T9  check.txt shows no failed check and a passing line for every stand-in
//   T10 keep needs plan.json, every planned main run scored, and a confirmation that held
//   T11 a dish folder holding only trials/ is still checked
//   T12 a copy of the validator without lib/arrays.mjs says it cannot check the layout
//   T13 a stand-in listed twice is refused and counts once toward the keep rules
//   T14 a full-layout keep needs a factor whose improvement brigade-trial read says holds
//   T15 an array-layout keep needs a confirmation that brigade-trial read says holds
//   T16 a keep that brigade-trial read refuses to rank, or that read cannot be run for, fails
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const TRIAL = path.join(ROOT, 'scripts', 'brigade-trial')
const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-trial-'))
  scratch.push(dir)
  return dir
}

// Runs the validator on one path and returns the parsed --json output. script picks another copy
// of the validator, for the tests that take its neighbours away.
function validate(target, cwd, script = VALIDATE) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: cwd, BRIGADE_HOME: cwd }
  for (const k of ['CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
  const r = spawnSync(process.execPath, [script, target, '--json'], { encoding: 'utf8', env, cwd })
  assert.ok(r.stdout.trim().startsWith('{'), `no JSON from brigade-validate:\n${r.stdout}${r.stderr}`)
  return JSON.parse(r.stdout)
}

// The trial example from the packet and SCHEMAS.md, verdict and all.
const TRIAL_FM = `doc: trial
schema: 1
dish: sample
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
trial: override-fragments          # kebab-case; also the folder name and the ledger's experiment id
kind: interface                    # interface | prompt | process
design: "A station override names only the fields it changes"
design_ref: skills/brigade/STATIONS.md
fails_when: "A station has to restate a field it does not change"
properties:
  - { id: partial-change, text: "one station changes one field of one kind" }
  - { id: human-step, text: "the work ends in a step a person performs" }
factors:                           # level 1 is always today's behaviour
  - { id: set-shape, levels: [whole-kind, fragment] }
layout: full                       # full | L4 | L8 | L9
columns: []                        # array column for each factor, in order; empty for full
standins:
  - { id: light-show, keeps: [partial-change, human-step], drops: [storage], discriminates: yes }
  - { id: home-plan, keeps: [partial-change, human-step], drops: [storage], discriminates: yes }
  - { id: clip-render, keeps: [partial-change], drops: [human-step], discriminates: yes }
models: [mid]
repeats: 1
judging: mechanical                # mechanical | compared
min_effect: 0.15
cost: { planned_runs: 6, tokens_per_run: 90000, approved_runs: 6, approved_at: 2026-12-06T14:20:00Z }
verdict: revise                    # pending | keep | revise | drop
confirmation: pending              # pending | held | broke | not_needed
sources: [trials/override-fragments/runs.jsonl, trials/override-fragments/check.txt]`

const TRIAL_BODY = ['## Design under trial', '## Stand-ins', '## Layout and cost', '## Results', '## Strain',
  '## Changed as a result', '## Still open', '## Verdict'].map((s) => `${s}\n\nSample.\n`).join('\n')

// Swaps whole frontmatter entries: each key in changes replaces the line that starts with "key:"
// and any indented lines under it. A key set to null drops the entry.
function withFields(fm, changes) {
  let out = fm + '\n'
  for (const [key, value] of Object.entries(changes)) {
    const line = new RegExp(`^${key}:.*\\n(?:  .*\\n)*`, 'm')
    assert.match(out, line, `the fixture has no ${key} line`)
    out = out.replace(line, value === null ? '' : `${key}: ${value}\n`)
  }
  return out.replace(/\n$/, '')
}

// Writes trials/<name>/trial.md in a fresh dish with optional files beside it. extra is added to
// the end of the frontmatter, for keys the fixture does not have.
function writeTrial(changes = {}, beside = {}, extra = '') {
  const repo = tempDir()
  const dir = path.join(repo, '.brigade', 'dishes', 'sample', 'trials', 'override-fragments')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'trial.md')
  fs.writeFileSync(file, `---\n${withFields(TRIAL_FM, changes)}${extra}\n---\n\n${TRIAL_BODY}`)
  for (const [name, text] of Object.entries(beside)) fs.writeFileSync(path.join(dir, name), text)
  return { repo, file }
}

function trialResult(changes, beside) {
  const { repo, file } = writeTrial(changes, beside)
  const out = validate(file, repo)
  assert.equal(out.results.length, 1)
  return out.results[0]
}

const runRows = (...phases) => phases.map((phase) => JSON.stringify({ recipe: { phase } })).join('\n') + '\n'
// Rows the way brigade-trial judge records them: the run id, its phase, and a score.
const scoredRows = (...ids) => ids.map((id) => JSON.stringify({
  id, recipe: { phase: id.split('-')[0] }, metrics: { score: { value: 0.5, unit: 'share' } },
})).join('\n') + '\n'
// A plan.json holding one run per id; the phase is the id's first word.
const planJson = (...ids) => JSON.stringify({ trial: 'override-fragments', runs: ids.map((id) => ({ id, phase: id.split('-')[0] })) }, null, 2) + '\n'
// Three 2-level factors is the smallest set that layoutFor puts on L8, in columns 1, 2 and 4.
const L8 = { layout: 'L8', factors: '[{ id: a, levels: [x, y] }, { id: b, levels: [x, y] }, { id: c, levels: [x, y] }]', columns: '[1, 2, 4]' }
const KEEP = { verdict: 'keep', confirmation: 'held' }
// What brigade-trial check writes when every stand-in in TRIAL_FM passes.
const CHECK_OK = ['light-show', 'home-plan', 'clip-render']
  .map((id) => `ok   ${id}/1-item   base 0/3 (valid), reference 3/3 (valid), weak 1/3 (valid)`).join('\n') + '\n'
const RAN = { 'check.txt': CHECK_OK, 'runs.jsonl': runRows('pilot', 'main', 'main') }
// A bare-bones full-layout plan with every main run scored. It holds only ids and phases, which is
// enough for the run-count rules; brigade-trial read needs a real plan, so a keep on this alone fails.
const COUNTED = { 'check.txt': CHECK_OK, 'plan.json': planJson('main-1', 'main-2'), 'runs.jsonl': scoredRows('main-1', 'main-2') }
// The same for L8, with its one confirmation run scored too.
const COUNTED_L8 = { 'check.txt': CHECK_OK, 'plan.json': planJson('main-1', 'main-2', 'confirm-1'), 'runs.jsonl': scoredRows('main-1', 'main-2', 'confirm-1') }

const STANDIN_IDS = ['light-show', 'home-plan', 'clip-render']
// Plans a trial with the real brigade-trial plan, against stand-in folders that hold one item
// each, and returns the plan.json it wrote.
function planTrial(repo, file) {
  const standins = path.join(repo, 'standins')
  for (const id of STANDIN_IDS) {
    fs.mkdirSync(path.join(standins, id), { recursive: true })
    fs.writeFileSync(path.join(standins, id, 'standin.md'), `---\nid: ${id}\nitems: [1-item]\n---\n`)
  }
  const r = spawnSync(process.execPath, [TRIAL, 'plan', file, '--standins', standins], { encoding: 'utf8', cwd: repo })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  return JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'plan.json'), 'utf8'))
}

// A ledger row for every main and confirm run in a plan, written the way brigade-trial judge
// writes them, scored by score(run).
const ledgerRows = (plan, score) => plan.runs.filter((run) => run.phase !== 'pilot').map((run) => JSON.stringify({
  id: run.id,
  experiment: plan.trial,
  recipe: { ...run.levels, standin: run.standin, item: run.item, model: run.model, repeat: run.repeat, phase: run.phase, setting: run.setting },
  metrics: { score: { value: score(run), unit: 'share' } },
})).join('\n') + '\n'

// Writes a trial, plans it with brigade-trial, and records a score for every main and confirm run.
// rows can change the ledger text before it is written, and later swaps frontmatter entries in
// trial.md after planning, for a record that says something the plan did not.
function writeKept(changes, score, { extra = '', rows = (text) => text, later = null } = {}) {
  const { repo, file } = writeTrial(changes, { 'check.txt': CHECK_OK }, extra)
  const plan = planTrial(repo, file)
  fs.writeFileSync(path.join(path.dirname(file), 'runs.jsonl'), rows(ledgerRows(plan, score)))
  if (later) fs.writeFileSync(file, `---\n${withFields(TRIAL_FM, { ...changes, ...later })}${extra}\n---\n\n${TRIAL_BODY}`)
  return { repo, file }
}

function keptResult(changes, score, opts) {
  const { repo, file } = writeKept(changes, score, opts)
  return validate(file, repo).results[0]
}

// Each stand-in nudges its scores a little, so runs vary the way real ones do and read can
// estimate the noise.
const nudge = (run) => STANDIN_IDS.indexOf(run.standin) * 0.05
// On the full layout, setting 2 (the fragment level) scores lift above setting 1.
const fullScore = (lift) => (run) => 0.4 + nudge(run) + (run.setting === 2 ? lift : 0)
const GOOD_FULL = fullScore(0.4)
// On L8, level y of factor a lifts the main runs by 0.3 and the confirmation runs by confirmLift.
const l8Score = (confirmLift) => (run) => 0.4 + nudge(run) + (run.levels.a === 'y' ? (run.phase === 'confirm' ? confirmLift : 0.3) : 0)
const GOOD_L8 = l8Score(0.3)
// An L8 trial that confirms setting 8 (y on every factor) against setting 1. Its plan holds 36
// runs, 30 of them main or confirm, so the approval covers them all.
const L8_KEEP = { ...KEEP, ...L8, cost: '{ planned_runs: 36, tokens_per_run: 90000, approved_runs: 36, approved_at: 2026-12-06T14:20:00Z }' }
const CONFIRM_8 = { extra: '\nconfirm_setting: 8' }

test('T1 the SCHEMAS.md trial example passes with every section, and a bad enum fails', () => {
  const ran = trialResult({}, RAN)
  assert.equal(ran.doc, 'trial')
  assert.deepEqual(ran.problems, [])
  // A fresh declaration carries only the cost it can know before planning.
  const pending = trialResult({ verdict: 'pending', cost: '{ tokens_per_run: 90000 }' })
  assert.deepEqual(pending.problems, [])
  for (const [key, bad, allowed] of [['kind', 'widget', 'interface|prompt|process'], ['layout', 'L16', 'full|L4|L8|L9'],
    ['judging', 'vibes', 'mechanical|compared'], ['verdict', 'maybe', 'pending|keep|revise|drop'],
    ['confirmation', 'unsure', 'pending|held|broke|not_needed']]) {
    const r = trialResult({ [key]: bad }, RAN)
    assert.ok(r.problems.includes(`invalid trial ${key}: ${bad} (allowed: ${allowed})`), JSON.stringify(r.problems))
  }
  const noSection = writeTrial({ verdict: 'pending' })
  fs.writeFileSync(noSection.file, fs.readFileSync(noSection.file, 'utf8').replace('## Strain\n', ''))
  const missing = validate(noSection.file, noSection.repo).results[0]
  assert.ok(missing.problems.includes('trial missing "## Strain" section'), JSON.stringify(missing.problems))
  const noKey = trialResult({ verdict: 'pending', fails_when: null })
  assert.ok(noKey.problems.includes('missing trial key: fails_when'), JSON.stringify(noKey.problems))
})

test('T2 the layout and columns must be the ones the factors need', () => {
  assert.deepEqual(trialResult({ ...L8, verdict: 'pending' }).problems, [])
  // Too few columns, the right count in the wrong columns, and a full layout for three factors
  // all disagree with what layoutFor picks.
  const short = trialResult({ ...L8, verdict: 'pending', columns: '[1]' })
  assert.ok(short.problems.includes('layout: L8 with columns [1] does not match the factors, which need L8 with columns [1, 2, 4]'),
    JSON.stringify(short.problems))
  const moved = trialResult({ ...L8, verdict: 'pending', columns: '[1, 2, 3]' })
  assert.deepEqual(moved.problems, ['layout: L8 with columns [1, 2, 3] does not match the factors, which need L8 with columns [1, 2, 4]'])
  const full = trialResult({ ...L8, verdict: 'pending', layout: 'full', columns: '[]' })
  assert.deepEqual(full.problems, ['layout: full with columns [] does not match the factors, which need L8 with columns [1, 2, 4]'])
  // Two factors run every combination, so an array layout is refused for them.
  const twoOnL8 = trialResult({ verdict: 'pending', layout: 'L8', columns: '[1, 2]', factors: '[{ id: a, levels: [x, y] }, { id: b, levels: [x, y] }]' })
  assert.deepEqual(twoOnL8.problems, ['layout: L8 with columns [1, 2] does not match the factors, which need full with columns []'])
  // Factors no layout can hold report layoutFor's own words.
  const mixed = trialResult({ verdict: 'pending', factors: '[{ id: a, levels: [x, y] }, { id: b, levels: [x, y, z] }]' })
  assert.deepEqual(mixed.problems, ['factors: factors must all have the same number of levels, but this trial mixes 2-level and 3-level factors'])
  const lonely = trialResult({ verdict: 'pending', factors: '[{ id: a, levels: [x] }]' })
  assert.deepEqual(lonely.problems, ['factors: factor a has 1 levels; each factor needs 2 or 3'])
})

test('T3 a revised trial needs check.txt, approved runs, and no more runs than approved', () => {
  const noCheck = trialResult({}, { 'runs.jsonl': RAN['runs.jsonl'] })
  assert.ok(noCheck.problems.some((p) => p.includes('check.txt')), JSON.stringify(noCheck.problems))
  const notApproved = trialResult({ cost: '{ tokens_per_run: 90000 }' }, RAN)
  assert.ok(notApproved.problems.some((p) => p.includes('cost.approved_runs')), JSON.stringify(notApproved.problems))
  // Seven runs against six approved; a line that does not parse still counts, an empty one does not.
  const over = trialResult({}, { 'check.txt': CHECK_OK, 'runs.jsonl': runRows('main', 'main', 'main', 'main', 'main', 'main') + '\n{not json\n\n' })
  assert.ok(over.problems.includes('runs.jsonl holds 7 runs but only 6 were approved'), JSON.stringify(over.problems))
  const atLimit = trialResult({}, { 'check.txt': CHECK_OK, 'runs.jsonl': runRows('main', 'main', 'main', 'main', 'main') + '{not json\n\n' })
  assert.deepEqual(atLimit.problems, [])
  // A dropped design is held to the same evidence.
  assert.ok(trialResult({ verdict: 'drop' }, {}).problems.some((p) => p.includes('check.txt')))
})

test('T4 keep needs three discriminating stand-ins and each property kept twice', () => {
  assert.deepEqual(keptResult(KEEP, GOOD_FULL).problems, [])
  const two = keptResult({ ...KEEP, standins: '[{ id: light-show, keeps: [partial-change, human-step], discriminates: yes }, { id: home-plan, keeps: [partial-change, human-step], discriminates: yes }, { id: clip-render, keeps: [partial-change, human-step], discriminates: no }]' }, GOOD_FULL)
  assert.deepEqual(two.problems, ['keep needs at least three stand-ins that discriminate (found 2)'])
  const once = keptResult({ ...KEEP, standins: '[{ id: light-show, keeps: [partial-change, human-step], discriminates: yes }, { id: home-plan, keeps: [partial-change], discriminates: yes }, { id: clip-render, keeps: [partial-change], discriminates: yes }]' }, GOOD_FULL)
  assert.ok(once.problems.some((p) => p.includes('human-step') && p.includes('at least two stand-ins')), JSON.stringify(once.problems))
  assert.ok(!once.problems.some((p) => p.includes('partial-change')), JSON.stringify(once.problems))
  // A revise on L8 needs no plan, scores or confirmation; only keep does.
  assert.deepEqual(trialResult(L8, RAN).problems, [])
})

// The stand-in example from the packet and SCHEMAS.md.
const STANDIN_FM = `doc: standin
schema: 1
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
id: queue-on-disk
summary: "A job queue that keeps its state in one JSON file"
keeps:
  - "state on disk that two calls both change"
  - "a rule that only shows when two settings combine"
drops:
  - "network calls"
  - "more than four source files"
differs_on: "stateful library with persisted state"
score: graded                      # graded | pass_fail
items: [1-retry-budget, 2-resume-after-crash]`

// Writes a whole stand-in folder: standin.md, the two scripts, and every item's parts.
function writeStandin(fm = STANDIN_FM) {
  const repo = tempDir()
  const dir = path.join(repo, 'standins', 'queue-on-disk')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'standin.md'), `---\n${fm}\n---\n\n## What it is\n\nSample.\n\n## How it is judged\n\nSample.\n`)
  fs.writeFileSync(path.join(dir, 'build.sh'), '#!/bin/sh\nexit 0\n')
  fs.writeFileSync(path.join(dir, 'judge.sh'), '#!/bin/sh\nexit 0\n')
  for (const item of ['1-retry-budget', '2-resume-after-crash']) {
    const itemDir = path.join(dir, 'items', item)
    for (const sub of ['hidden', 'reference', 'weak']) fs.mkdirSync(path.join(itemDir, sub), { recursive: true })
    fs.writeFileSync(path.join(itemDir, 'task.md'), 'Sample task.\n')
    fs.writeFileSync(path.join(itemDir, 'hidden', 'expected.json'), '{}\n')
  }
  return { repo, dir, file: path.join(dir, 'standin.md') }
}

const standinResult = ({ repo, file }) => validate(file, repo).results[0]

test('T5 the SCHEMAS.md stand-in example passes, and a bad score or an empty list fails', () => {
  const good = standinResult(writeStandin())
  assert.equal(good.doc, 'standin')
  assert.deepEqual(good.problems, [])
  const badScore = standinResult(writeStandin(withFields(STANDIN_FM, { score: 'stars' })))
  assert.ok(badScore.problems.includes('invalid standin score: stars (allowed: graded|pass_fail)'), JSON.stringify(badScore.problems))
  const emptyDrops = standinResult(writeStandin(STANDIN_FM.replace(/^drops:\n(  - .*\n)+/m, 'drops: []\n')))
  assert.ok(emptyDrops.problems.includes('standin drops must be a non-empty list'), JSON.stringify(emptyDrops.problems))
  const noItems = standinResult(writeStandin(withFields(STANDIN_FM, { items: '[]' })))
  assert.ok(noItems.problems.includes('standin items must be a non-empty list'), JSON.stringify(noItems.problems))
})

test('T6 a stand-in item missing weak/ fails and names the item', () => {
  const standin = writeStandin()
  fs.rmSync(path.join(standin.dir, 'items', '2-resume-after-crash', 'weak'), { recursive: true })
  fs.rmSync(path.join(standin.dir, 'items', '2-resume-after-crash', 'task.md'))
  const r = standinResult(standin)
  assert.deepEqual(r.problems, ['standin item 2-resume-after-crash: items/2-resume-after-crash/ is missing task.md, weak/'])
  const gone = writeStandin()
  fs.rmSync(path.join(gone.dir, 'items', '1-retry-budget'), { recursive: true })
  assert.deepEqual(standinResult(gone).problems, ['standin item 1-retry-budget: items/1-retry-budget/ is missing'])
})

test('T7 a stand-in holding an eval-case name fails', () => {
  const prompt = writeStandin()
  fs.writeFileSync(path.join(prompt.dir, 'items', '1-retry-budget', 'prompt.md'), 'Sample.\n')
  assert.deepEqual(standinResult(prompt).problems,
    [`${path.join('items', '1-retry-budget', 'prompt.md')}: a plugin eval would read this as an eval case`])
  const others = writeStandin()
  fs.writeFileSync(path.join(others.dir, 'items', '1-retry-budget', 'reference', 'case.yaml'), 'x: 1\n')
  fs.mkdirSync(path.join(others.dir, 'items', '2-resume-after-crash', 'hidden', 'graders'))
  const r = standinResult(others)
  assert.equal(r.problems.length, 2, JSON.stringify(r.problems))
  assert.ok(r.problems.every((p) => p.endsWith(': a plugin eval would read this as an eval case')), JSON.stringify(r.problems))
  assert.ok(r.problems.some((p) => p.startsWith(path.join('items', '1-retry-budget', 'reference', 'case.yaml'))))
  assert.ok(r.problems.some((p) => p.startsWith(path.join('items', '2-resume-after-crash', 'hidden', 'graders'))))
})

test('T8 a dish folder scan checks every trials/<name>/trial.md', () => {
  const { repo } = writeTrial({ verdict: 'pending' })
  const dish = path.join(repo, '.brigade', 'dishes', 'sample')
  fs.mkdirSync(path.join(dish, 'reports'))
  const broken = path.join(dish, 'trials', 'x')
  fs.mkdirSync(broken)
  fs.writeFileSync(path.join(broken, 'trial.md'), `---\n${withFields(TRIAL_FM, { kind: 'widget', verdict: 'pending' })}\n---\n\n${TRIAL_BODY}`)
  // A loose file under trials/ is not a trial and is left alone.
  fs.writeFileSync(path.join(dish, 'trials', 'notes.md'), '# not a trial\n')
  const out = validate(dish, repo)
  const files = out.results.map((r) => path.relative(dish, r.file)).sort()
  assert.deepEqual(files, [path.join('trials', 'override-fragments', 'trial.md'), path.join('trials', 'x', 'trial.md')])
  const bad = out.results.find((r) => r.file.endsWith(path.join('x', 'trial.md')))
  assert.ok(bad.problems.includes('invalid trial kind: widget (allowed: interface|prompt|process)'), JSON.stringify(bad.problems))
  assert.equal(out.ok, false)
  // The whole-repo scan finds it too.
  const r = spawnSync(process.execPath, [VALIDATE], { encoding: 'utf8', cwd: repo, env: { ...process.env, BRIGADE_PROJECT_DIR: repo } })
  assert.equal(r.status, 1, r.stdout)
  assert.match(r.stdout, /FAIL  \S*trials\/x\/trial\.md: invalid trial kind: widget/)
})

test('T9 a trial with a verdict needs a check.txt with no failure and a passing line per stand-in', () => {
  assert.deepEqual(trialResult({}, RAN).problems, [])
  // A failed item anywhere in the check fails the trial, even when the stand-in also has ok lines.
  const failLine = 'FAIL home-plan/2-item   weak 3/3 (valid): the weak answer scores full marks, so this item cannot tell careful from hasty'
  const failed = trialResult({}, { ...RAN, 'check.txt': CHECK_OK + failLine + '\n' })
  assert.deepEqual(failed.problems, [`check.txt records a failed stand-in check: ${failLine}`])
  const dropped = trialResult({ verdict: 'drop' }, { ...RAN, 'check.txt': CHECK_OK.split('\n').filter((l) => !l.includes('clip-render')).join('\n') })
  assert.deepEqual(dropped.problems, ['check.txt has no passing line for stand-in clip-render'])
  const empty = trialResult({}, { ...RAN, 'check.txt': '' })
  assert.deepEqual(empty.problems, ['light-show', 'home-plan', 'clip-render'].map((id) => `check.txt has no passing line for stand-in ${id}`))
  // The id has to be the stand-in's own name before the slash, on a line that starts with ok.
  const lookalike = trialResult({}, { ...RAN, 'check.txt': CHECK_OK.replace('ok   home-plan/', 'ok   my-home-plan/') + 'notes: home-plan/1-item looked fine\n' })
  assert.deepEqual(lookalike.problems, ['check.txt has no passing line for stand-in home-plan'])
  // A pending trial has not run its check yet, so any check.txt is left alone.
  assert.deepEqual(trialResult({ verdict: 'pending' }, { 'check.txt': '' }).problems, [])
})

test('T10 keep needs plan.json, every planned run scored, and a confirmation that held', () => {
  assert.deepEqual(keptResult(KEEP, GOOD_FULL).problems, [])
  assert.deepEqual(keptResult({ ...KEEP, confirmation: 'not_needed' }, GOOD_FULL).problems, [])
  assert.deepEqual(keptResult(L8_KEEP, GOOD_L8, CONFIRM_8).problems, [])
  // A full-layout keep with no plan and no runs at all.
  const bare = trialResult(KEEP, { 'check.txt': CHECK_OK })
  assert.deepEqual(bare.problems, ['keep needs plan.json beside trial.md'])
  const broken = trialResult(KEEP, { ...COUNTED, 'plan.json': '{ not json' })
  assert.ok(broken.problems.some((p) => p.startsWith('keep needs plan.json beside trial.md (')), JSON.stringify(broken.problems))
  // A planned main run with no row, and one whose row carries no score.
  const short = trialResult(KEEP, { ...COUNTED, 'runs.jsonl': scoredRows('main-1') })
  assert.deepEqual(short.problems, ['keep needs every planned main run scored (1 of 2)'])
  const unscored = trialResult(KEEP, { ...COUNTED, 'runs.jsonl': scoredRows('main-1') + JSON.stringify({ id: 'main-2', recipe: { phase: 'main' }, metrics: {} }) + '\n' })
  assert.deepEqual(unscored.problems, ['keep needs every planned main run scored (1 of 2)'])
  // The first row for a run id is the one brigade-trial read uses, so a later score does not rescue it.
  const later = trialResult(KEEP, { ...COUNTED, 'runs.jsonl': JSON.stringify({ id: 'main-2', recipe: { phase: 'main' } }) + '\n' + scoredRows('main-1', 'main-2') })
  assert.deepEqual(later.problems, ['keep needs every planned main run scored (1 of 2)'])
  const noMain = trialResult(KEEP, { ...COUNTED, 'plan.json': planJson() })
  assert.deepEqual(noMain.problems, ['keep needs every planned main run scored (0 of 0)'])
  // A full layout keeps only on a confirmation that held or was not needed.
  for (const value of ['pending', 'broke']) {
    assert.deepEqual(keptResult({ ...KEEP, confirmation: value }, GOOD_FULL).problems, [`keep needs confirmation: held or not_needed (found ${value})`])
  }
  // On L8 the confirmation must have held, and every planned confirmation run must be scored.
  for (const value of ['broke', 'not_needed', 'pending']) {
    assert.deepEqual(keptResult({ ...L8_KEEP, confirmation: value }, GOOD_L8, CONFIRM_8).problems, [`keep on a L8 layout needs confirmation: held (found ${value})`])
  }
  const anyConfirmRow = { ...COUNTED_L8, 'runs.jsonl': scoredRows('main-1', 'main-2') + runRows('confirm') }
  assert.deepEqual(trialResult({ ...KEEP, ...L8 }, anyConfirmRow).problems, ['keep needs every planned confirmation run scored (0 of 1)'])
  const broke = trialResult({ ...KEEP, ...L8, confirmation: 'broke' }, anyConfirmRow)
  assert.deepEqual(broke.problems, ['keep on a L8 layout needs confirmation: held (found broke)', 'keep needs every planned confirmation run scored (0 of 1)'])
  // A plan with no confirmation runs cannot back a keep on an array layout.
  const unplanned = { ...COUNTED_L8, 'plan.json': planJson('main-1', 'main-2') }
  assert.deepEqual(trialResult({ ...KEEP, ...L8 }, unplanned).problems, ['keep needs every planned confirmation run scored (0 of 0)'])
})

test('T11 a dish folder holding only trials/ is checked', () => {
  const repo = tempDir()
  const dish = path.join(repo, '.brigade', 'dishes', 'sample')
  const dir = path.join(dish, 'trials', 'x')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'trial.md'), `---\n${withFields(TRIAL_FM, { kind: 'widget', verdict: 'pending' })}\n---\n\n${TRIAL_BODY}`)
  const out = validate(dish, repo)
  assert.equal(out.checked, 1, JSON.stringify(out))
  assert.equal(out.ok, false)
  assert.ok(out.results[0].problems.includes('invalid trial kind: widget (allowed: interface|prompt|process)'), JSON.stringify(out.results))
  // A good trial in the same kind of folder passes.
  fs.writeFileSync(path.join(dir, 'trial.md'), `---\n${withFields(TRIAL_FM, { verdict: 'pending' })}\n---\n\n${TRIAL_BODY}`)
  const fixed = validate(dish, repo)
  assert.equal(fixed.checked, 1)
  assert.equal(fixed.ok, true, JSON.stringify(fixed.results))
})

test('T12 a copy of the validator without lib/arrays.mjs says it cannot check the layout', () => {
  const bin = path.join(tempDir(), 'bin')
  fs.mkdirSync(path.join(bin, 'lib'), { recursive: true })
  fs.copyFileSync(VALIDATE, path.join(bin, 'brigade-validate'))
  for (const lib of ['plan.mjs', 'schemas.mjs', 'quality.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', lib), path.join(bin, 'lib', lib))
  }
  const { repo, file } = writeTrial({ verdict: 'pending' })
  const env = { ...process.env, BRIGADE_PROJECT_DIR: repo, BRIGADE_HOME: repo }
  const r = spawnSync(process.execPath, [path.join(bin, 'brigade-validate'), file, '--json'], { encoding: 'utf8', env, cwd: repo })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.deepEqual(JSON.parse(r.stdout).results[0].problems,
    ['cannot check the trial layout: scripts/lib/arrays.mjs is missing beside brigade-validate'])
})

test('T13 a stand-in listed twice is refused and counts once toward the keep rules', () => {
  // One stand-in listed three times used to pass as three discriminating stand-ins that keep
  // every property twice over. The plan was made with three real stand-ins, so read still ranks.
  const entry = '{ id: light-show, keeps: [partial-change, human-step], discriminates: yes }'
  const thrice = keptResult(KEEP, GOOD_FULL, { later: { standins: `[${entry}, ${entry}, ${entry}]` } })
  assert.deepEqual(thrice.problems, [
    'standins: light-show is listed twice',
    'keep needs at least three stand-ins that discriminate (found 1)',
    'keep needs property partial-change kept by at least two stand-ins (found 1)',
    'keep needs property human-step kept by at least two stand-ins (found 1)',
  ])
  // Two real stand-ins and a repeat: the repeat adds nothing to either count.
  const repeated = keptResult(KEEP, GOOD_FULL, {
    later: { standins: `[${entry}, { id: home-plan, keeps: [partial-change, human-step], discriminates: yes }, ${entry}]` },
  })
  assert.deepEqual(repeated.problems, ['standins: light-show is listed twice', 'keep needs at least three stand-ins that discriminate (found 2)'])
  // A repeat is wrong in any trial, written as a bare name or not.
  assert.deepEqual(trialResult({ verdict: 'pending', standins: '[light-show, home-plan, light-show]' }).problems,
    ['standins: light-show is listed twice'])
})

test('T14 a full-layout keep needs a factor whose improvement brigade-trial read says holds', () => {
  assert.deepEqual(keptResult(KEEP, GOOD_FULL).problems, [])
  // Every run scored and the confirmation not needed, but the one factor moved the score by five
  // points, under the trial's fifteen-point bar.
  const flat = keptResult({ ...KEEP, confirmation: 'not_needed' }, fullScore(0.05))
  assert.deepEqual(flat.problems, ['keep needs at least one factor whose improvement holds in brigade-trial read'])
  // A difference that holds but made the score worse is no reason to keep.
  const worse = keptResult(KEEP, fullScore(-0.3))
  assert.deepEqual(worse.problems, ['keep needs at least one factor whose improvement holds in brigade-trial read'])
})

test('T15 an array-layout keep needs a confirmation that brigade-trial read says holds', () => {
  assert.deepEqual(keptResult(L8_KEEP, GOOD_L8, CONFIRM_8).problems, [])
  // Every run scored and confirmation: held, yet the confirm runs show setting 8 no better than setting 1.
  const flat = keptResult(L8_KEEP, l8Score(0), CONFIRM_8)
  assert.deepEqual(flat.problems, ['keep needs the confirmation runs to hold in brigade-trial read (it says: does not hold)'])
  // Two stand-ins score zero on every main run, so read sets their cells aside, confirm runs
  // included, and one run a side is left: too few to tell a difference from noise.
  const thin = keptResult(L8_KEEP, (run) => (run.phase === 'main' && run.standin !== 'light-show' ? 0 : GOOD_L8(run)), CONFIRM_8)
  assert.deepEqual(thin.problems, ['keep needs the confirmation runs to hold in brigade-trial read (it says: too few runs)'])
})

// A copy of the validator and its libraries in a fresh folder, with trialScript as its
// brigade-trial, or none at all when trialScript is null.
function validatorCopy(trialScript) {
  const bin = path.join(tempDir(), 'bin')
  fs.mkdirSync(path.join(bin, 'lib'), { recursive: true })
  fs.copyFileSync(VALIDATE, path.join(bin, 'brigade-validate'))
  for (const lib of ['plan.mjs', 'schemas.mjs', 'quality.mjs', 'arrays.mjs']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', lib), path.join(bin, 'lib', lib))
  }
  if (trialScript !== null) fs.writeFileSync(path.join(bin, 'brigade-trial'), trialScript)
  return path.join(bin, 'brigade-validate')
}

test('T16 a keep that brigade-trial read refuses to rank, or that read cannot be run for, fails', () => {
  // A recorded run whose recipe no longer matches plan.json: read names the run and the key.
  const moved = keptResult(KEEP, GOOD_FULL, { rows: (text) => text.replace('"model":"mid"', '"model":"big"') })
  assert.deepEqual(moved.problems, ['keep needs brigade-trial read to rank the runs: run m-1-light-show-1-item-mid-1: model'])
  // A scored run that plan.json does not list: read says so on stderr.
  const stray = JSON.stringify({ id: 'm-9-light-show-1-item-mid-1', experiment: 'override-fragments', recipe: { phase: 'main' }, metrics: { score: { value: 0.9, unit: 'share' } } }) + '\n'
  const gone = keptResult({ ...KEEP, cost: '{ planned_runs: 12, tokens_per_run: 90000, approved_runs: 7, approved_at: 2026-12-06T14:20:00Z }' }, GOOD_FULL,
    { rows: (text) => text + stray })
  assert.deepEqual(gone.problems, ['keep needs brigade-trial read to rank the runs: brigade-trial: run m-9-light-show-1-item-mid-1 is recorded in runs.jsonl but missing from plan.json; plan.json changed after runs were judged, so no ranking'])
  // A bar read cannot use.
  const noBar = keptResult({ ...KEEP, min_effect: 0 }, GOOD_FULL)
  assert.deepEqual(noBar.problems, ['keep needs brigade-trial read to rank the runs: brigade-trial: min_effect in trial.md must be a positive number (got 0)'])
  // A plan.json that only lists ids and phases passes the run counts, but read cannot rank it.
  const counted = trialResult(KEEP, COUNTED)
  assert.equal(counted.problems.length, 1, JSON.stringify(counted.problems))
  assert.match(counted.problems[0], /^keep needs brigade-trial read to rank the runs: brigade-trial: .*plan\.json is missing its runs, factors or settings$/)

  const { repo, file } = writeKept(KEEP, GOOD_FULL)
  const missing = validate(file, repo, validatorCopy(null)).results[0]
  assert.deepEqual(missing.problems, ['keep could not run brigade-trial read: brigade-trial is missing beside brigade-validate'])
  const chatty = validate(file, repo, validatorCopy("process.stdout.write('ranked\\n')\n")).results[0]
  assert.equal(chatty.problems.length, 1, JSON.stringify(chatty.problems))
  assert.ok(chatty.problems[0].startsWith('keep could not run brigade-trial read: its output is not JSON'), JSON.stringify(chatty.problems))
  // The same copy with the real brigade-trial beside it passes, so the copy itself is sound.
  assert.deepEqual(validate(file, repo, validatorCopy(fs.readFileSync(TRIAL, 'utf8'))).results[0].problems, [])
})
