// Tests for the job artifacts a proxy setup adds to the validator: the run recipe the Planner
// locks with the plan, the proxy's report on one job, and the job fields on a plan item.
//
//   R1  a complete recipe validates; a resources key, a missing maxWallSec, a command that is
//       not a list of strings, a metric with no threshold and a correction with no bounds fail.
//   P1  a complete proxy report validates, and so does a failed one whose job died.
//   P2  each judgement word fails as a frontmatter key, a JSON key, a key part or a body key,
//       in any case; the same words inside a fenced block of tool output do not.
//   P3  a metric with no result or threshold, a result outside pass|fail, a bad status or
//       state, done with a state that is not done, a short hash and an incomplete artifact fail.
//   I1  a running plan item with a run folder validates; running without one fails; a recipe
//       hash that no longer matches the file fails; bad resources and attempt values fail (the recipe
//       and resource rules are the plan's shared ones).
//   I2  a dish folder argument also checks the recipes/ folder.
//
// Each test writes throwaway files and runs the real validator on them.
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

// A throwaway repo with one dish, so recipe paths resolve the way they do in a real repo.
function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-proxy-'))
  scratch.push(dir)
  fs.mkdirSync(path.join(dir, '.brigade', 'dishes', 'sample', 'reports'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.brigade', 'dishes', 'sample', 'recipes'), { recursive: true })
  return dir
}

function run(dir, ...files) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: dir, BRIGADE_HOME: dir }
  delete env.CLAUDE_PROJECT_DIR
  const r = spawnSync(process.execPath, [VALIDATE, ...files], { cwd: dir, env, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

const HEX = (c) => c.repeat(64)

function recipeText(extra = {}) {
  const fields = {
    tool: 'acme-train',
    tool_version: '2.1.0',
    command: '["acme-train", "--config", "configs/small.json"]',
    inputs: '["data/train.csv"]',
    params: '{"epochs": 3, "seed": 7}',
    outputs: '["out/model"]',
    metrics: '[{"name": "accuracy", "command": "acme-eval out/model", "threshold": ">= 0.9"}]',
    corrections: '[{"name": "learning_rate", "bounds": "0.0001..0.01"}]',
    maxWallSec: '3600',
    ...extra,
  }
  const lines = Object.entries(fields).filter(([, v]) => v !== null).map(([k, v]) => k + ': ' + v)
  return ['---', 'doc: run_recipe', 'schema: 1', 'dish: sample', 'item: train', 'role: planner',
    'model: sonnet', 'created: 2026-12-01T00:00:00Z', ...lines, '---', '', '## Notes', 'One GPU.', ''].join('\n')
}

function proxyText(extra = {}, body = []) {
  const fields = {
    run_id: 'train-1',
    run_dir: '.brigade/dishes/sample/runs/train-1',
    status: 'done',
    state: 'done',
    recipe_sha256: HEX('b'),
    metrics: '[{"name": "accuracy", "value": 0.93, "unit": "ratio", "tool": "acme-eval", "tool_version": "2.1.0", "threshold": ">= 0.9", "result": "pass"}]',
    corrections: '[{"name": "learning_rate", "applied": 0.001, "bounds": "0.0001..0.01"}]',
    artifacts: '[{"id": "0123456789abcdef", "name": "out/model", "sha256": "' + HEX('c') + '", "class": "final"}]',
    cost: '{"wall_sec": 812}',
    ...extra,
  }
  const lines = Object.entries(fields).filter(([, v]) => v !== null).map(([k, v]) => k + ': ' + v)
  return ['---', 'doc: proxy_report', 'schema: 1', 'dish: sample', 'item: train', 'role: proxy',
    'model: sonnet', 'created: 2026-12-01T00:00:00Z', ...lines, '---', '',
    '## Summary', 'The job ran to its end and every metric was measured.', '',
    '## Evidence', '```', 'score: 0.93', 'verdict: from the tool, verbatim', '```', ...body, ''].join('\n')
}

function writeAt(dir, rel, text) {
  const f = path.join(dir, rel)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
  return f
}
const writeRecipe = (dir, text) => writeAt(dir, '.brigade/dishes/sample/recipes/train.md', text)
const writeProxy = (dir, text) => writeAt(dir, '.brigade/dishes/sample/reports/train-proxy.md', text)

function assertFails(dir, file, pattern, why) {
  const r = run(dir, file)
  assert.equal(r.code, 1, why + ': expected exit 1, got ' + r.code + '\n' + r.out)
  assert.match(r.out, pattern, why + '\n' + r.out)
}

test('R1: a complete recipe validates', () => {
  const dir = repo()
  const r = run(dir, writeRecipe(dir, recipeText()))
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /^ok\s+.*train\.md \(run_recipe\)$/m)
})

test('R1: recipe shape problems fail', () => {
  const cases = [
    [{ resources: '["gpu"]' }, /may not carry resources/, 'a resources key'],
    [{ maxWallSec: null }, /missing run_recipe key: maxWallSec/, 'no maxWallSec'],
    [{ maxWallSec: '0' }, /maxWallSec must be a positive whole number/, 'a zero maxWallSec'],
    [{ command: '"acme-train --fast"' }, /command must be a non-empty JSON list of strings/, 'a command string'],
    [{ command: '[]' }, /command must be a non-empty JSON list of strings/, 'an empty command'],
    [{ metrics: '[{"name": "accuracy"}]' }, /metric accuracy has no threshold/, 'a metric with no threshold'],
    [{ corrections: '[{"name": "learning_rate"}]' }, /correction learning_rate has no bounds/, 'a correction with no bounds'],
    [{ params: '["epochs"]' }, /params must be a JSON object/, 'params as a list'],
    [{ tool: null }, /missing run_recipe key: tool/, 'no tool'],
  ]
  for (const [extra, pattern, why] of cases) {
    const dir = repo()
    assertFails(dir, writeRecipe(dir, recipeText(extra)), pattern, why)
  }
})

test('P1: a complete proxy report validates, and a failed one whose job died does too', () => {
  const dir = repo()
  let r = run(dir, writeProxy(dir, proxyText()))
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /^ok\s+.*train-proxy\.md \(proxy_report\)$/m)
  for (const state of ['dead', 'stalled', 'timed-out']) {
    r = run(dir, writeProxy(dir, proxyText({ status: 'failed', state, metrics: '[]', artifacts: '[]' })))
    assert.equal(r.code, 0, 'failed with ' + state + '\n' + r.out)
  }
})

test('P2: every judgement word fails wherever it is used as a key', () => {
  for (const word of ['verdict', 'quality', 'score', 'winner', 'approved']) {
    const upper = word[0].toUpperCase() + word.slice(1)
    const cases = [
      [proxyText({ [word]: 'yes' }), 'a frontmatter key'],
      [proxyText({ [upper]: 'yes' }), 'a capitalised frontmatter key'],
      [proxyText({ cost: '{"wall_sec": 1, "' + word + '": 1}' }), 'a key inside an inline JSON value'],
      [proxyText({ metrics: '[{"name": "a", "value": 1, "threshold": ">= 1", "result": "pass", "' + word + '_note": "x"}]' }), 'a key part inside a metric'],
      [proxyText({}, [upper + ': looks fine']), 'a key at the start of a body line'],
      [proxyText({}, ['- **' + upper + ':** looks fine']), 'a bold body key in a list'],
    ]
    for (const [text, why] of cases) {
      const dir = repo()
      assertFails(dir, writeProxy(dir, text), new RegExp('uses "' + word + '" as a key'), word + ' as ' + why)
    }
  }
})

test('P2: judgement words as values or inside fenced tool output are fine', () => {
  const dir = repo()
  const text = proxyText({ metrics: '[{"name": "score", "value": 0.9, "threshold": ">= 0.5", "result": "pass"}]' },
    ['The quality of the data was not measured.'])
  const r = run(dir, writeProxy(dir, text))
  assert.equal(r.code, 0, r.out)
})

test('P3: metric, status, state, hash and artifact problems fail', () => {
  const metric = (fields) => '[' + JSON.stringify({ name: 'accuracy', value: 0.93, threshold: '>= 0.9', result: 'pass', ...fields }) + ']'
  const cases = [
    [{ metrics: metric({ result: undefined }) }, /metric accuracy has no result/, 'no result'],
    [{ metrics: metric({ threshold: undefined }) }, /metric accuracy has no threshold/, 'no threshold'],
    [{ metrics: metric({ result: 'good' }) }, /invalid result good \(allowed: pass\|fail\)/, 'a result outside pass|fail'],
    [{ status: 'passed' }, /invalid proxy_report status: passed/, 'a bad status'],
    [{ state: 'zombie' }, /invalid proxy_report state: zombie/, 'a bad state'],
    [{ status: 'done', state: 'dead' }, /status done needs state done/, 'done with a dead job'],
    [{ recipe_sha256: 'abc123' }, /recipe_sha256 must be 64 hex characters/, 'a short hash'],
    [{ recipe_sha256: null }, /missing proxy_report key: recipe_sha256/, 'no hash'],
    [{ run_dir: '/tmp/somewhere' }, /run_dir must be a \.brigade\/dishes/, 'a run folder outside the dishes'],
    [{ run_id: 'train-2' }, /run_id train-2 is not the last folder of run_dir/, 'a run id that is not the folder'],
    [{ cost: '{"tokens": 4}' }, /cost needs wall_sec/, 'a cost with no wall time'],
    [{ metrics: 'accuracy=0.93' }, /metrics is not inline JSON/, 'metrics that are not JSON'],
  ]
  for (const key of ['id', 'name', 'sha256', 'class']) {
    const row = { id: 'A1', name: 'out/model', sha256: HEX('c'), class: 'model' }
    delete row[key]
    cases.push([{ artifacts: JSON.stringify([row]) }, new RegExp('artifact \\S+ has no ' + key), 'an artifact with no ' + key])
  }
  for (const [extra, pattern, why] of cases) {
    const dir = repo()
    assertFails(dir, writeProxy(dir, proxyText(extra)), pattern, why)
  }
})

test('P3: a proxy report with no Evidence section fails', () => {
  const dir = repo()
  const text = proxyText().replace(/## Evidence[\s\S]*$/, '')
  assertFails(dir, writeProxy(dir, text), /missing "## Evidence" section/, 'no evidence')
})

function planText(itemExtra) {
  return ['---', 'doc: plan', 'schema: 1', 'source: local', 'ticket: ACME-3', 'role: planner', 'model: opus',
    'created: 2026-12-01T00:00:00Z', 'items:',
    '  - { slug: train, status: todo, depends_on: [], heavy: false, files: [configs/small.json], attempts: []' + itemExtra + ' }',
    '---', '', '## Dish', 'Fixture.', '', '## Packet: train', 'Run the training job.', ''].join('\n')
}
const writePlan = (dir, extra) => writeAt(dir, '.brigade/dishes/sample/PLAN.md', planText(extra))

test('I1: a running item with its run folder and a locked recipe validates', () => {
  const dir = repo()
  writeRecipe(dir, recipeText())
  const sha = createHash('sha256').update(fs.readFileSync(path.join(dir, '.brigade/dishes/sample/recipes/train.md'))).digest('hex')
  const plan = writePlan(dir, ', recipe: .brigade/dishes/sample/recipes/train.md, recipe_sha256: ' + sha +
    ', run_dir: .brigade/dishes/sample/runs/train-1, attempt: 1')
  fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('status: todo', 'status: running'))
  const r = run(dir, plan)
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /FAIL/)
})

test('I1: job field problems on a plan item fail', () => {
  const dir = repo()
  writeRecipe(dir, recipeText())
  const cases = [
    [', status: running', /is running but has no run_dir/, 'running with no run folder'],
    [', recipe: .brigade/dishes/sample/recipes/train.md, recipe_sha256: ' + HEX('a'), /has sha256 [0-9a-f]{64}, but recipe_sha256 is/, 'a stale recipe hash'],
    [', recipe: .brigade/dishes/sample/recipes/train.md', /but no recipe_sha256/, 'a recipe with no hash'],
    [', recipe_sha256: ' + HEX('a'), /has recipe_sha256 but no recipe/, 'a hash with no recipe'],
    [', run_dir: out/run-1', /run_dir must be a \.brigade\/dishes/, 'a run folder outside the dishes'],
    [', attempt: 0', /attempt must be a whole number from 1/, 'attempt zero'],
    [', resources: [gpu]', /must be a mapping \{ name, amount \}/, 'a bare resource name'],
    [', resources: [{ name: gpu, amount: -1 }]', /amount '-1' must be a positive number/, 'a negative amount'],
  ]
  for (const [extra, pattern, why] of cases) {
    let plan = writePlan(dir, extra.startsWith(', status:') ? '' : extra)
    if (extra.startsWith(', status:')) fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('status: todo', 'status: running'))
    assertFails(dir, plan, pattern, why)
  }
})

test('I2: a dish folder argument checks its recipes too', () => {
  const dir = repo()
  writeRecipe(dir, recipeText({ resources: '["gpu"]' }))
  const r = run(dir, path.join(dir, '.brigade/dishes/sample'))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /recipes\/train\.md: run_recipe may not carry resources/)
})
