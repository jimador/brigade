// Tests for the humanizer writing preset in `brigade-config`. Turning it on points
// presetFile at skills/brigade/writing/humanizer.md and puts a few rule sentences at the
// front of the report, verdict and brief lists, so agents that never open the preset file
// still write to it.
//   (a) a global layer with the preset and its own report rule: preset sentences first, then the layer's
//   (b) a later layer that sets ste-80 drops every preset sentence and keeps the layer's rule
//   (c) `--preset humanizer` with no layer gives the sentences and the presetFile
//   (d) doctor accepts the preset
//   (e) doctor names a misspelt preset and lists humanizer among the allowed ones
// Each test builds a throwaway repo under the system temp folder and runs the real script.
// Run with `node --test test/scripts/brigade-config-writing-humanizer.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

const RULE_1 =
  'Write it in one plain drafting pass: state the fact, the evidence or the decision, and cut any sentence that adds nothing the reader did not already have.'
const RULE_2 =
  'Leave out the usual machine-writing tells: not-X-but-Y contrasts, one-line closers, staged openers such as "Here is the thing", forced groups of three, em dashes, inflated or sales words such as crucial, robust, seamless or pivotal, a bold label on every bullet, and chat leftovers such as "Great question" or "I hope this helps".'
const RULE_3 =
  "When your change writes a README, a docs page or code comments, give that prose the full pass the packet's conventions describe: draft it, check the draft against every pattern, then rewrite."
const PRESET_FILE_TAIL = path.join('skills', 'brigade', 'writing', 'humanizer.md')

// A fresh repo folder with an empty personal home, plus whatever files the test asks for.
function fixture(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-config-humanizer-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.brigade'), { recursive: true })
  for (const [rel, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(data))
  }
  return dir
}

function run(dir, ...args) {
  return spawnSync(process.execPath, [CONFIG, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      BRIGADE_STATION: '',
      BRIGADE_USER_STATION: '',
      BRIGADE_PROJECT_DIR: dir,
      CLAUDE_PROJECT_DIR: dir,
      BRIGADE_HOME: path.join(dir, 'home'),
    },
  })
}

function writing(dir, ...args) {
  const result = run(dir, 'writing', '--json', ...args)
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

const humanizerGlobal = {
  'home/config.json': { writing: { preset: 'humanizer', rules: { report: ['Name the file.'] } } },
}

test('(a) the preset sentences come before a layer\'s own rules', (t) => {
  const w = writing(fixture(t, humanizerGlobal))
  assert.equal(w.preset, 'humanizer')
  assert.ok(w.presetFile.endsWith(PRESET_FILE_TAIL), w.presetFile)
  assert.deepEqual(w.rules.report, [RULE_1, RULE_2, RULE_3, 'Name the file.'])
  assert.deepEqual(w.rules.verdict, [RULE_1, RULE_2])
  assert.deepEqual(w.rules.brief, [RULE_1, RULE_2])
  assert.deepEqual(w.rules.packet, [])
})

test('(b) a later layer that sets ste-80 drops the preset sentences', (t) => {
  const dir = fixture(t, {
    ...humanizerGlobal,
    'brigade.config.json': { writing: { preset: 'ste-80' } },
  })
  const w = writing(dir)
  assert.equal(w.preset, 'ste-80')
  assert.deepEqual(w.rules.report, ['Name the file.'])
  assert.deepEqual(w.rules.verdict, [])
  assert.deepEqual(w.rules.brief, [])
  const all = Object.values(w.rules).flat()
  for (const rule of [RULE_1, RULE_2, RULE_3]) assert.ok(!all.includes(rule), rule)
})

test('(c) --preset humanizer with no layer gives the sentences and the presetFile', (t) => {
  const w = writing(fixture(t), '--preset', 'humanizer')
  assert.equal(w.preset, 'humanizer')
  assert.ok(path.isAbsolute(w.presetFile), w.presetFile)
  assert.ok(w.presetFile.endsWith(PRESET_FILE_TAIL), w.presetFile)
  assert.ok(fs.existsSync(w.presetFile), w.presetFile)
  assert.deepEqual(w.rules.report, [RULE_1, RULE_2, RULE_3])
  assert.deepEqual(w.rules.verdict, [RULE_1, RULE_2])
  assert.deepEqual(w.rules.brief, [RULE_1, RULE_2])
  for (const artifact of ['packet', 'plan', 'ticket_comment', 'pr_body']) assert.deepEqual(w.rules[artifact], [], artifact)
})

test('(d) doctor accepts the humanizer preset', (t) => {
  const result = run(fixture(t, humanizerGlobal), 'doctor')
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /all layers valid/)
})

test('(e) doctor reports a misspelt preset and lists humanizer as allowed', (t) => {
  const dir = fixture(t, { 'home/config.json': { writing: { preset: 'humanize' } } })
  const result = run(dir, 'doctor', '--json')
  assert.notEqual(result.status, 0, result.stdout)
  const doc = JSON.parse(result.stdout)
  const hits = doc.problems.filter((p) => p.problem.includes('writing.preset'))
  assert.equal(hits.length, 1, JSON.stringify(doc.problems))
  assert.equal(hits[0].layer, 'global')
  assert.match(hits[0].problem, /must be one of none, ste-80, humanizer/)
  assert.match(hits[0].problem, /"humanize"/)
})
