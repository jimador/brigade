// Tests for the operator rulings the execute workflow hands its inspectors (DECOMPOSE P12).
//   O1  with `rulings` in the args, a single inspector's prompt lists every ruling
//   O2  a shared inspection lists them once for the whole batch
//   O3  cooks never get the block, and with no rulings no inspector prompt mentions them
// Each test runs the generated workflows/brigade-execute.js with an agent() stub and reads the
// prompts the agents are given. Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8').replace('export const meta', 'const meta')

const RULINGS = ['- [ ] OR1. archived records are never re-sent', '- [ ] OR2. a missing record is an error, never an empty result']

async function run(items, extra = {}) {
  const calls = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt })
    if (opts.label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (opts.label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (opts.label.startsWith('inspect-batch:')) return { verdicts: items.map((i) => ({ slug: i.slug, verdict: 'PASS', verdictPath: `/v-${i.slug}.md`, trivialOnly: false, findings: [] })) }
    if (opts.label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/v.md', trivialOnly: false, findings: [] }
    if (opts.label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    return { ok: true, detail: 'ok' }
  }
  const args = {
    dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 4, overrides: {}, promptOverrides: {},
    items,
    ...extra,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls }
}

const codeItem = (slug) => ({ slug, status: 'todo', dependsOn: [], heavy: false, packet: 'P ' + slug, files: [`src/${slug}.js`] })
const docsItem = (slug) => ({ slug, status: 'todo', dependsOn: [], heavy: false, packet: 'P ' + slug, files: [`docs/${slug}.md`] })
const count = (text, needle) => text.split(needle).length - 1

test('O1 a single inspector gets every ruling and is told a broken one is Blocking', async () => {
  const { ledger, calls } = await run([codeItem('a')], { rulings: RULINGS })
  assert.equal(ledger.items[0].status, 'done')
  const prompt = calls.find((c) => c.label.startsWith('inspect:')).prompt
  for (const r of RULINGS) assert.ok(prompt.includes(r), prompt)
  assert.match(prompt, /Operator rulings for this dish\. A diff that breaks one is a Blocking finding/)
})

test('O2 a shared inspection lists the rulings once for the batch', async () => {
  const { calls } = await run([docsItem('a'), docsItem('b')], { rulings: RULINGS })
  const batch = calls.find((c) => c.label.startsWith('inspect-batch:'))
  assert.ok(batch, 'expected a shared inspection')
  for (const r of RULINGS) assert.equal(count(batch.prompt, r), 1, batch.prompt)
})

test('O3 cooks never get the block, and no rulings means no block anywhere', async () => {
  const withRulings = await run([codeItem('a')], { rulings: RULINGS })
  for (const c of withRulings.calls.filter((c) => c.label.startsWith('cook:'))) assert.doesNotMatch(c.prompt, /Operator rulings/)
  for (const rulings of [undefined, [], ['', '  '], 'OR1. not a list']) {
    const { calls } = await run([codeItem('a')], rulings === undefined ? {} : { rulings })
    for (const c of calls) assert.doesNotMatch(c.prompt, /Operator rulings/, `${c.label} with rulings=${JSON.stringify(rulings)}`)
  }
})
