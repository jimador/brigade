import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as fleet from '../../scripts/lib/fleet.mjs'
import { matchPlacement, effectiveCapacity, REFUSALS, OPERATIONS } from '../../scripts/lib/fleet.mjs'
import { capabilityProblems } from '../../scripts/lib/agentq-request.mjs'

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

test('R1 now as a number, a Date or an ISO string picks the same worker', () => {
  const ms = Date.parse(now)
  const picks = [ms, new Date(ms), now].map((n) => match({ placement: 'fleet', now: n }))
  for (const r of picks) assert.equal(r.host, 'linux1')
  assert.deepEqual(picks[0], picks[2])
  assert.deepEqual(picks[1], picks[2])
})

test('R2 placement and submit agree on which workers can take an operation', () => {
  // (a) a protocol 2 worker with no operations list only cooks, as submit reads it
  const a = clone(facts)
  delete a.mac1.operations
  assert.deepEqual(capabilityProblems(a.mac1, 'cook'), [])
  assert.equal(match({ facts: a, placement: 'fleet:mac1' }).host, 'mac1')
  // (b) no defaults.protocol and a protocol 1 worker is still refused
  const inv = clone(inventory)
  delete inv.defaults.protocol
  const b = clone(facts)
  b.mac1.protocol = 1
  assert.deepEqual(capabilityProblems(b.mac1, 'cook'), ['worker does not speak protocol 2'])
  assert.equal(match({ inventory: inv, facts: b, placement: 'fleet:mac1' }).reasons.mac1, 'protocol')
  // defaults.protocol is an extra pin on top of the shared rule
  const pinned = clone(inventory)
  pinned.defaults.protocol = 3
  assert.equal(match({ inventory: pinned, placement: 'fleet:mac1' }).reasons.mac1, 'protocol')
  // across worker shapes and operations, placement accepts exactly what submit accepts
  const shapes = [{ protocol: 2 }, { protocol: 2, operations: ['cook'] }, { protocol: 2, operations: ['verify'] },
    { protocol: 2, operations: OPERATIONS }, { protocol: 1, operations: OPERATIONS }, { protocol: '2' }, { operations: ['cook'] }]
  for (const shape of shapes) {
    for (const op of OPERATIONS) {
      const f = clone(facts)
      delete f.mac1.protocol
      delete f.mac1.operations
      Object.assign(f.mac1, shape)
      const r = match({ inventory: inv, facts: f, placement: 'fleet:mac1', operation: op })
      const submitOk = capabilityProblems(f.mac1, op).length === 0
      assert.equal(r.decision === 'fleet', submitOk, `${JSON.stringify(shape)} ${op}`)
    }
  }
})

test('R2 workerCapabilityProblems in fleet.mjs is the rule submit uses', () => {
  assert.equal(typeof fleet.workerCapabilityProblems, 'function')
  for (const facts of [null, {}, { protocol: 1 }, { protocol: 2 }, { protocol: 2, operations: ['verify'] }]) {
    for (const op of [...OPERATIONS, 'deploy', undefined]) {
      assert.deepEqual(fleet.workerCapabilityProblems(facts, op), capabilityProblems(facts, op))
    }
  }
})

test('R3 a run longer than maxWallMinutes is refused wall', () => {
  assert.ok(REFUSALS.includes('wall'))
  assert.ok(REFUSALS.indexOf('wall') < REFUSALS.indexOf('capacity'))
  assert.equal(match({ placement: 'fleet:mac1', requires: { wallMinutes: 61 } }).reasons.mac1, 'wall')
  assert.equal(match({ placement: 'fleet:mac1', requires: { wallMinutes: 60 } }).host, 'mac1')
  // wall is reported before capacity
  assert.equal(match({ placement: 'fleet:mac1', requires: { wallMinutes: 61, cpu: 14 } }).reasons.mac1, 'wall')
  // no cap in the inventory means no wall limit
  const inv = clone(inventory)
  delete inv.defaults.maxWallMinutes
  assert.equal(match({ inventory: inv, placement: 'fleet:mac1', requires: { wallMinutes: 61 } }).host, 'mac1')
})

test('R4 a probed account the inventory does not list is refused account (OR8, OR20)', () => {
  const f = clone(facts)
  f.mac1.agents.claude.accounts.push('rogue')
  const rogue = { agent: 'claude', account: 'rogue' }
  assert.equal(match({ facts: f, placement: 'fleet:mac1', requires: rogue }).reasons?.mac1, 'account')
  // account is reported before tools
  assert.equal(match({ facts: f, placement: 'fleet:mac1', requires: { ...rogue, tools: ['none'] } }).reasons.mac1, 'account')
  // listed and probed still matches; an agent with no account named is not held to the list
  assert.equal(match({ facts: f, placement: 'fleet:mac1', requires: { agent: 'claude', account: 'second' } }).host, 'mac1')
  assert.equal(match({ facts: f, placement: 'fleet:mac1', requires: { agent: 'claude' } }).host, 'mac1')
  // a machine with no list for that agent leaves it to the probe
  const inv = clone(inventory)
  delete inv.machines.mac1.accounts.claude
  assert.equal(match({ inventory: inv, facts: f, placement: 'fleet:mac1', requires: rogue }).host, 'mac1')
})
