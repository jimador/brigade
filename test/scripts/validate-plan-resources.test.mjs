// Tests for the plan resource checks in brigade-validate (checkPlanResources): item resources,
// outputs and recipes, and plan budgets and disposable caches.
//
//   R1  a plan with good fields validates, and a plan without them gets nothing new.
//   R2  every wrong shape is a problem naming the item or budget and the field.
//   R3  a recipe needs its sha256, the file must exist, and the hash must match.
//   R4  an item resource must be a plan budget or a resource of the item's station, read
//       from brigade-config; an unknown one is a problem.
//   R5  a disposable cache is a plain repo-relative folder.
//   R6  budgets without a `## Budgets` section warn.
//
// Each test builds a throwaway repo with a dish folder and runs the real validator on its
// PLAN.md, with BRIGADE_HOME pointed at an empty folder so no personal config leaks in.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const RECIPE = '#!/bin/sh\necho train\n'
const RECIPE_HASH = crypto.createHash('sha256').update(RECIPE).digest('hex')
const BUDGETS_SECTION = '## Budgets\n\n| name | limit | unit | items |\n|---|---|---|---|\n| gpu-hours | 10 | h | train |\n'

// A two-item plan. `top` is extra frontmatter, `train` extra fields on the first item, and
// `section` text placed before the packets.
function plan({ top = '', train = '', section = '' } = {}) {
  return `---
doc: plan
schema: 1
dish: sample
role: planner
model: opus
created: 2026-12-01T00:00:00Z
ticket: ACME-1
source: local
${top}items:
  - { slug: train, status: todo, depends_on: [], files: [src/train.py]${train} }
  - { slug: report, status: todo, depends_on: [train], files: [src/report.py] }
---

## Dish
Train the model and report on it.

${section}
## Packet: train
Train it.

## Packet: report
Report on it.
`
}

// Writes the repo (plus any extra files, by repo-relative path) and validates the plan.
function run(text, files = {}, validate = VALIDATE) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-resources-'))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-resources-home-'))
  const dish = path.join(repo, '.brigade', 'dishes', 'sample')
  fs.mkdirSync(dish, { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true })
    fs.writeFileSync(path.join(repo, rel), body)
  }
  fs.writeFileSync(path.join(dish, 'PLAN.md'), text)
  const env = { ...process.env, BRIGADE_HOME: home, BRIGADE_PROJECT_DIR: repo }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'CLAUDE_PROJECT_DIR']) delete env[k]
  const r = spawnSync(process.execPath, [validate, path.join(dish, 'PLAN.md')], { encoding: 'utf8', env })
  return { code: r.status, out: r.stdout + r.stderr }
}

const GOOD = {
  top: 'budgets: [{ name: gpu-hours, limit: 10, unit: h }]\ndisposable_caches: [tmp/cache]\n',
  train: `, resources: [{ name: gpu-hours, amount: 4 }], outputs: [out/model.bin], recipe: recipes/train.sh, recipe_sha256: ${RECIPE_HASH}`,
  section: BUDGETS_SECTION,
}
const RECIPE_FILE = { 'recipes/train.sh': RECIPE }

test('R1: a plan with good resource fields validates cleanly', () => {
  const r = run(plan(GOOD), RECIPE_FILE)
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /warn|problem|FAIL/i, r.out)
})

test('R1: a plan without any of the fields gets nothing new', () => {
  const r = run(plan())
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /budget|resource|recipe|cache/i, r.out)
})

test('R1: block style items and budgets validate too', () => {
  const text = `---
doc: plan
schema: 1
dish: sample
role: planner
model: opus
created: 2026-12-01T00:00:00Z
ticket: ACME-1
source: local
budgets:
  - name: gpu-hours
    limit: 10
    unit: h
items:
  - slug: train
    status: todo
    depends_on: []
    resources:
      - name: gpu-hours
        amount: 0.5
    outputs:
      - out/model.bin
---

## Dish
Train.

${BUDGETS_SECTION}
## Packet: train
Train it.
`
  const r = run(text)
  assert.equal(r.code, 0, r.out)
})

const bad = [
  ['a resource that is not a mapping', { train: ', resources: [gpu]' }, "item 'train' resources[0] must be a mapping"],
  ['a bad resource name', { train: ', resources: [{ name: GPU Hours }]' }, "item 'train' resources[0] name 'GPU Hours'"],
  ['a zero amount', { train: ', resources: [{ name: gpu-hours, amount: 0 }]', top: 'budgets: [{ name: gpu-hours, limit: 1 }]\n', section: BUDGETS_SECTION }, "item 'train' resources[0] amount '0' must be a positive number"],
  ['an amount that is not a number', { train: ', resources: [{ name: gpu-hours, amount: lots }]', top: 'budgets: [{ name: gpu-hours, limit: 1 }]\n', section: BUDGETS_SECTION }, "item 'train' resources[0] amount 'lots'"],
  ['an absolute output', { train: ', outputs: [/var/out]' }, "item 'train' outputs[0] '/var/out' is absolute"],
  ['an output outside the repo', { train: ', outputs: [out/../../x]' }, "item 'train' outputs[0] 'out/../../x' has a '..' segment"],
  ['an output that is not a string', { train: ', outputs: [{ path: x }]' }, "item 'train' outputs[0] must be a path pattern string"],
  ['an absolute recipe', { train: `, recipe: /etc/train.sh, recipe_sha256: ${RECIPE_HASH}` }, "item 'train' recipe '/etc/train.sh' is absolute"],
  ['a home recipe', { train: `, recipe: ~/train.sh, recipe_sha256: ${RECIPE_HASH}` }, "item 'train' recipe '~/train.sh' starts with ~"],
  ['a recipe outside the repo', { train: `, recipe: ../train.sh, recipe_sha256: ${RECIPE_HASH}` }, "item 'train' recipe '../train.sh' has a '..' segment"],
  ['a hash that is not hex', { train: ', recipe: recipes/train.sh, recipe_sha256: ABC' }, "item 'train' recipe_sha256 'ABC' must be 64 lowercase hex characters"],
  ['a budget that is not a mapping', { top: 'budgets: [gpu]\n', section: BUDGETS_SECTION }, 'budgets[0] must be a mapping'],
  ['a bad budget name', { top: 'budgets: [{ name: -gpu, limit: 1 }]\n', section: BUDGETS_SECTION }, "budgets[0] name '-gpu'"],
  ['a duplicate budget name', { top: 'budgets: [{ name: gpu, limit: 1 }, { name: gpu, limit: 2 }]\n', section: BUDGETS_SECTION }, 'duplicate budget name: gpu'],
  ['a budget without a limit', { top: 'budgets: [{ name: gpu }]\n', section: BUDGETS_SECTION }, "budget 'gpu' limit '' must be a positive number"],
  ['a negative budget limit', { top: 'budgets: [{ name: gpu, limit: -3 }]\n', section: BUDGETS_SECTION }, "budget 'gpu' limit '-3' must be a positive number"],
  ['an empty budget unit', { top: "budgets: [{ name: gpu, limit: 3, unit: '' }]\n", section: BUDGETS_SECTION }, "budget 'gpu' unit must be a non-empty string"],
  ['a cache that is not a string', { top: 'disposable_caches: [{ path: x }]\n' }, 'disposable_caches[0] must be a path string'],
]
for (const [name, fields, message] of bad) {
  test(`R2: ${name} is a problem`, () => {
    const r = run(plan(fields), RECIPE_FILE)
    assert.equal(r.code, 1, r.out)
    assert.ok(r.out.includes(message), `expected "${message}" in:\n${r.out}`)
  })
}

test('R3: a recipe with a matching hash passes and a changed one fails naming both hashes', () => {
  assert.equal(run(plan(GOOD), RECIPE_FILE).code, 0)
  const r = run(plan(GOOD), { 'recipes/train.sh': RECIPE + 'echo more\n' })
  assert.equal(r.code, 1, r.out)
  const actual = crypto.createHash('sha256').update(RECIPE + 'echo more\n').digest('hex')
  assert.ok(r.out.includes(`recipe recipes/train.sh has sha256 ${actual}, but recipe_sha256 is ${RECIPE_HASH}`), r.out)
})

test('R3: a missing recipe file is a problem', () => {
  const r = run(plan(GOOD))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /item 'train' recipe recipes\/train\.sh does not exist/)
})

test('R3: a recipe without a hash and a hash without a recipe are problems', () => {
  const noHash = run(plan({ train: ', recipe: recipes/train.sh' }), RECIPE_FILE)
  assert.equal(noHash.code, 1, noHash.out)
  assert.match(noHash.out, /item 'train' has recipe recipes\/train\.sh but no recipe_sha256/)
  const noRecipe = run(plan({ train: `, recipe_sha256: ${RECIPE_HASH}` }))
  assert.equal(noRecipe.code, 1, noRecipe.out)
  assert.match(noRecipe.out, /item 'train' has recipe_sha256 but no recipe/)
})

test('R4: an item resource covered by a plan budget passes without asking brigade-config', () => {
  // With a brigade-config that only prints garbage, any station lookup would fail, so passing
  // here shows the budget alone covered the resource.
  const r = run(plan(GOOD), RECIPE_FILE, brokenConfigValidator())
  assert.equal(r.code, 0, r.out)
})

test('R4: an item resource covered by a station resource passes', () => {
  const config = JSON.stringify({ resources: [{ name: 'gpu', kind: 'capacity', limit: 2 }] })
  const r = run(plan({ train: ', resources: [{ name: gpu, amount: 1 }]' }), { '.brigade/config.local.json': config })
  assert.equal(r.code, 0, r.out)
})

test("R4: the plan's station is the one asked for its resources", () => {
  const config = JSON.stringify({ resources: [{ name: 'render-farm', kind: 'mutex' }] })
  const files = { '.brigade/config.local-media.json': config }
  const inMedia = run(plan({ top: 'station: media\n', train: ', resources: [{ name: render-farm }]' }), files)
  assert.equal(inMedia.code, 0, inMedia.out)
  const inCode = run(plan({ train: ', resources: [{ name: render-farm }]' }), files)
  assert.equal(inCode.code, 1, inCode.out)
  assert.ok(inCode.out.includes("item 'train' uses resource 'render-farm', which no plan budget or station resource defines"), inCode.out)
})

test('R4: an unknown resource is rejected by name', () => {
  const r = run(plan({ train: ', resources: [{ name: tpu }]' }))
  assert.equal(r.code, 1, r.out)
  assert.ok(r.out.includes("item 'train' uses resource 'tpu', which no plan budget or station resource defines"), r.out)
})

// A copy of the validator whose sibling brigade-config prints something that is not JSON.
function brokenConfigValidator() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-resources-scripts-'))
  fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(dir, 'lib'), { recursive: true })
  fs.copyFileSync(VALIDATE, path.join(dir, 'brigade-validate'))
  fs.writeFileSync(path.join(dir, 'brigade-config'), "console.log('not json')\n")
  return path.join(dir, 'brigade-validate')
}

test('R4: brigade-config failing is one problem, however many resources needed it', () => {
  const text = plan({ train: ', resources: [{ name: tpu }, { name: gpu }]' })
  const r = run(text, {}, brokenConfigValidator())
  assert.equal(r.code, 1, r.out)
  const hits = r.out.split('could not resolve station resources with brigade-config to check item resources').length - 1
  assert.equal(hits, 1, r.out)
  assert.doesNotMatch(r.out, /uses resource/)
})

for (const p of ['/abs', '~/x', '../x', 'a/../b', 'C:/cache', "''"]) {
  test(`R5: disposable cache ${p} is rejected`, () => {
    const text = plan({ top: `disposable_caches:\n  - ${p}\n` })
    const r = run(text)
    assert.equal(r.code, 1, r.out)
    assert.match(r.out, /disposable_caches\[0\]/)
  })
}

test('R5: disposable cache tmp/cache is accepted', () => {
  const r = run(plan({ top: 'disposable_caches: [tmp/cache]\n' }))
  assert.equal(r.code, 0, r.out)
})

test('R6: budgets without a ## Budgets section warn and still pass', () => {
  const r = run(plan({ ...GOOD, section: '' }), RECIPE_FILE)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /warn .*plan has budgets but no "## Budgets" section/)
})
