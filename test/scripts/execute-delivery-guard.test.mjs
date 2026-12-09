// Tests for the delivery-branch guard in the execute workflow. Each test runs the generated
// workflows/brigade-execute.js with an agent() stub, the same way execute-artifact-checks.test.mjs
// does, and reads the prompts the stewards and the cook are given.
//   G1  the first worktree step reads the delivery head, and the land prompt checks it in step 1c
//       before anything is rebased or merged
//   G2  after one landing, the next land prompt expects the end of the first landing's range
//   G3  a land result starting "delivery branch moved:" blocks the item with no landedRange
//   G4  the cook prompt tells the cook never to commit in the delivery worktree
//   G5  a run whose worktree step reported no head still lands, and its land prompt names no head
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const REPO = '/path/to/repo'
const DISH = '/path/to/dish'
const DELIVERY = `${REPO}/.brigade/worktrees/d`
const HEAD_0 = '1'.repeat(40)
const HEAD_1 = '2'.repeat(40)
const OTHER = '9'.repeat(40)

const pass = (slug) => ({ verdict: 'PASS', verdictPath: `${DISH}/reports/${slug}-verdict.md`, trivialOnly: false, findings: [] })

// Runs the workflow. `script` maps a label prefix to answers handed out in order; the last answer
// repeats. Every steward-create says it made the worktree and, unless `createDetail` (a string or
// a function that returns one) says otherwise, reports HEAD_0 as the delivery head.
async function run({ items = [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }], script = {}, createDetail = `created\ndelivery head: ${HEAD_0}` } = {}) {
  const calls = []
  const logs = []
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  const answer = (prefix, fallback) => {
    const q = queues[prefix]
    if (!q || !q.length) return fallback
    return q.length > 1 ? q.shift() : q[0]
  }
  const agent = async (prompt, opts) => {
    const label = opts.label
    calls.push({ label, prompt })
    const slug = label.split(':')[1]
    if (label.startsWith('steward-create:')) return { ok: true, detail: typeof createDetail === 'function' ? createDetail() : createDetail }
    if (label.startsWith('steward-land:')) return answer('steward-land:', { ok: true, detail: 'landed', landedRange: `${HEAD_0}..${HEAD_1}`, reconstructed: [] })
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: `wip/d/${slug}`, reportPath: `${DISH}/reports/${slug}-cook.md`, filesChanged: ['x.js'], summary: 's' }
    if (label.startsWith('inspect:')) return pass(slug)
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('steward') || label.startsWith('commit:')) return { ok: true, detail: 'ok' }
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: DISH, repoRoot: REPO, now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const prompt = (label) => (calls.find((c) => c.label === label) || {}).prompt
  return { ledger, calls, logs, prompt }
}

const flat = (s) => s.replace(/\s+/g, ' ')
const step1c = (land) => land.slice(land.indexOf('1c. Prove there is something to land'), land.indexOf('2. Rebase the item branch'))

test('G1: the first worktree step reads the delivery head and the land prompt checks it in step 1c', async () => {
  const { prompt, ledger } = await run()
  assert.equal(ledger.items[0].status, 'done')
  const create = prompt('steward-create:a')
  assert.ok(create.includes(`git -C ${DELIVERY} rev-parse HEAD`), create)
  assert.match(create, /delivery head: </)

  const land = prompt('steward-land:a')
  const c = step1c(land)
  assert.ok(c.length > 0, 'no step 1c in the land prompt')
  const read = c.indexOf(`git -C ${DELIVERY} rev-parse HEAD`)
  assert.ok(read >= 0, 'step 1c does not read the delivery head')
  // The head check comes first in step 1c, ahead of the item-branch commit check.
  assert.ok(read < c.indexOf('log --oneline'), 'the head check must come before the commit check')
  assert.ok(c.includes(HEAD_0), 'step 1c does not carry the expected head')
  assert.ok(c.includes(`delivery branch moved: expected ${HEAD_0}, found <`), c)
  assert.match(flat(c), /Do NOT rebase, merge or clean up anything/)
  // Nothing is rebased or merged before the check.
  assert.ok(land.indexOf(`rev-parse HEAD`) < land.indexOf('rebase feat/d'))
  assert.ok(land.indexOf(`rev-parse HEAD`) < land.indexOf('merge --ff-only'))
})

test('G2: after one landing, the next land prompt expects the end of its range', async () => {
  const { prompt, ledger } = await run({
    items: [
      { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
      { slug: 'b', status: 'todo', dependsOn: ['a'], heavy: false, packet: 'P' },
    ],
    script: { 'steward-land:': [{ ok: true, detail: 'landed', landedRange: `${HEAD_0}..${HEAD_1}`, reconstructed: [] }, { ok: true, detail: 'landed', landedRange: `${HEAD_1}..${OTHER}`, reconstructed: [] }] },
  })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done'])
  const second = step1c(prompt('steward-land:b'))
  assert.ok(second.includes(`delivery branch moved: expected ${HEAD_1}, found <`), second)
  assert.ok(!second.includes(HEAD_0), 'the second land prompt still expects the first head')
})

test('G2: a worktree step that runs after a landing does not reset the expected head', async () => {
  let creates = 0
  const items = [
    { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
    { slug: 'b', status: 'todo', dependsOn: ['a'], heavy: false, packet: 'P' },
  ]
  // b's worktree step reports another head. The run already knows where a's landing left the
  // branch, so that report must not replace it.
  const { prompt } = await run({ items, createDetail: () => `created\ndelivery head: ${creates++ === 0 ? HEAD_0 : OTHER}` })
  assert.equal(creates, 2)
  const land = step1c(prompt('steward-land:b'))
  assert.ok(land.includes(`expected ${HEAD_1}`), land)
  assert.ok(!land.includes(OTHER), land)
})

test('G3: a land result starting "delivery branch moved:" blocks the item with no landedRange', async () => {
  const moved = `delivery branch moved: expected ${HEAD_0}, found ${OTHER}`
  const { ledger, logs } = await run({ script: { 'steward-land:': [{ ok: false, detail: moved }] } })
  const item = ledger.items[0]
  assert.equal(item.status, 'blocked')
  assert.equal(item.blockedReason, moved)
  assert.equal(item.landedRange, null)
  assert.ok(logs.some((line) => line.includes(moved)), logs.join('\n'))

  // Even a steward that says ok next to that line has not landed anything the run can trust.
  const odd = await run({ script: { 'steward-land:': [{ ok: true, detail: moved, landedRange: `${OTHER}..${HEAD_1}` }] } })
  assert.equal(odd.ledger.items[0].status, 'blocked')
  assert.equal(odd.ledger.items[0].landedRange, null)
})

test('G3: after a moved result the next landing still expects the old head', async () => {
  const moved = `delivery branch moved: expected ${HEAD_0}, found ${OTHER}`
  const { prompt, ledger } = await run({
    items: [
      { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
      { slug: 'b', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
    ],
    script: { 'steward-land:': [{ ok: false, detail: moved }, { ok: false, detail: moved }] },
  })
  assert.deepEqual(ledger.items.map((i) => i.status), ['blocked', 'blocked'])
  assert.ok(step1c(prompt('steward-land:b')).includes(`expected ${HEAD_0}`))
})

test('G4: the cook prompt says never to commit in the delivery worktree', async () => {
  const { prompt } = await run()
  const cook = prompt('cook:a:0')
  assert.ok(cook.includes(`Never commit in the delivery worktree ${DELIVERY}; commit only on your branch in your worktree.`), cook)
})

test('G5: with no head reported, the item still lands and the land prompt names no expected head', async () => {
  const { prompt, ledger } = await run({ createDetail: 'created' })
  assert.equal(ledger.items[0].status, 'done')
  const c = step1c(prompt('steward-land:a'))
  assert.ok(c.includes(`git -C ${DELIVERY} rev-parse HEAD`), c)
  assert.doesNotMatch(c, /expected (null|undefined)/)
  assert.match(flat(c), /no expected delivery head/)
})
