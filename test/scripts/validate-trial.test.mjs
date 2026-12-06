// Tests for the design trial and stand-in types in brigade-validate. Each rule gets a passing and
// a failing fixture, written to a throwaway folder and checked by the real script:
//   T1  the trial frontmatter from SCHEMAS.md passes with all eight sections, and a bad enum fails
//   T2  a fractional layout needs one column per factor
//   T3  a trial with a verdict needs check.txt, approved runs, and no more runs than approved
//   T4  keep needs three discriminating stand-ins, every property kept twice, and confirm runs
//   T5  the stand-in frontmatter passes, and a bad score or an empty list fails
//   T6  every stand-in item has task.md, hidden/, reference/ and weak/
//   T7  nothing in a stand-in folder looks like a plugin eval case
//   T8  a dish folder scan checks trials/<name>/trial.md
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
const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-trial-'))
  scratch.push(dir)
  return dir
}

// Runs the validator on one path and returns the parsed --json output.
function validate(target, cwd) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: cwd, BRIGADE_HOME: cwd }
  for (const k of ['CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
  const r = spawnSync(process.execPath, [VALIDATE, target, '--json'], { encoding: 'utf8', env, cwd })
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

// Writes trials/<name>/trial.md in a fresh dish with optional files beside it.
function writeTrial(changes = {}, beside = {}) {
  const repo = tempDir()
  const dir = path.join(repo, '.brigade', 'dishes', 'sample', 'trials', 'override-fragments')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'trial.md')
  fs.writeFileSync(file, `---\n${withFields(TRIAL_FM, changes)}\n---\n\n${TRIAL_BODY}`)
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
const L8 = { layout: 'L8', factors: '[{ id: a, levels: [x, y] }, { id: b, levels: [x, y] }]', columns: '[1, 2]' }
const KEEP = { verdict: 'keep', confirmation: 'held' }
const RAN = { 'check.txt': 'all stand-ins discriminate\n', 'runs.jsonl': runRows('pilot', 'main', 'main') }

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

test('T2 an L8 trial needs one column per factor', () => {
  assert.deepEqual(trialResult({ ...L8, verdict: 'pending' }).problems, [])
  const r = trialResult({ ...L8, verdict: 'pending', columns: '[1]' })
  assert.ok(r.problems.some((p) => p.startsWith('trial columns must have one entry per factor') && p.includes('1 columns for 2 factors')),
    JSON.stringify(r.problems))
})

test('T3 a revised trial needs check.txt, approved runs, and no more runs than approved', () => {
  const noCheck = trialResult({}, { 'runs.jsonl': RAN['runs.jsonl'] })
  assert.ok(noCheck.problems.some((p) => p.includes('check.txt')), JSON.stringify(noCheck.problems))
  const notApproved = trialResult({ cost: '{ tokens_per_run: 90000 }' }, RAN)
  assert.ok(notApproved.problems.some((p) => p.includes('cost.approved_runs')), JSON.stringify(notApproved.problems))
  // Seven runs against six approved; a line that does not parse still counts, an empty one does not.
  const over = trialResult({}, { 'check.txt': 'ok\n', 'runs.jsonl': runRows('main', 'main', 'main', 'main', 'main', 'main') + '\n{not json\n\n' })
  assert.ok(over.problems.includes('runs.jsonl holds 7 runs but only 6 were approved'), JSON.stringify(over.problems))
  const atLimit = trialResult({}, { 'check.txt': 'ok\n', 'runs.jsonl': runRows('main', 'main', 'main', 'main', 'main') + '{not json\n\n' })
  assert.deepEqual(atLimit.problems, [])
  // A dropped design is held to the same evidence.
  assert.ok(trialResult({ verdict: 'drop' }, {}).problems.some((p) => p.includes('check.txt')))
})

test('T4 keep needs three discriminating stand-ins, each property kept twice, and confirm runs on L8', () => {
  assert.deepEqual(trialResult(KEEP, RAN).problems, [])
  const two = trialResult({ ...KEEP, standins: '[{ id: a, keeps: [partial-change, human-step], discriminates: yes }, { id: b, keeps: [partial-change, human-step], discriminates: yes }, { id: c, keeps: [partial-change, human-step], discriminates: no }]' }, RAN)
  assert.ok(two.problems.includes('keep needs at least three stand-ins that discriminate (found 2)'), JSON.stringify(two.problems))
  const once = trialResult({ ...KEEP, standins: '[{ id: a, keeps: [partial-change, human-step], discriminates: yes }, { id: b, keeps: [partial-change], discriminates: yes }, { id: c, keeps: [partial-change], discriminates: yes }]' }, RAN)
  assert.ok(once.problems.some((p) => p.includes('human-step') && p.includes('at least two stand-ins')), JSON.stringify(once.problems))
  assert.ok(!once.problems.some((p) => p.includes('partial-change')), JSON.stringify(once.problems))
  const noConfirm = trialResult({ ...KEEP, ...L8 }, RAN)
  assert.ok(noConfirm.problems.includes('keep on a L8 layout needs confirmation runs'), JSON.stringify(noConfirm.problems))
  const confirmed = trialResult({ ...KEEP, ...L8 }, { ...RAN, 'runs.jsonl': runRows('pilot', 'main', 'confirm') })
  assert.deepEqual(confirmed.problems, [])
  // A revise on L8 does not need confirmation runs; only keep does.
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
