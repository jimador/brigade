// Tests for execute sharing one inspector between docs, test and config only items.
//   S1  the file-list classifier calls docs, test and config paths light and everything else not
//   S2  two light items in one run are inspected by one dispatch, and each gets its own verdict
//   S3  a FAIL for one item in the shared review sends only that item to rework
//   S4  a code item, or a lone light item, keeps its own inspector
//   S5  a light item the shared review returns nothing for is inspected on its own
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8').replace('export const meta', 'const meta')
const changeIsLight = new Function(fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8') + '; return changeIsLight')()

const pass = (slug) => ({ slug, verdict: 'PASS', verdictPath: '/path/to/dish/reports/' + slug + '-verdict.md', trivialOnly: false, findings: [] })

async function run(items, answers = {}, extra = {}) {
  const calls = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt })
    for (const prefix of Object.keys(answers)) {
      if (opts.label.startsWith(prefix)) return typeof answers[prefix] === 'function' ? answers[prefix](prompt, opts) : answers[prefix]
    }
    if (opts.label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (opts.label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (opts.label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (opts.label.startsWith('inspect-batch:')) return { verdicts: items.map((i) => pass(i.slug)) }
    if (opts.label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/v.md', trivialOnly: false, findings: [] }
    if (opts.label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (opts.label.startsWith('keep-verdict:')) return { ok: true, detail: 'none' }
    if (opts.label.startsWith('commit:')) return { ok: true, detail: 'nothing to commit' }
    if (opts.label.startsWith('busser:')) return { ok: true, detail: 'nothing to remove' }
    throw new Error('unexpected agent call ' + opts.label)
  }
  const args = {
    dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 4, overrides: {}, promptOverrides: {},
    items,
    ...extra,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, labels: calls.map((c) => c.label), calls }
}

const light = (slug, files = ['docs/' + slug + '.md']) => ({ slug, status: 'todo', dependsOn: [], heavy: false, packet: 'P ' + slug, files })

test('S1 classifier', () => {
  assert.equal(changeIsLight(['docs/a.md', 'README.md']), true)
  assert.equal(changeIsLight(['test/a.sh', 'src/FooTest.java', 'src/a.test.ts', 'src/a_test.go', 'src/test/java/X.java']), true)
  assert.equal(changeIsLight(['package.json', '.github/workflows/ci.yml', '.eslintrc', '.editorconfig', 'app.properties', 'a.toml']), true)
  assert.equal(changeIsLight(['docs/a.md', 'src/main.js']), false)
  assert.equal(changeIsLight(['src/main/java/acme/docs/DocService.java']), false)
  assert.equal(changeIsLight(['docs/gen/build.py', 'docs/conf.js']), false)
  assert.equal(changeIsLight(['src/main/TestDataFactory.java']), false)
  assert.equal(changeIsLight(['.husky/pre-commit', '.github/scripts/deploy.sh', 'config/run.sh']), false)
  assert.equal(changeIsLight(['src/**']), false)
  assert.equal(changeIsLight([]), false)
  assert.equal(changeIsLight(undefined), false)
})

test('S2 two light items share one inspector and keep their own verdict paths', async () => {
  const { ledger, labels, calls } = await run([light('a'), light('b')])
  assert.equal(labels.filter((l) => l.startsWith('inspect-batch:')).length, 1)
  assert.equal(labels.filter((l) => l.startsWith('inspect:')).length, 0)
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done'])
  const prompt = calls.find((c) => c.label.startsWith('inspect-batch:')).prompt
  assert.match(prompt, /reports\/a-verdict\.md/)
  assert.match(prompt, /reports\/b-verdict\.md/)
  assert.deepEqual(ledger.items.map((i) => i.verdictPath), ['/path/to/repo/.brigade/dishes/dish/reports/a-verdict.md', '/path/to/repo/.brigade/dishes/dish/reports/b-verdict.md'])
})

test('S3 a FAIL for one item reworks only that item', async () => {
  const fail = { slug: 'b', verdict: 'FAIL', verdictPath: '/v.md', trivialOnly: false, findings: [{ id: 'F1', severity: 'high', location: 'docs/b.md', summary: 'wrong' }] }
  const { ledger, labels } = await run([light('a'), light('b')], {
    'inspect-batch:': () => ({ verdicts: [pass('a'), fail] }),
  })
  const [a, b] = ledger.items
  assert.equal(a.status, 'done')
  assert.equal(a.attempts.length, 1)
  assert.equal(b.status, 'done')
  assert.equal(b.attempts[0].cause, 'inspector-fail')
  assert.equal(labels.filter((l) => l.startsWith('cook:a:')).length, 1)
  assert.equal(labels.filter((l) => l.startsWith('cook:b:')).length, 2)
})

test('S4 code items and lone light items keep their own inspector', async () => {
  const mixed = await run([light('a'), light('c', ['src/main.js'])])
  assert.equal(mixed.labels.filter((l) => l.startsWith('inspect-batch:')).length, 0)
  assert.equal(mixed.labels.filter((l) => l.startsWith('inspect:')).length, 2)
  const noFiles = await run([{ slug: 'x', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }])
  assert.equal(noFiles.labels.filter((l) => l.startsWith('inspect:')).length, 1)
})

test('S5 an item missing from the shared return is inspected on its own', async () => {
  const { ledger, labels } = await run([light('a'), light('b')], { 'inspect-batch:': () => ({ verdicts: [pass('a')] }) })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done'])
  assert.deepEqual(labels.filter((l) => l.startsWith('inspect:')), ['inspect:b:0'])
})

test('S7 light items from different stations are not reviewed together', async () => {
  const items = [light('a'), { ...light('b'), station: 'other' }]
  const { labels } = await run(items, {}, { stations: { other: {} } })
  assert.equal(labels.filter((l) => l.startsWith('inspect-batch:')).length, 0)
  assert.equal(labels.filter((l) => l.startsWith('inspect:')).length, 2)
})

test('S8 an item of a kind that starts heavy keeps its own inspector', async () => {
  const items = [light('a'), { ...light('b'), kind: 'layout' }]
  const { labels } = await run(items, {}, { overrides: { kinds: [{ id: 'layout', enabled: true, heavy: true }] } })
  assert.equal(labels.filter((l) => l.startsWith('inspect-batch:')).length, 0)
  assert.equal(labels.filter((l) => l.startsWith('inspect:')).length, 2)
})
