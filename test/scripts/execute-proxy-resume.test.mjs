// Tests for execute running job items through a proxy: launch returns at once with the item
// running, a later call resumes it from its run folder, and a failed run fails its item with the
// run's state. One test per guarantee:
//   J1  the execute args accept resume, a list of run folders
//   J2  a kind whose agent is the proxy launches through the proxy, returns running with a run
//       folder under the dish's runs/, and dispatches no worktree, cook, inspector or landing
//   J3  the launch and resume prompts carry the res-acquire and res-release lines for the item's
//       resources, with the kind, limit and unit from the station
//   J4  resume dispatches the proxy in resume mode, then the inspector, and a PASS makes it done
//   J5  resume of a changed recipe fails the item and names recipe_sha256
//   J6  a second resume of the same run gives the same prompts and the same result
//   J7  a dead, stalled or timed-out run fails the item with that state and retries nothing;
//       the next rung is only offered, and the last rung blocks with the ladder exhausted
//   J8  a running item that is not resumed is left alone
//   J9  a proxy item with no recipe_sha256, or a resume folder that matches no item, stops the
//       run before any dispatch
//   J10 models.proxy points the proxy rung at another agent
// Run with node --test test/scripts/*.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8').replace('export const meta', 'const meta')
const CONFIG = fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8')
const validateArgs = new Function(CONFIG + '; return validateArgs')()
const ARGS_EXECUTE = new Function(CONFIG + '; return ARGS_EXECUTE')()

const DISH = '/path/to/repo/.brigade/dishes/acme'
const SHA = 'a'.repeat(64)
const STATION = {
  config: {
    station: 'media',
    kinds: [{ id: 'render', agent: 'brigade:brigade-proxy', heavyAgent: 'brigade:brigade-proxy-heavy' }],
    resources: [{ name: 'gpu', kind: 'capacity', limit: 2, unit: 'slots' }],
  },
}
const ITEM = { slug: 'clip', status: 'todo', dependsOn: [], heavy: false, kind: 'render', packet: 'Render the clip.', recipe: DISH + '/recipes/clip.md', recipe_sha256: SHA, resources: [{ name: 'gpu', amount: 1 }] }

async function run(extra = {}, answers = {}) {
  const calls = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt, agentType: opts.agentType })
    for (const prefix of Object.keys(answers)) {
      if (opts.label.startsWith(prefix)) {
        const a = answers[prefix]
        return typeof a === 'function' ? a(prompt, opts) : a
      }
    }
    if (opts.label.startsWith('proxy-launch:')) return { status: 'running', runDir: 'x', detail: 'started' }
    if (opts.label.startsWith('proxy-resume:')) return { status: 'done', runDir: 'x', state: 'done', reportPath: 'r', detail: 'measured' }
    if (opts.label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: 'v', trivialOnly: false, findings: [] }
    throw new Error('unexpected agent call ' + opts.label)
  }
  const args = {
    dishDir: DISH, repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star', deliverySlug: 'acme',
    deliveryBranch: 'feat/acme', gate: ['repo-gate'], maxParallel: 1, overrides: STATION, promptOverrides: {}, station: 'media',
    items: [ITEM], ...extra,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls, labels: calls.map((c) => c.label) }
}

const RUN_DIR = DISH + '/runs/clip-20260101T000000Z-a1'
const running = (fields = {}) => ({ ...ITEM, status: 'running', runDir: RUN_DIR, ...fields })

test('J1: the execute args accept resume as a list of run folders', () => {
  const base = { dishDir: '/d', repoRoot: '/r', now: 'n', deliveryBranch: 'b', deliverySlug: 's', gate: [], items: [] }
  assert.deepEqual(validateArgs(ARGS_EXECUTE, { ...base, resume: ['/d/runs/x'] }), { ok: true, errors: [], unknown: [] })
  assert.equal(validateArgs(ARGS_EXECUTE, { ...base, resume: '/d/runs/x' }).ok, false)
})

test('J2: a proxy kind launches and returns running without cooking or landing', async () => {
  const { ledger, labels, calls } = await run()
  assert.deepEqual(labels, ['proxy-launch:clip:0'])
  assert.equal(calls[0].agentType, 'brigade:brigade-proxy')
  const item = ledger.items[0]
  assert.equal(item.status, 'running')
  assert.equal(item.runDir, RUN_DIR)
  assert.ok(ledger.events.some((e) => e.event === 'dispatched' && e.status === 'running' && e.item === 'clip'))
  assert.match(calls[0].prompt, /LAUNCH mode/)
  assert.match(calls[0].prompt, new RegExp('recipe_sha256 \\(locked with the approved plan\\): ' + SHA))
})

test('J3: launch and resume prompts carry the lease lines for the item resources', async () => {
  const launch = (await run()).calls[0].prompt
  assert.match(launch, /brigade-coord res-acquire 'gpu' acme --kind capacity --amount 1 --limit 2 --unit 'slots' --run-dir '[^']*clip-20260101T000000Z-a1'/)
  assert.match(launch, /brigade-coord res-release 'gpu' acme --run-dir '[^']*clip-20260101T000000Z-a1'/)
  const resume = (await run({ items: [running()], resume: [RUN_DIR] })).calls[0].prompt
  assert.match(resume, /brigade-coord res-release 'gpu' acme --run-dir/)
})

test('J4: resume runs the proxy in resume mode, then the inspector, and PASS makes it done', async () => {
  const { ledger, labels, calls } = await run({ items: [running()], resume: [RUN_DIR] })
  assert.deepEqual(labels, ['proxy-resume:clip:0', 'inspect:clip:proxy'])
  assert.match(calls[0].prompt, /RESUME mode/)
  assert.match(calls[0].prompt, new RegExp('Write your proxy report to: ' + DISH + '/reports/clip-proxy.md'))
  assert.equal(calls[1].agentType, 'brigade:brigade-inspector')
  assert.equal(ledger.items[0].status, 'done')
  assert.equal(ledger.items[0].reportPath, DISH + '/reports/clip-proxy.md')
})

test('J5: resume of a changed recipe fails the item and names recipe_sha256', async () => {
  const { ledger, labels } = await run({ items: [running()], resume: [RUN_DIR] }, {
    'proxy-resume:': { status: 'failed', runDir: RUN_DIR, state: 'done', reason: 'recipe-changed', detail: 'hash differs' },
  })
  assert.deepEqual(labels, ['proxy-resume:clip:0'])
  assert.equal(ledger.items[0].status, 'failed')
  assert.match(ledger.items[0].blockedReason, /recipe_sha256/)
})

test('J6: a second resume of the same run gives the same prompts and the same result', async () => {
  const first = await run({ items: [running()], resume: [RUN_DIR] })
  const second = await run({ items: [running()], resume: [RUN_DIR] })
  assert.deepEqual(second.calls.map((c) => c.prompt), first.calls.map((c) => c.prompt))
  assert.deepEqual(second.ledger, first.ledger)
})

for (const state of ['dead', 'stalled', 'timed-out']) {
  test('J7: a ' + state + ' run fails the item with that state and retries nothing', async () => {
    const { ledger, labels } = await run({ items: [running()], resume: [RUN_DIR] }, {
      'proxy-resume:': { status: 'failed', runDir: RUN_DIR, state, detail: 'job ' + state },
    })
    assert.deepEqual(labels, ['proxy-resume:clip:0'])
    const item = ledger.items[0]
    assert.equal(item.status, 'failed')
    assert.equal(item.runState, state)
    assert.equal(item.nextAttempt, 2)
    assert.ok(ledger.events.some((e) => e.event === 'failed' && e.item === 'clip'))
  })
}

test('J7: a failed run on the last rung blocks with the ladder exhausted, on the heavy proxy', async () => {
  const { ledger, calls } = await run({ items: [running({ attempt: 3 })], resume: [RUN_DIR] }, {
    'proxy-resume:': { status: 'failed', runDir: RUN_DIR, state: 'dead', detail: 'gone' },
  })
  assert.equal(calls[0].agentType, 'brigade:brigade-proxy-heavy')
  assert.equal(ledger.items[0].status, 'blocked')
  assert.equal(ledger.items[0].runState, 'dead')
  assert.equal(ledger.items[0].nextAttempt, null)
  assert.match(ledger.items[0].blockedReason, /ladder is exhausted/)
})

test('J8: a running item that is not resumed is left alone', async () => {
  const { ledger, labels } = await run({ items: [running()] })
  assert.deepEqual(labels, [])
  assert.equal(ledger.items[0].status, 'running')
  assert.equal(ledger.items[0].runDir, RUN_DIR)
})

test('J9: a missing recipe_sha256 or an unmatched resume folder stops before any dispatch', async () => {
  const noSha = await run({ items: [{ ...ITEM, recipe_sha256: undefined }] })
  assert.deepEqual(noSha.labels, [])
  assert.equal(noSha.ledger.stoppedEarly, true)
  assert.match(noSha.ledger.reason, /recipe_sha256/)
  const stray = await run({ items: [running()], resume: [DISH + '/runs/other-1'] })
  assert.deepEqual(stray.labels, [])
  assert.match(stray.ledger.reason, /matches no proxy item/)
})

test('J10: models.proxy points the proxy rung at another agent', async () => {
  const overrides = { config: { ...STATION.config, models: { proxy: 'acme:job-runner' } } }
  const { calls } = await run({ overrides })
  assert.equal(calls[0].agentType, 'acme:job-runner')
})
