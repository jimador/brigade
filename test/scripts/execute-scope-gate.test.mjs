// Tests for the scope gate in the execute workflow: after a cook commits and before an inspector
// is dispatched, a steward runs brigade-scope and brigade-scope --tests, and the workflow judges
// the exit lines itself. Each test runs the generated workflows/brigade-execute.js with an agent()
// stub and scripts what the gate's steward prints.
//   G1  the gate prompt runs both checks against the delivery branch and the item branch
//   G2  a violation fails the attempt with scope-fail, skips inspection, and hands the next cook
//       one blocking finding per flagged path
//   G3  both checks clean: inspection goes ahead and the item lands
//   G4  output with no exit lines means the gate did not run: inspection goes ahead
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
const VERDICT_PATH = `${DISH}/reports/a-verdict.md`
const REPORT_PATH = `${DISH}/reports/a-cook.md`
const BRANCH = 'wip/d/a'

const CLEAN = 'scope OK: 1 changed files within a\nscope exit: 0\ntests OK: no test deleted, removed or disabled in a\ntests exit: 0\n'
const DIRTY = 'out of scope: docs/stray.md\nscope exit: 1\ntest deleted: tests/test_old.py (3 tests)\ntests exit: 1\n'

// Runs the workflow for one item. `gate` lists what the gate steward prints, one per attempt;
// the last repeats.
async function run(gate) {
  const calls = []
  const logs = []
  const outputs = [...gate]
  const agent = async (prompt, opts) => {
    const label = opts.label
    calls.push({ label, prompt })
    if (label.startsWith('scope:')) return { ok: true, detail: outputs.length > 1 ? outputs.shift() : outputs[0] }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: BRANCH, reportPath: REPORT_PATH, filesChanged: ['x.js'], summary: 's' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('steward')) return { ok: true, detail: 'ok' }
    return { ok: true, detail: 'ok' }
  }
  const args = {
    dishDir: DISH, repoRoot: REPO, now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const labels = calls.map((c) => c.label)
  return { item: ledger.items[0], calls, labels, logs }
}

test('G1: the gate prompt runs both checks against the delivery branch and the item branch', async () => {
  const { calls, labels } = await run([CLEAN])
  const gate = calls.find((c) => c.label === 'scope:a:0')
  assert.ok(gate, `no scope gate call in ${labels.join(', ')}`)
  const args = `--base 'feat/d' --head '${BRANCH}' '${DISH}/PLAN.md' 'a'`
  assert.ok(gate.prompt.includes(`scripts/brigade-scope" ${args}; echo "scope exit: $?"`), gate.prompt)
  assert.ok(gate.prompt.includes(`scripts/brigade-scope" --tests ${args}; echo "tests exit: $?"`), gate.prompt)
  // The gate runs after the commit step and before the inspector.
  assert.ok(labels.indexOf('commit:a:0') < labels.indexOf('scope:a:0'))
  assert.ok(labels.indexOf('scope:a:0') < labels.indexOf('inspect:a:0'))
})

test('G2: a violation fails the attempt, skips inspection, and the next cook gets the findings', async () => {
  const { item, calls, labels } = await run([DIRTY, CLEAN])
  assert.ok(!labels.includes('inspect:a:0'), 'the first attempt should not be inspected')
  assert.deepEqual(item.attempts[0], { agentType: 'brigade:brigade-cook', result: 'failed', cause: 'scope-fail' })
  assert.equal(item.status, 'done')
  const rework = calls.find((c) => c.label === 'cook:a:1').prompt
  assert.match(rework, /- \[blocking\] S1 \(docs\/stray\.md\): scope gate: out of scope: docs\/stray\.md \(revert this change/)
  assert.match(rework, /- \[blocking\] S2 \(tests\/test_old\.py\): scope gate: test deleted: tests\/test_old\.py \(3 tests\) \(restore this test file/)
})

test('G3: both checks clean lets inspection go ahead and the item lands', async () => {
  const { item, labels } = await run([CLEAN])
  assert.ok(labels.includes('inspect:a:0'))
  assert.equal(item.status, 'done')
  assert.deepEqual(item.attempts, [{ agentType: 'brigade:brigade-cook', result: 'done' }])
})

test('G4: output with no exit lines means the gate did not run, and inspection goes ahead', async () => {
  const { item, labels, logs } = await run(['bash: brigade-scope: No such file or directory\n'])
  assert.ok(labels.includes('inspect:a:0'))
  assert.equal(item.status, 'done')
  assert.ok(logs.some((l) => /scope gate did not run for a attempt 1: scope exit missing, tests exit missing/.test(l)), logs.join('\n'))
})
