// Tests that the execute workflow survives agents that return a list field in the wrong
// shape. Issue #25: a landing steward returned `reconstructed` as a string, and the run died
// on `reconstructed.join` with four items already landed. Cooks' `filesChanged` and
// inspectors' `findings` had the same unguarded shape. Each test runs the generated
// workflows/brigade-execute.js with an agent() stub, the way the WORKFLOW SMOKE run in
// test/regression.sh loads it.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const VERDICT_PATH = '/path/to/dish/reports/a-verdict.md'
const pass = (extra = {}) => ({ verdict: 'PASS', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [], ...extra })
const hit = { exists: true, valid: true, detail: 'ok' }

// Runs the workflow for one item. `script` maps a label prefix to a list of answers handed
// out in order; the last answer repeats. Prefixes it leaves out get a well-formed answer.
async function run(script = {}) {
  const calls = []
  const logs = []
  const defaults = {
    'steward-create:': [{ ok: true, detail: 'created' }],
    'steward-land:': [{ ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }],
    'cook:': [{ status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }],
    'inspect:': [pass()],
    'probe:': [hit],
  }
  const queues = Object.fromEntries(Object.entries({ ...defaults, ...script }).map(([k, v]) => [k, [...v]]))
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt })
    const prefix = Object.keys(queues).find((p) => opts.label.startsWith(p))
    if (!prefix) throw new Error(`unexpected agent call ${opts.label}`)
    const q = queues[prefix]
    return q.length > 1 ? q.shift() : q[0]
  }
  const args = {
    dishDir: '/path/to/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (m) => logs.push(m), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, item: ledger.items[0], calls, logs }
}

test('a steward that returns reconstructed as a string still lands the item', async () => {
  const { item, logs } = await run({
    'steward-land:': [{ ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: '/r.md, /v.md' }],
  })
  assert.equal(item.status, 'done')
  assert.deepEqual(item.reconstructed, ['/r.md', '/v.md'])
  assert.ok(logs.some((l) => l.includes('self-healed missing or invalid artifact(s) for a: /r.md, /v.md')), logs.join('\n'))
})

test('a steward that leaves reconstructed out, or sends null, lands with an empty list', async () => {
  for (const reconstructed of [undefined, null, '']) {
    const { item } = await run({ 'steward-land:': [{ ok: true, detail: 'landed', landedRange: 'a..b', reconstructed }] })
    assert.equal(item.status, 'done', String(reconstructed))
    assert.deepEqual(item.reconstructed, [], String(reconstructed))
  }
})

test('the steward-land schema asks for reconstructed as a list of strings', async () => {
  const { calls } = await run()
  assert.ok(calls.some((c) => c.label.startsWith('steward-land:')))
  const config = fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8')
  const line = config.split('\n').find((l) => l.startsWith('const SCHEMA_STEWARD_RETURN'))
  assert.match(line, /reconstructed: \{ type: 'array', items: \{ type: 'string' \} \}/)
})

test('a cook that returns filesChanged as a string still lands the item', async () => {
  const { item } = await run({
    'cook:': [{ status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: 'src/a.ts, src/b.ts', summary: 's' }],
  })
  assert.equal(item.status, 'done')
})

test('an inspector FAIL whose findings are text reaches the rework cook as a finding', async () => {
  const fail = { verdict: 'FAIL', verdictPath: VERDICT_PATH, trivialOnly: false, findings: 'the parser drops the last line' }
  const { item, calls } = await run({ 'inspect:': [fail, pass()] })
  assert.equal(item.status, 'done')
  const rework = calls.filter((c) => c.label.startsWith('cook:'))[1]
  assert.ok(rework, 'no rework cook was dispatched')
  assert.match(rework.prompt, /the parser drops the last line/)
  assert.ok(item.findings.every((f) => f && typeof f === 'object' && f.id && f.severity && f.summary))
})

test('an inspector PASS with findings as text or junk entries still lands', async () => {
  for (const findings of ['note: rename x', [null, 'one', { id: 'F9', severity: 'urgent', summary: 's' }], 7]) {
    const { item } = await run({ 'inspect:': [pass({ findings })] })
    assert.equal(item.status, 'done', JSON.stringify(findings))
    for (const f of item.findings) {
      assert.ok(['blocking', 'high', 'medium', 'low'].includes(f.severity), JSON.stringify(f))
    }
  }
})
