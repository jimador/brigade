// Tests for the resource fields scripts/lib/plan.mjs reads: an item's resources, outputs and
// recipe, and the plan's budgets and disposable caches. Each is set only when the plan writes
// it, so a plan without them parses to exactly the shape it always had.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePlan } from '../../scripts/lib/plan.mjs'

const HASH = 'a'.repeat(64)

const INLINE = `---
doc: plan
schema: 1
budgets: [{ name: gpu-hours, limit: 12, unit: h }, { name: disk, limit: 2.5 }]
disposable_caches: [tmp/cache, build/.cache]
items:
  - { slug: train, status: todo, depends_on: [], files: [src/train.py],
      resources: [{ name: gpu-hours, amount: 4 }, { name: disk }],
      outputs: [out/model.bin, out/logs/*.txt],
      recipe: recipes/train.sh, recipe_sha256: ${HASH} }
  - { slug: plain, status: todo, depends_on: [train] }
---

## Packet: train

## Packet: plain
`

const BLOCK = `---
doc: plan
schema: 1
budgets:
  - name: gpu-hours
    limit: 12
    unit: h
  - name: disk
    limit: 2.5
disposable_caches:
  - tmp/cache
  - build/.cache
items:
  - slug: train
    status: todo
    depends_on: []
    files: [src/train.py]
    resources:
      - name: gpu-hours
        amount: 4
      - name: disk
    outputs:
      - out/model.bin
      - out/logs/*.txt
    recipe: recipes/train.sh
    recipe_sha256: ${HASH}
  - slug: plain
    status: todo
    depends_on: [train]
---

## Packet: train

## Packet: plain
`

const plain = (v) => JSON.parse(JSON.stringify(v))

test('inline items and flow budgets read every resource field', () => {
  const plan = parsePlan(INLINE)
  assert.deepEqual(plan.errors, [])
  const [train] = plan.items
  assert.deepEqual(plain(train.resources), [{ name: 'gpu-hours', amount: 4 }, { name: 'disk', amount: 1 }])
  assert.deepEqual(train.outputs, ['out/model.bin', 'out/logs/*.txt'])
  assert.equal(train.recipe, 'recipes/train.sh')
  assert.equal(train.recipe_sha256, HASH)
  assert.deepEqual(plain(plan.budgets), [{ name: 'gpu-hours', limit: 12, unit: 'h' }, { name: 'disk', limit: 2.5, unit: '' }])
  assert.deepEqual(plan.disposableCaches, ['tmp/cache', 'build/.cache'])
})

test('block items and block budgets parse to the same structure as inline ones', () => {
  const inline = parsePlan(INLINE)
  const block = parsePlan(BLOCK)
  assert.deepEqual(block.errors, [])
  assert.deepEqual(plain(block.items), plain(inline.items))
  assert.deepEqual(plain(block.budgets), plain(inline.budgets))
  assert.deepEqual(block.disposableCaches, inline.disposableCaches)
})

test('an item without the fields has exactly the keys it always had', () => {
  for (const text of [INLINE, BLOCK]) {
    const item = parsePlan(text).items[1]
    assert.deepEqual(Object.keys(item), ['slug', 'status', 'depends_on', 'files', 'heavy', 'contract', 'attempts'])
    for (const k of ['resources', 'outputs', 'recipe', 'recipe_sha256']) assert.equal(k in item, false, k)
  }
})

test('a plan without budgets or caches has neither key on its result', () => {
  const plan = parsePlan('---\ndoc: plan\nitems:\n  - { slug: a, status: todo }\n---\n')
  assert.deepEqual(plan.errors, [])
  assert.deepEqual(Object.keys(plan), ['frontmatter', 'items', 'parked', 'packets', 'errors'])
})

test('wrong shapes stay visible: null entries and NaN numbers', () => {
  const plan = parsePlan(`---
doc: plan
budgets: [gpu, { name: disk, limit: lots }]
disposable_caches: [{ path: x }, tmp]
items:
  - { slug: a, resources: [gpu, { name: disk, amount: some }], outputs: [[x], out/a] }
---
`)
  assert.deepEqual(plan.errors, [])
  assert.equal(plan.budgets[0], null)
  assert.ok(Number.isNaN(plan.budgets[1].limit))
  assert.deepEqual(plan.disposableCaches, [null, 'tmp'])
  const [a] = plan.items
  assert.equal(a.resources[0], null)
  assert.ok(Number.isNaN(a.resources[1].amount))
  assert.equal(a.resources[1].raw.amount, 'some')
  assert.deepEqual(a.outputs, [null, 'out/a'])
})

test('a resource or budget entry keeps the keys it was written with in raw', () => {
  const plan = parsePlan(INLINE)
  assert.deepEqual(plan.items[0].resources[1].raw, { name: 'disk' })
  assert.deepEqual(plan.budgets[1].raw, { name: 'disk', limit: '2.5' })
  assert.deepEqual(Object.keys(plan.budgets[1]), ['name', 'limit', 'unit'])
})
