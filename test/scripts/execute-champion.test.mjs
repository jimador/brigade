// Tests for execute's champion review: blind comparison for items whose kind compares.
//   C1  no comparison when a metric gate fails, and the item still lands
//   C2  one judge per station lens, with the sides the sealed pairing hands back, and no
//       recipe id or pairing path in what a judge sees
//   C3  decide and record run inside the land lock and the champion:<target> lease
//   C4  a compare.command judge: exit 0 counts, exit 2 fails the item, exit 3 skips; no agent judge
//   C5  requireLabels: a missing label goes to the fallback judge, or skips without one
//   C6  the returned summary carries champion_review; a run with no comparing item has none
// Run with node --test test/scripts/execute-champion.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(extraArgs = {}, answers = {}) {
  const calls = []
  const timeline = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt, opts })
    const label = opts.label
    for (const prefix of Object.keys(answers)) {
      if (label.startsWith(prefix)) {
        const a = answers[prefix]
        return typeof a === 'function' ? a(prompt, opts, timeline) : a
      }
    }
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) {
      timeline.push('land-start:' + label.split(':')[1])
      await sleep(5)
      timeline.push('land-end:' + label.split(':')[1])
      return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (label.startsWith('commit:')) return { ok: true, detail: 'nothing to commit' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/v.md', trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('champion-prepare:')) return { ok: true, gates: 'pass', gateDetail: 'all gates pass', champion: 'recipe-old', pairing: '/path/to/repo/.brigade/dishes/dish/compare/a/pairing.json', pairs: [{ pair_id: 'q1', a_pack: '/path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-A', b_pack: '/path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-B' }], missingLabel: null, detail: 'sealed' }
    if (label.startsWith('compare:')) return { verdict: 'PASS', verdictPath: '/c.md', trivialOnly: false, findings: [], comparison: { a: 'A', b: 'B', scores: [{ dimension: 'look', a: 4, b: 3 }], blockers: [], outcome: 'WIN' } }
    if (label.startsWith('judge-command:')) return { exitCode: 0, valid: true, outcome: 'WIN', detail: 'ok' }
    if (label.startsWith('champion-promote:')) {
      timeline.push('promote-start')
      await sleep(10)
      timeline.push('promote-end')
      return { ok: true, outcome: 'WIN', champion: 'recipe-new', previous: 'recipe-old', detail: 'promoted' }
    }
    throw new Error('unexpected agent call ' + label)
  }
  const args = {
    dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 2, overrides: STATION(), promptOverrides: {},
    items: [ITEM()],
    ...extraArgs,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const logs = []
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls, timeline, logs, labels: calls.map((c) => c.label) }
}

function STATION({ compare = 'champion', lenses = [{ id: 'look', title: 'Look', lens: 'How it looks' }, { id: 'pace', title: 'Pace', lens: 'How it moves' }], gating = false } = {}) {
  return {
    config: {
      station: 'acme-render',
      kinds: [{ id: 'clip', enabled: true, agent: 'acme:clip-cook', gate: ['clip-check'], compare }],
      review: { lenses, compare: { critics: null, gating, scoreRecord: null } },
    },
  }
}

function ITEM(extra = {}) {
  return {
    slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip',
    champion: { target: 'look', bar: '/path/to/repo/bars/acme.md', challenger: 'recipe-new', challengerPack: '/path/to/repo/out/recipe-new', metrics: '/path/to/repo/out/recipe-new/proxy.md', seed: 42 },
    ...extra,
  }
}

test('C1: a failing metric gate means no comparison, and the item still lands', async () => {
  const { ledger, labels } = await run({}, {
    'champion-prepare:': { ok: true, gates: 'fail', gateDetail: 'loudness_lufs out of range', champion: 'recipe-old', pairing: null, pairs: [], missingLabel: null, detail: 'gates failed' },
  })
  assert.equal(ledger.items[0].status, 'done')
  assert.ok(!labels.some((l) => l.startsWith('compare:') || l.startsWith('judge-command:') || l.startsWith('champion-promote:')))
  assert.equal(ledger.champion_review.length, 1)
  assert.equal(ledger.champion_review[0].outcome, 'LOSE')
  assert.match(ledger.champion_review[0].note, /metric gate failed/)
})

test('C2: one comparative inspector per lens, blind to which side is which', async () => {
  const { calls } = await run()
  const prepare = calls.find((c) => c.label === 'champion-prepare:a')
  assert.ok(prepare.prompt.includes('--seed 42'))
  assert.ok(prepare.prompt.includes("--challenger 'recipe-new'"))
  const judges = calls.filter((c) => c.label.startsWith('compare:'))
  assert.deepEqual(judges.map((c) => c.label).sort(), ['compare:a:q1:look', 'compare:a:q1:pace'])
  for (const j of judges) {
    assert.equal(j.opts.agentType, 'brigade:brigade-inspector')
    assert.ok(j.prompt.includes('Pack A: /path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-A'))
    assert.ok(j.prompt.includes('Pack B: /path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-B'))
    assert.ok(j.prompt.includes('Mode 5'))
    for (const secret of ['recipe-new', 'recipe-old', 'pairing.json', 'challenger', 'champion_side']) {
      assert.ok(!j.prompt.includes(secret), 'judge prompt leaks ' + secret)
    }
  }
  assert.ok(judges.find((j) => j.label.endsWith(':look')).prompt.includes('Lens: look: How it looks'))
})

test('C3: decide and record run inside the land lock and the target lease', async () => {
  const items = [ITEM(), { slug: 'b', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }]
  const { timeline, calls } = await run({ items }, {
    'steward-land:b': async (p, o, tl) => {
      await sleep(2)
      tl.push('land-start:b')
      tl.push('land-end:b')
      return { ok: true, detail: 'landed', landedRange: 'c..d', reconstructed: [] }
    },
  })
  const start = timeline.indexOf('promote-start')
  const end = timeline.indexOf('promote-end')
  assert.ok(start > timeline.indexOf('land-end:a'), timeline.join(' '))
  assert.equal(end, start + 1, 'nothing else ran inside the lock while promoting: ' + timeline.join(' '))
  const promote = calls.find((c) => c.label === 'champion-promote:a').prompt
  const acquire = promote.indexOf("res-acquire 'champion:look'")
  const decide = promote.indexOf(' decide ')
  const record = promote.indexOf(' record ')
  const release = promote.indexOf("res-release 'champion:look'")
  assert.ok(acquire > 0 && acquire < decide && decide < record && record < release, promote)
  assert.ok(promote.includes('--judge-validated false'))
})

test('C4: a command judge runs once per lens and no agent judge is dispatched', async () => {
  const compare = { mode: 'champion', command: './scripts/judge-local' }
  const ok = await run({ overrides: STATION({ compare }) })
  assert.ok(!ok.labels.some((l) => l.startsWith('compare:')))
  const runs = ok.calls.filter((c) => c.label.startsWith('judge-command:'))
  assert.equal(runs.length, 2)
  assert.ok(runs[0].prompt.includes("./scripts/judge-local --bar '/path/to/repo/bars/acme.md' --a '/path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-A' --b '/path/to/repo/.brigade/dishes/dish/compare/a/packs/q1-B' --lens "))
  assert.equal(ok.ledger.items[0].status, 'done')
  assert.equal(ok.ledger.champion_review[0].judge, 'command')
  assert.ok(ok.labels.includes('champion-promote:a'))

  const error = await run({ overrides: STATION({ compare }) }, { 'judge-command:': { exitCode: 2, valid: false, detail: 'crashed' } })
  assert.equal(error.ledger.items[0].status, 'blocked')
  assert.equal(error.ledger.items[0].blockedReason, 'comparison failed: judge error')
  assert.ok(!error.labels.some((l) => l.startsWith('compare:') || l.startsWith('champion-promote:') || l.startsWith('steward-land:')))
  assert.equal(error.ledger.champion_review[0].note, 'comparison failed: judge error')

  const invalid = await run({ overrides: STATION({ compare }) }, { 'judge-command:': { exitCode: 0, valid: false, detail: 'bad verdict' } })
  assert.equal(invalid.ledger.items[0].status, 'blocked')

  const away = await run({ overrides: STATION({ compare }) }, { 'judge-command:': { exitCode: 3, valid: false, detail: 'no runner' } })
  assert.equal(away.ledger.items[0].status, 'done')
  assert.equal(away.ledger.champion_review[0].note, 'comparison skipped: judge unavailable')
  assert.ok(!away.labels.some((l) => l.startsWith('compare:') || l.startsWith('champion-promote:')))
})

test('C5: a missing label goes to the fallback judge, or skips without one', async () => {
  const missing = { 'champion-prepare:': { ok: true, gates: 'pass', gateDetail: '', champion: 'recipe-old', pairing: '/p.json', pairs: [{ pair_id: 'q1', a_pack: '/x/q1-A', b_pack: '/x/q1-B' }], missingLabel: 'consented', detail: '' } }
  const withFallback = await run({ overrides: STATION({ compare: { mode: 'champion', command: './scripts/judge-local', requireLabels: ['consented'], fallback: { agent: 'acme:backup-judge' } } }) }, missing)
  const prepare = withFallback.calls.find((c) => c.label === 'champion-prepare:a').prompt
  assert.ok(prepare.includes("--require-labels 'consented'"))
  assert.ok(!withFallback.labels.some((l) => l.startsWith('judge-command:')))
  const judges = withFallback.calls.filter((c) => c.label.startsWith('compare:'))
  assert.equal(judges.length, 2)
  assert.ok(judges.every((j) => j.opts.agentType === 'acme:backup-judge'))
  assert.equal(withFallback.ledger.champion_review[0].judge, 'acme:backup-judge')

  const without = await run({ overrides: STATION({ compare: { mode: 'champion', command: './scripts/judge-local', requireLabels: ['consented'] } }) }, missing)
  assert.ok(!without.labels.some((l) => l.startsWith('judge-command:') || l.startsWith('compare:') || l.startsWith('champion-promote:')))
  assert.equal(without.ledger.champion_review[0].note, 'comparison skipped: missing label consented')
  assert.equal(without.ledger.items[0].status, 'done')
})

test('C6: the summary carries champion_review, and only when something compared', async () => {
  const { ledger } = await run({ overrides: STATION({ gating: true }) })
  assert.deepEqual(ledger.champion_review.map(({ target, outcome, champion, previous, judge, judge_validated }) => ({ target, outcome, champion, previous, judge, judge_validated })), [
    { target: 'look', outcome: 'WIN', champion: 'recipe-new', previous: 'recipe-old', judge: 'brigade:brigade-inspector', judge_validated: true },
  ])
  const plain = await run({ overrides: {}, items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }] })
  assert.equal(plain.ledger.items[0].status, 'done')
  assert.ok(!('champion_review' in plain.ledger))
  assert.ok(!plain.labels.some((l) => l.startsWith('champion-')))
})
