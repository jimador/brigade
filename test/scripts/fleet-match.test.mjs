import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { matchPlacement, effectiveCapacity, REFUSALS } from '../../scripts/lib/fleet.mjs'

const load = (f) => JSON.parse(readFileSync(new URL(`../fixtures/fleet/${f}`, import.meta.url), 'utf8'))
const inventory = load('inventory.json')
const facts = load('facts.json')
const now = '2026-12-19T05:02:00Z'
const clone = (x) => JSON.parse(JSON.stringify(x))
const base = { inventory, facts, operation: 'cook', placement: 'prefer-fleet', requires: {}, repo: 'acme/web', now }
const match = (o) => matchPlacement({ ...base, ...o })

test('E1 only prefer-fleet returns local after a fleet miss (OR13)', () => {
  const requires = { executionOS: ['windows'] }
  const controllerFacts = { executionOS: 'windows', cpu: 8, ramGiB: 16, freeDiskGiB: 100, agents: {}, tools: [], gpus: [] }
  assert.deepEqual(match({ requires, controllerFacts }), { decision: 'local' })
  const r = match({ requires, placement: 'fleet' })
  assert.equal(r.decision, 'refuse')
  assert.equal(r.reasons.local, undefined)
  assert.equal(match({ requires, placement: 'fleet:mac1' }).decision, 'refuse')
  const failed = match({ requires, controllerFacts: { ...controllerFacts, executionOS: 'linux' } })
  assert.equal(failed.decision, 'refuse')
  assert.equal(failed.reasons.local, 'os')
})

test('E2 a WSL2 machine never satisfies executionOS windows (OR13)', () => {
  const r = match({ requires: { executionOS: ['windows'] }, placement: 'fleet:gpu1', operation: 'job' })
  assert.deepEqual(r, { decision: 'refuse', reasons: { gpu1: 'os' } })
})

test('E3 a machine labelled gpu without GPU facts is refused gpu', () => {
  const inv = clone(inventory)
  inv.machines.mac1.labels.push('gpu')
  const r = match({ inventory: inv, placement: 'fleet:mac1', requires: { labels: ['gpu'], gpu: { backend: 'cuda', count: 1 } } })
  assert.deepEqual(r, { decision: 'refuse', reasons: { mac1: 'gpu' } })
})

test('E4 effectiveCapacity is the minimum of cap and probe (OR5, OR8)', () => {
  assert.deepEqual(effectiveCapacity(inventory.machines.mac1, facts.mac1), { slots: 3, cpu: 12, ramGiB: 12, diskGiB: 200 })
  assert.deepEqual(effectiveCapacity(inventory.machines.linux1, facts.linux1), { slots: 1, cpu: 4, ramGiB: 8, diskGiB: 80 })
  // gpu1 has no caps, so the probe alone counts
  assert.deepEqual(effectiveCapacity(inventory.machines.gpu1, facts.gpu1), { slots: 2, cpu: 32, ramGiB: 64, diskGiB: 400 })
  assert.deepEqual(effectiveCapacity(inventory.machines.mac1, null), { slots: null, cpu: null, ramGiB: null, diskGiB: null })
  // capacity check uses the cap: mac1 has 16 cores probed but is capped at 12
  assert.equal(match({ placement: 'fleet:mac1', requires: { cpu: 14 } }).reasons.mac1, 'capacity')
  assert.equal(match({ placement: 'fleet:gpu1', operation: 'job', requires: { cpu: 14 } }).host, 'gpu1')
})

test('E5 ranking is deterministic and puts a GPU machine last when none is needed', () => {
  const r = match({ placement: 'fleet', operation: 'verify' })
  assert.deepEqual(r.ranked, ['linux1', 'gpu1'])
  assert.equal(r.host, 'linux1')
  const c = match({ placement: 'fleet' })
  assert.deepEqual(c.ranked, ['linux1', 'mac1', 'gpu1'])
  const g = match({ placement: 'fleet', operation: 'job', requires: { gpu: { backend: 'cuda', count: 1, minFreeVramMiB: 8000 } } })
  assert.equal(g.host, 'gpu1')
  assert.equal(match({ placement: 'fleet', operation: 'job', requires: { gpu: { backend: 'cuda', count: 1, minFreeVramMiB: 20000 } } }).reasons.gpu1, 'gpu')
})

test('E6 requires.agent codex never matches a machine with only claude (OR10)', () => {
  const r = match({ placement: 'fleet:linux1', requires: { agent: 'codex' } })
  assert.equal(r.reasons.linux1, 'agent')
  const acct = match({ placement: 'fleet:mac1', requires: { agent: 'claude', account: 'third' } })
  assert.equal(acct.reasons.mac1, 'account')
  assert.equal(match({ placement: 'fleet:mac1', requires: { agent: 'claude', account: 'second' } }).host, 'mac1')
})

test('E7 facts with no plugin field match a cook (OR2)', () => {
  for (const f of Object.values(facts)) assert.equal('plugin' in f, false)
  assert.equal(match({ placement: 'fleet:mac1' }).host, 'mac1')
})

test('L1 the result depends only on its arguments', () => {
  const args = { ...base, placement: 'fleet', requires: { cpu: 2 } }
  const before = clone(args)
  assert.deepEqual(matchPlacement(args), matchPlacement(args))
  assert.deepEqual(args, before)
})

test('local returns local without reading the inventory', () => {
  assert.deepEqual(matchPlacement({ placement: 'local', operation: 'cook' }), { decision: 'local' })
})

test('unknown host and the REFUSALS list', () => {
  assert.deepEqual(match({ placement: 'fleet:nowhere' }).reasons, { nowhere: 'unknown-host' })
  assert.equal(REFUSALS[0], 'unknown-host')
  assert.equal(REFUSALS.at(-1), 'capacity')
})

test('ordering: a machine failing os and gpu reports os', () => {
  const r = match({ placement: 'fleet:mac1', requires: { executionOS: ['windows'], gpu: { backend: 'cuda', count: 1 } } })
  assert.equal(r.reasons.mac1, 'os')
})

test('stale facts are refused stale-facts', () => {
  const f = clone(facts)
  f.mac1.probedAt = '2026-12-19T04:50:00Z'
  assert.equal(match({ facts: f, placement: 'fleet:mac1' }).reasons.mac1, 'stale-facts')
  assert.equal(match({ facts: {}, placement: 'fleet:mac1' }).reasons.mac1, 'no-facts')
})

test('disabled, repo, drift and operation refusals', () => {
  const inv = clone(inventory)
  inv.machines.mac1.enabled = false
  assert.equal(match({ inventory: inv, placement: 'fleet:mac1' }).reasons.mac1, 'disabled')
  assert.equal(match({ repo: 'acme/other', placement: 'fleet:mac1' }).reasons.mac1, 'repo-not-allowed')
  const f = clone(facts)
  f.gpu1.gpus = []
  assert.equal(match({ facts: f, placement: 'fleet:gpu1', operation: 'job' }).reasons.gpu1, 'drift')
  assert.equal(match({ placement: 'fleet:mac1', operation: 'verify' }).reasons.mac1, 'operation')
})
