// Tests for execute routing each item by its kind. One test per guarantee:
//   R1  the execute args accept `kind` on items
//   R2  a kinded item is cooked by its kind's agent, with its kind's gate in the cook prompt
//       and quoted to the inspector
//   R3  an item with no kind gets the legacy agent and the repo gate
//   R4  heavy: true on a kind starts its items on the kind's heavy ladder
//   R5  an item whose kind the station does not define stops the run before any dispatch,
//       naming the item and the kind
//   R6  an item can name its own station, resolved once by the planner and reused
//   R7  the event lines carry v 1 and a seq that continues across resumes
//   R8  worktree creation and removal go through makeWorkspace and releaseWorkspace
//   R9  a kind with no gate runs its item station's gate, and the item gets its station's
//       prompt additions, not the dish's
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

// Runs the generated execute workflow with an agent() stub. `answers` can override the stub's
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
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/path/to/dish/reports/a-verdict.md', trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('busser:')) return { ok: true, detail: 'nothing to remove' }
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
    ...extraArgs,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls, logs, labels: calls.map((c) => c.label) }
}

const validateArgs = new Function(fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8') + '; return validateArgs')()
const ARGS_EXECUTE = new Function(fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8') + '; return ARGS_EXECUTE')()

const STATION = {
  config: {
    station: 'render',
    kinds: [
      { id: 'clip', enabled: true, agent: 'acme:clip-cook', heavy: false, gate: ['clip-check --strict'] },
      { id: 'layout', enabled: true, agent: 'acme:layout-cook', heavyAgent: 'acme:layout-cook-heavy', heavy: true },
      { id: 'feature', enabled: false },
    ],
  },
}

test('R1: execute args accept kind on items', () => {
  const args = {
    dishDir: '/d', repoRoot: '/r', now: 'n', deliveryBranch: 'b', deliverySlug: 's', gate: [],
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip' }],
  }
  assert.deepEqual(validateArgs(ARGS_EXECUTE, args), { ok: true, errors: [], unknown: [] })
})

test('R2: a kinded item goes to its kind agent with its kind gate', async () => {
  const { ledger, calls } = await run({ overrides: STATION, items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip' }] })
  assert.equal(ledger.items[0].status, 'done')
  const cook = calls.find((c) => c.label === 'cook:a:0')
  assert.equal(cook.opts.agentType, 'acme:clip-cook')
  assert.ok(cook.prompt.includes('Verification gate — run every command, paste the real output as evidence:\n  clip-check --strict\n'))
  assert.ok(!cook.prompt.includes('repo-gate'))
  const inspect = calls.find((c) => c.label === 'inspect:a:0')
  assert.ok(inspect.prompt.includes('Verification gate the cook should have run — check the evidence is real, not paraphrased:\n  clip-check --strict\n'))
  assert.ok(!inspect.prompt.includes('repo-gate'))
})

test('R3: an item with no kind gets the legacy agent and the repo gate', async () => {
  const { calls } = await run({ overrides: STATION })
  const cook = calls.find((c) => c.label === 'cook:a:0')
  assert.equal(cook.opts.agentType, 'brigade:brigade-cook')
  assert.ok(cook.prompt.includes('paste the real output as evidence:\n  repo-gate\n'))
  assert.ok(calls.find((c) => c.label === 'inspect:a:0').prompt.includes('not paraphrased:\n  repo-gate\n'))
})

test('R4: a heavy kind starts on its heavy ladder', async () => {
  const { calls } = await run({ overrides: STATION, items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'layout' }] })
  const cook = calls.find((c) => c.label === 'cook:a:0')
  assert.equal(cook.opts.agentType, 'acme:layout-cook-heavy')
  // No gate of its own, so the repo gate.
  assert.ok(cook.prompt.includes('evidence:\n  repo-gate\n'))
})

test('R5: an unknown kind is refused before any dispatch', async () => {
  const { ledger, calls, logs } = await run({ overrides: STATION, items: [
    { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip' },
    { slug: 'b', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'sound' },
  ] })
  assert.equal(calls.length, 0)
  assert.equal(ledger.stoppedEarly, true)
  assert.match(ledger.reason, /item b has kind "sound", which the station does not define \(known kinds: clip, layout\)/)
  assert.ok(logs.some((l) => l.includes('item b has kind "sound"')))
  // With no station kinds at all, any kind is refused the same way.
  const none = await run({ items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip' }] })
  assert.equal(none.calls.length, 0)
  assert.match(none.ledger.reason, /item a has kind "clip", which the station does not define \(it defines no kinds\)/)
})

test('R6: an item can run in another station, resolved once and reused', async () => {
  const media = { config: { station: 'media', kinds: [{ id: 'edit', enabled: true, agent: 'acme:media-cook', gate: ['media-check'] }], models: { inspector: 'acme:media-inspector' } } }
  const items = [
    { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip' },
    { slug: 'b', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'edit', station: 'media' },
    { slug: 'c', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'edit', station: 'media' },
  ]
  const { calls, ledger } = await run({ overrides: STATION, station: 'render', stations: { media }, items })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done', 'done'])
  const by = (label) => calls.find((c) => c.label === label)
  assert.equal(by('cook:a:0').opts.agentType, 'acme:clip-cook')
  assert.equal(by('inspect:a:0').opts.agentType, 'brigade:brigade-inspector')
  assert.equal(by('cook:b:0').opts.agentType, 'acme:media-cook')
  assert.ok(by('cook:b:0').prompt.includes('evidence:\n  media-check\n'))
  assert.equal(by('inspect:c:0').opts.agentType, 'acme:media-inspector')
  // A station nobody resolved stops the run before any dispatch.
  const missing = await run({ overrides: STATION, station: 'render', items: [{ ...items[1] }] })
  assert.equal(missing.calls.length, 0)
  assert.match(missing.ledger.reason, /item b has station "media", which was not resolved/)
})

test('R7: events carry v 1, the dish and a seq that continues from eventSeq', async () => {
  const items = [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }]
  const first = await run({ items }, { 'inspect:': (() => { let n = 0; return () => (n++ === 0
    ? { verdict: 'FAIL', verdictPath: '/v', trivialOnly: false, findings: [{ id: 'F1', severity: 'high', location: 'x:1', summary: 's' }] }
    : { verdict: 'PASS', verdictPath: '/v', trivialOnly: false, findings: [] }) })() })
  const events = first.ledger.events
  assert.deepEqual(events.map((e) => [e.seq, e.event, e.attempt, e.status]), [
    [1, 'dispatched', 1, 'cooking'], [2, 'verdict', 1, 'FAIL'], [3, 'rework', 2, 'cooking'], [4, 'verdict', 2, 'PASS'], [5, 'landed', 2, 'done'],
  ])
  for (const e of events) {
    assert.equal(e.v, 1)
    assert.equal(e.dish, 'dish')
    assert.equal(e.item, 'a')
    assert.equal(e.ts, '2026-01-01T00:00:00Z')
    assert.deepEqual(Object.keys(e).filter((k) => !['v', 'dish', 'seq', 'event', 'role', 'item', 'attempt', 'station', 'kind', 'status', 'artifactPath', 'ts'].includes(k)), [])
  }
  assert.equal(events[0].artifactPath, '/path/to/repo/.brigade/dishes/dish/reports/a-cook.md')
  // A resumed run continues after the last seq on disk, so (dish, seq) never repeats.
  const resumed = await run({ items, eventSeq: 5 })
  assert.deepEqual(resumed.ledger.events.map((e) => e.seq), [6, 7, 8])
  // A failed item says so.
  const blocked = await run({ items }, { 'cook:': { status: 'blocked', attempt: 1, branch: 'b', reportPath: '/r', filesChanged: [], summary: 's', blockedReason: 'no' } })
  assert.equal(blocked.ledger.events.at(-1).event, 'failed')
})

test('R9: a kind with no gate runs its item station\'s gate and gets that station\'s companions', async () => {
  const java = {
    config: { station: 'java', gate: ['mvn -q verify'], kinds: [{ id: 'service', agent: 'acme:java-cook' }] },
    prompts: { cook: ['JAVA COMPANION: follow the java packet rules.'], inspector: ['JAVA INSPECTOR NOTE'] },
  }
  const items = [
    { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
    { slug: 'j', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'service', station: 'java' },
  ]
  const { calls, ledger } = await run({ station: 'code', stations: { java }, promptOverrides: { cook: ['CODE COMPANION'] }, items })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done'])
  const cookJ = calls.find((c) => c.label === 'cook:j:0').prompt
  assert.ok(cookJ.includes('evidence:\n  mvn -q verify\n'))
  assert.ok(!cookJ.includes('repo-gate'))
  assert.ok(cookJ.includes('JAVA COMPANION'))
  assert.ok(!cookJ.includes('CODE COMPANION'))
  assert.ok(calls.find((c) => c.label === 'inspect:j:0').prompt.includes('JAVA INSPECTOR NOTE'))
  const cookA = calls.find((c) => c.label === 'cook:a:0').prompt
  assert.ok(cookA.includes('evidence:\n  repo-gate\n'))
  assert.ok(cookA.includes('CODE COMPANION'))
  assert.ok(!cookA.includes('JAVA COMPANION'))
  // A station that sets no gate falls back to the dish's.
  const bare = await run({ station: 'code', stations: { java: { config: { kinds: [{ id: 'service', agent: 'acme:java-cook' }] } } }, items: [items[1]] })
  assert.ok(bare.calls.find((c) => c.label === 'cook:j:0').prompt.includes('evidence:\n  repo-gate\n'))
})

test('R8: worktrees are made and released through one place', () => {
  const src = fs.readFileSync(path.join(ROOT, 'workflows', 'src', 'brigade-execute.js'), 'utf8')
  assert.equal((src.match(/worktree add/g) || []).length, 1)
  assert.equal((src.match(/worktree remove/g) || []).length, 1)
  assert.match(src, /const makeWorkspace = \(item\) =>[\s\S]*?worktree add/)
  assert.match(src, /const releaseWorkspace = \(path\) => `git -C \$\{A\.repoRoot\} worktree remove/)
})
