// Tests for execute keeping items inside shared resources' capacity and budgets. One test per
// guarantee:
//   X1  two items needing a capacity-1 resource never cook at once
//   X2  counts start from brigade-coord res-status --json: other dishes' holds and spent budget
//       count, this dish's own leftover holds do not
//   X3  a cook that dies or hits its turn cap gets its leases released by a steward; a proxy
//       keeps its own; a refused acquire blocks the item and is never retried
//   X4  an item waiting longer than leases.waitMinutes on other dishes is blocked
//   X5  an exhausted budget blocks only the items that draw on it, and the dish carries on
//   X6  cook prompts carry the res-acquire and res-release lines; an item with no resources
//       gets exactly the prompt it got before
//   X7  an unknown resource, or a record that disagrees with the plan, stops the item before dispatch
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const DISH_DIR = '/path/to/repo/.brigade/dishes/dish'
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

// Runs the generated execute workflow with an agent() stub. `answers` overrides the stub's
// answer by label prefix; every call is recorded with its label, prompt and options.
async function run(extraArgs = {}, answers = {}) {
  const calls = []
  const logs = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt, opts })
    const label = opts.label
    for (const prefix of Object.keys(answers)) {
      if (label.startsWith(prefix)) {
        const a = answers[prefix]
        if (a instanceof Error) throw a
        return typeof a === 'function' ? a(prompt, opts) : a
      }
    }
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('commit:')) return { ok: true, detail: 'nothing to commit' }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/v.md', trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('resources:release:')) return { ok: true, detail: 'released' }
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: DISH_DIR, repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 4, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
    ...extraArgs,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls, logs, labels: calls.map((c) => c.label) }
}

const item = (slug, resources, extra = {}) => ({ slug, status: 'todo', dependsOn: [], heavy: false, packet: `packet ${slug}`, ...(resources ? { resources } : {}), ...extra })
const gpuStation = (extra = {}) => ({ config: { resources: [{ name: 'gpu', kind: 'capacity', limit: 1, unit: 'slots' }], ...extra } })
const statusWith = (resources) => ({ resources })
const gpuRecord = (holds) => ({ name: 'gpu', kind: 'capacity', limit: 1, unit: 'slots', used: holds.length, remaining: 1 - holds.length, holds })

// A cook stub that stays busy for a few ticks and records how many resource cooks overlap.
function overlapCook() {
  const seen = { active: 0, max: 0 }
  const cook = async (prompt) => {
    const leased = prompt.includes('res-acquire gpu')
    if (leased) seen.active += 1
    seen.max = Math.max(seen.max, seen.active)
    await tick()
    await tick()
    if (leased) seen.active -= 1
    return { status: 'done', attempt: 1, branch: 'wip/d/x', reportPath: '/r.md', filesChanged: [], summary: 's' }
  }
  return { seen, cook }
}

test('X1: two items needing a capacity-1 resource never cook at once', async () => {
  const { seen, cook } = overlapCook()
  const { ledger, logs } = await run({
    overrides: gpuStation(),
    items: [item('a', [{ name: 'gpu', amount: 1 }]), item('b', [{ name: 'gpu', amount: 1 }]), item('c')],
  }, { 'cook:': cook })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done', 'done'])
  assert.equal(seen.max, 1)
  assert.ok(logs.some((l) => /waits for gpu, held by another item of this dish/.test(l)), logs.join('\n'))
})

test('X1: a capacity of 2 lets two items cook together and holds the third back', async () => {
  const { seen, cook } = overlapCook()
  const { ledger } = await run({
    overrides: { config: { resources: [{ name: 'gpu', kind: 'capacity', limit: 2 }] } },
    items: ['a', 'b', 'c'].map((s) => item(s, [{ name: 'gpu', amount: 1 }])),
  }, { 'cook:': cook })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done', 'done'])
  assert.equal(seen.max, 2)
})

test('X2: counts start from res-status; another dish\'s hold blocks, this dish\'s own leftover does not', async () => {
  const other = { owner: 'other-dish', amount: 1, run_dir: '/path/to/repo/.brigade/dishes/other-dish/runs/x' }
  const own = { owner: 'dish', amount: 1, run_dir: `${DISH_DIR}/runs/a` }
  const held = await run({
    overrides: { config: { ...gpuStation().config, leases: { waitMinutes: 5 } } },
    resourceStatus: statusWith([gpuRecord([other])]),
    items: [item('a', [{ name: 'gpu', amount: 1 }])],
  }, { 'resources:poll:': { ok: true, detail: JSON.stringify(statusWith([gpuRecord([other])])) } })
  assert.equal(held.ledger.items[0].status, 'blocked')
  assert.ok(!held.labels.some((l) => l.startsWith('cook:')))
  const leftover = await run({
    overrides: gpuStation(),
    resourceStatus: statusWith([gpuRecord([own])]),
    items: [item('a', [{ name: 'gpu', amount: 1 }])],
  })
  assert.equal(leftover.ledger.items[0].status, 'done')
})

test('X2: a budget already partly spent in res-status counts toward the limit', async () => {
  const spent = { name: 'dish.gpu-hours', kind: 'budget', limit: 10, unit: 'hours', used: 9, drawn: 9, remaining: 1, holds: [] }
  const { ledger, labels } = await run({
    budgets: [{ name: 'gpu-hours', limit: 10, unit: 'hours' }],
    resourceStatus: statusWith([spent]),
    items: [item('a', [{ name: 'gpu-hours', amount: 2 }])],
  })
  assert.equal(ledger.items[0].status, 'blocked')
  assert.match(ledger.items[0].blockedReason, /budget gpu-hours is spent: 1 of 10 hours left, and the item needs 2/)
  assert.ok(!labels.some((l) => l.startsWith('steward-create:') || l.startsWith('cook:')))
})

test('R9: a budget another dish has reserved makes the item wait, not get dispatched and refused', async () => {
  const hold = { owner: 'other-dish', amount: 8, state: 'reserved', run_dir: '/elsewhere/run' }
  const record = (holds, reserved) => ({ name: 'dish.gpu-hours', kind: 'budget', limit: 10, unit: 'hours', used: 0, drawn: 0, reserved, remaining: 10 - reserved, holds })
  let polls = 0
  const poll = () => {
    polls += 1
    return { ok: true, detail: JSON.stringify(statusWith([polls < 2 ? record([hold], 8) : record([], 0)])) }
  }
  const args = {
    budgets: [{ name: 'gpu-hours', limit: 10, unit: 'hours' }],
    resourceStatus: statusWith([record([hold], 8)]),
    items: [item('a', [{ name: 'gpu-hours', amount: 4 }])],
  }
  const waited = await run(args, { 'resources:poll:': poll })
  assert.equal(waited.ledger.items[0].status, 'done')
  assert.equal(polls, 2)
  assert.ok(waited.labels.findIndex((l) => l.startsWith('resources:poll:')) < waited.labels.findIndex((l) => l.startsWith('cook:')))
  const stuck = await run(args, { 'resources:poll:': { ok: true, detail: JSON.stringify(statusWith([record([hold], 8)])) } })
  assert.equal(stuck.ledger.items[0].status, 'blocked')
  assert.match(stuck.ledger.items[0].blockedReason, /waited 30 minutes for gpu-hours, held by other dishes/)
  assert.ok(!stuck.labels.some((l) => l.startsWith('cook:')))
})

test('X3: a cook that ends without a result gets its leases released by a steward', async () => {
  for (const failure of [new Error('agent hit maxTurns'), null]) {
    const { calls, ledger } = await run({ overrides: gpuStation(), items: [item('a', [{ name: 'gpu', amount: 1 }])] }, {
      'cook:a:0': failure instanceof Error ? failure : () => null,
    })
    const release = calls.find((c) => c.label === 'resources:release:a:0')
    assert.ok(release, `no release steward after ${failure}`)
    assert.ok(release.prompt.includes(`"\${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" --repo '/path/to/repo' res-release gpu dish --run-dir '${DISH_DIR}/runs/a'`), release.prompt)
    assert.equal(ledger.items[0].status, 'done')
  }
})

test('X3: a proxy keeps its own leases, and a cook that finished needs no cleanup', async () => {
  const proxyStation = gpuStation({ kinds: [{ id: 'render', agent: 'acme:render-proxy' }] })
  const proxy = await run({ overrides: proxyStation, items: [item('a', [{ name: 'gpu', amount: 1 }], { kind: 'render' })] }, { 'cook:a:0': () => null })
  assert.ok(!proxy.labels.some((l) => l.startsWith('resources:release:')))
  const fine = await run({ overrides: gpuStation(), items: [item('a', [{ name: 'gpu', amount: 1 }])] })
  assert.ok(!fine.labels.some((l) => l.startsWith('resources:release:')))
})

test('X3: a refused acquire blocks the item and is never retried', async () => {
  const { ledger, labels } = await run({ overrides: gpuStation(), items: [item('a', [{ name: 'gpu', amount: 1 }]), item('b')] }, {
    'cook:a:': { status: 'blocked', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's', blockedReason: 'resource refused: gpu held by other-dish' },
  })
  assert.equal(ledger.items[0].status, 'blocked')
  assert.match(ledger.items[0].blockedReason, /^resource refused:/)
  assert.equal(labels.filter((l) => l.startsWith('cook:a:')).length, 1)
  assert.equal(ledger.items[1].status, 'done')
})

test('X4: waiting on other dishes past leases.waitMinutes blocks the item', async () => {
  const other = { owner: 'other-dish', amount: 1, run_dir: '/elsewhere/run' }
  const stillHeld = { ok: true, detail: JSON.stringify(statusWith([gpuRecord([other])])) }
  const { ledger, labels, calls } = await run({
    overrides: { config: { ...gpuStation().config, leases: { waitMinutes: 12 } } },
    resourceStatus: statusWith([gpuRecord([other])]),
    items: [item('a', [{ name: 'gpu', amount: 1 }]), item('b')],
  }, { 'resources:poll:': stillHeld })
  assert.equal(ledger.items[0].status, 'blocked')
  assert.match(ledger.items[0].blockedReason, /waited 15 minutes for gpu, held by other dishes \(leases\.waitMinutes is 12\)/)
  assert.equal(labels.filter((l) => l.startsWith('resources:poll:')).length, 3)
  assert.match(calls.find((c) => c.label.startsWith('resources:poll:')).prompt, /sleep 300; .*res-status --json/)
  assert.equal(ledger.items[1].status, 'done')
})

test('X4: the default wait is 30 minutes, and a hold that frees up lets the item run', async () => {
  const other = { owner: 'other-dish', amount: 1, run_dir: '/elsewhere/run' }
  let polls = 0
  const poll = () => {
    polls += 1
    return { ok: true, detail: JSON.stringify(statusWith([gpuRecord(polls < 2 ? [other] : [])])) }
  }
  const freed = await run({ overrides: gpuStation(), resourceStatus: statusWith([gpuRecord([other])]), items: [item('a', [{ name: 'gpu', amount: 1 }])] }, { 'resources:poll:': poll })
  assert.equal(freed.ledger.items[0].status, 'done')
  assert.equal(polls, 2)
  const stuck = await run({ overrides: gpuStation(), resourceStatus: statusWith([gpuRecord([other])]), items: [item('a', [{ name: 'gpu', amount: 1 }])] }, {
    'resources:poll:': { ok: true, detail: JSON.stringify(statusWith([gpuRecord([other])])) },
  })
  assert.equal(stuck.labels.filter((l) => l.startsWith('resources:poll:')).length, 6)
  assert.match(stuck.ledger.items[0].blockedReason, /waited 30 minutes/)
})

test('X5: an exhausted budget blocks the items that draw on it and the dish continues', async () => {
  const { ledger, labels } = await run({
    maxParallel: 1,
    budgets: [{ name: 'dollars', limit: 10, unit: 'usd' }],
    items: [item('a', [{ name: 'dollars', amount: 6 }]), item('b', [{ name: 'dollars', amount: 6 }], { dependsOn: ['a'] }), item('c')],
  })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'blocked', 'done'])
  assert.match(ledger.items[1].blockedReason, /budget dollars is spent: 4 of 10 usd left, and the item needs 6/)
  assert.equal(ledger.stoppedEarly, false)
  assert.ok(!labels.includes('steward-create:b'))
})

test('X6: the cook prompt carries the lease lines; an item without resources reads as before', async () => {
  const withRes = await run({
    validator: '/opt/brigade/scripts/brigade-validate',
    overrides: gpuStation(),
    budgets: [{ name: 'gpu-hours', limit: 20, unit: 'hours' }],
    items: [item('a', [{ name: 'gpu', amount: 1 }, { name: 'gpu-hours', amount: 2 }]), item('b')],
  })
  const cookA = withRes.calls.find((c) => c.label === 'cook:a:0').prompt
  assert.ok(cookA.includes(`'/opt/brigade/scripts/brigade-coord' --repo '/path/to/repo' res-acquire gpu dish --kind capacity --amount 1 --limit 1 --unit 'slots' --run-dir '${DISH_DIR}/runs/a'`), cookA)
  assert.ok(cookA.includes(`res-acquire dish.gpu-hours dish --kind budget --amount 2 --limit 20 --unit 'hours' --run-dir '${DISH_DIR}/runs/a'`))
  assert.ok(cookA.includes(`'/opt/brigade/scripts/brigade-coord' --repo '/path/to/repo' res-release gpu dish --run-dir '${DISH_DIR}/runs/a'`))
  assert.match(cookA, /Never retry a refused acquire/)
  const cookB = withRes.calls.find((c) => c.label === 'cook:b:0').prompt
  const plain = await run({ validator: '/opt/brigade/scripts/brigade-validate', items: [item('b')] })
  assert.equal(cookB, plain.calls.find((c) => c.label === 'cook:b:0').prompt)
  assert.doesNotMatch(cookB, /res-acquire|SHARED RESOURCES/)
})

test('X7: an unknown resource stops the run before dispatch, and a disagreeing record blocks the item', async () => {
  const unknown = await run({ items: [item('a', [{ name: 'gpu', amount: 1 }])] })
  assert.equal(unknown.ledger.stoppedEarly, true)
  assert.match(unknown.ledger.reason, /item a uses resource "gpu", which no plan budget or station resource defines/)
  assert.deepEqual(unknown.labels, [])
  const disagree = await run({
    overrides: gpuStation(),
    resourceStatus: statusWith([{ name: 'gpu', kind: 'capacity', limit: 4, unit: 'slots', used: 0, remaining: 4, holds: [] }]),
    items: [item('a', [{ name: 'gpu', amount: 1 }]), item('b')],
  })
  assert.equal(disagree.ledger.items[0].status, 'blocked')
  assert.match(disagree.ledger.items[0].blockedReason, /resource gpu is recorded as capacity with limit 4 slots, but this dish declares capacity with limit 1 slots/)
  assert.equal(disagree.ledger.items[1].status, 'done')
})

test('X7: the execute args accept budgets and resourceStatus', () => {
  const config = fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8')
  const ARGS_EXECUTE = new Function(`${config}; return ARGS_EXECUTE`)()
  assert.equal(ARGS_EXECUTE.optional.budgets, 'array')
  assert.equal(ARGS_EXECUTE.optional.resourceStatus, 'object')
})
