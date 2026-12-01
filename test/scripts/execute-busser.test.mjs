// Tests for the busser run at handoff. One test per guarantee:
//   B1  with busser: true, after the last item lands, execute sends the busser agent once, in items-only mode,
//       dry run first, never with --force
//   B2  a busser that throws or reports failure is logged and the dish still completes
//   B3  nothing landed, or a caller that did not pass busser: true, means no busser run
//   B4  the busser agent comes from the resolved config
//   B5  HANDOFF.md names the busser step, its limited mode and an example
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

test('B1: the busser runs once after the last item lands, items only', async () => {
  const { labels, calls, ledger } = await run({ busser: true, items: [
    { slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' },
    { slug: 'b', status: 'todo', dependsOn: ['a'], heavy: false, packet: 'P' },
  ] })
  assert.deepEqual(ledger.items.map((i) => i.status), ['done', 'done'])
  assert.equal(labels.filter((l) => l === 'busser:handoff').length, 1)
  assert.equal(labels[labels.length - 1], 'busser:handoff')
  const busser = calls.find((c) => c.label === 'busser:handoff')
  assert.equal(busser.opts.agentType, 'brigade:brigade-busser')
  const dry = busser.prompt.indexOf("${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser --dish dish --items-only\n")
  const apply = busser.prompt.indexOf("${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser --dish dish --items-only --apply --record")
  assert.ok(dry > 0 && apply > dry)
  assert.ok(!/ --force\b(?! is)/.test(busser.prompt.replace('Never pass --force', '')))
  assert.match(busser.prompt, /never touch the\s+dish folder, its scratch or any stored output/)
})

test('B2: a failing busser is logged and the dish completes', async () => {
  for (const answer of [new Error('agent not found: brigade:brigade-busser'), { ok: false, detail: 'script missing' }]) {
    const { ledger, logs } = await run({ busser: true }, { 'busser:': answer })
    assert.equal(ledger.items[0].status, 'done')
    assert.equal(ledger.stoppedEarly, false)
    assert.ok(logs.some((l) => l.includes('busser did not finish cleanup')), logs.join('\n'))
  }
})

test('B3: no busser when nothing landed', async () => {
  const { labels } = await run({ busser: true, items: [{ slug: 'a', status: 'done', dependsOn: [], heavy: false, packet: 'P' }] })
  assert.ok(!labels.includes('busser:handoff'))
  // A caller that does not ask for the busser gets the run it always had.
  assert.ok(!(await run()).labels.includes('busser:handoff'))
})

test('B5: HANDOFF.md names the busser step and its limited mode', () => {
  const handoff = fs.readFileSync(path.join(ROOT, 'skills', 'brigade', 'HANDOFF.md'), 'utf8')
  assert.match(handoff, /^## Busser at handoff$/m)
  assert.ok(handoff.includes('brigade-busser --dish rate-limit --items-only\n'))
  assert.ok(handoff.includes('brigade-busser --dish rate-limit --items-only --apply --record'))
  assert.match(handoff, /never\s+touches the dish folder/)
})

test('B4: the busser agent and script path follow config and args', async () => {
  const { calls } = await run({ busser: true, overrides: { config: { models: { busser: 'acme:sweeper' } } }, validator: '/opt/plugin/scripts/brigade-validate' })
  const busser = calls.find((c) => c.label === 'busser:handoff')
  assert.equal(busser.opts.agentType, 'acme:sweeper')
  assert.ok(busser.prompt.includes("'/opt/plugin/scripts/brigade-busser' --dish dish --items-only"))
})
