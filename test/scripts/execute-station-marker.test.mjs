// Tests for the station line the execute workflow puts at the top of every item agent's prompt.
// The turn-budget hook reads that line from the agent's transcript to pick the station whose
// budgets apply, so it has to be exact and it has to come first. Each test runs the generated
// workflows/brigade-execute.js with an agent() stub, the same way execute-artifact-checks.test.mjs
// does, and reads the prompts the agents are given.
//   M1  an item with no station of its own carries the dish station in its cook and inspector prompts
//   M2  an item with station: media carries Brigade station: media, and never the dish station
//   M3  steward prompts carry no station line
//   M4  the rework cook and the redo inspector carry it too
//   M5  a job item's proxy, in launch and resume mode, and the inspector of its report carry it
//   M6  a blind champion judge carries it; the command judge and the champion stewards do not
//   M7  with no station anywhere, no prompt gets a line
//   M8  the line is the prompt's first non-empty line, with nothing else on it, and appears once
// Run with `node --test test/scripts/execute-station-marker.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const REPO = '/path/to/repo'
const DISH = `${REPO}/.brigade/dishes/acme`
const BRANCH = 'wip/d/a'
const MEDIA = { config: { station: 'media' } }

// Runs the workflow. `answers` maps a label prefix to answers handed out in order; the last one
// repeats. Anything not scripted gets a plain answer that lets the item land.
async function run(extra = {}, answers = {}) {
  const calls = []
  const queues = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]))
  const scripted = (label) => {
    const prefix = Object.keys(queues).find((p) => label.startsWith(p))
    if (!prefix) return undefined
    const q = queues[prefix]
    return q.length > 1 ? q.shift() : q[0]
  }
  const agent = async (prompt, opts) => {
    const label = opts.label
    calls.push({ label, prompt })
    const a = scripted(label)
    if (a !== undefined) return a
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: BRANCH, reportPath: `${DISH}/reports/a-cook.md`, filesChanged: ['x.js'], summary: 's' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: `${DISH}/reports/a-verdict.md`, trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    return { ok: true, detail: 'ok' }
  }
  const args = {
    dishDir: DISH, repoRoot: REPO, now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    station: 'code',
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
    ...extra,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const prompts = (re) => calls.filter((c) => re.test(c.label))
  return { ledger, calls, prompts }
}

const firstLine = (prompt) => prompt.split('\n').find((l) => l.trim() !== '')
const markerLines = (prompt) => prompt.split('\n').filter((l) => l.includes('Brigade station:'))

// The whole contract for one marked prompt: first non-empty line, exact text, said once.
function assertMarked(call, station) {
  assert.ok(call, 'expected an agent call')
  assert.equal(firstLine(call.prompt), `Brigade station: ${station}`, `${call.label} does not open with its station line`)
  assert.deepEqual(markerLines(call.prompt), [`Brigade station: ${station}`], `${call.label} has a stray station line`)
}
function assertUnmarked(call) {
  assert.ok(call, 'expected an agent call')
  assert.deepEqual(markerLines(call.prompt), [], `${call.label} is a steward prompt but carries a station line`)
}

test('M1: an item with no station of its own carries the dish station', async () => {
  const { ledger, prompts } = await run()
  assert.equal(ledger.items[0].status, 'done')
  assertMarked(prompts(/^cook:/)[0], 'code')
  assertMarked(prompts(/^inspect:/)[0], 'code')
})

test('M2: an item with station: media carries Brigade station: media', async () => {
  const items = [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', station: 'media' }]
  const { ledger, prompts } = await run({ stations: { media: MEDIA }, items })
  assert.equal(ledger.items[0].status, 'done')
  assertMarked(prompts(/^cook:/)[0], 'media')
  assertMarked(prompts(/^inspect:/)[0], 'media')
})

test('M3: steward prompts carry no station line', async () => {
  const { calls } = await run()
  const stewards = calls.filter((c) => !/^(cook|inspect):/.test(c.label))
  assert.ok(stewards.some((c) => c.label.startsWith('steward-create:')))
  assert.ok(stewards.some((c) => c.label.startsWith('steward-land:')))
  assert.ok(stewards.some((c) => c.label.startsWith('probe:')))
  for (const call of stewards) assertUnmarked(call)
})

test('M4: the rework cook, the heavy cook and the redo inspector carry the station too', async () => {
  const fail = { verdict: 'FAIL', verdictPath: `${DISH}/reports/a-verdict.md`, trivialOnly: false, findings: [{ id: 'F1', severity: 'high', location: 'x.js', summary: 'wrong' }] }
  const pass = { verdict: 'PASS', verdictPath: `${DISH}/reports/a-verdict.md`, trivialOnly: false, findings: [] }
  const miss = { exists: false, valid: false, detail: 'No such file' }
  const hit = { exists: true, valid: true, detail: 'ok' }
  const items = [{ slug: 'a', status: 'todo', dependsOn: [], heavy: true, packet: 'P' }]
  const { ledger, calls, prompts } = await run({ items }, { 'inspect:': [fail, pass], 'probe:': [miss, hit] })
  assert.equal(ledger.items[0].status, 'done')
  const cooks = prompts(/^cook:/)
  assert.ok(cooks.length >= 2, 'expected a rework cook')
  for (const call of cooks) assertMarked(call, 'code')
  const redo = calls.find((c) => /^inspect:a:\d+:redo$/.test(c.label))
  assertMarked(redo, 'code')
  for (const call of prompts(/^inspect:/)) assertMarked(call, 'code')
  for (const call of calls.filter((c) => !/^(cook|inspect):/.test(c.label))) assertUnmarked(call)
})

test('M5: a job item\'s proxy and the inspector of its report carry the station', async () => {
  const SHA = 'a'.repeat(64)
  const station = { config: { station: 'media', kinds: [{ id: 'render', agent: 'brigade:brigade-proxy', heavyAgent: 'brigade:brigade-proxy-heavy' }] } }
  const item = { slug: 'clip', status: 'todo', dependsOn: [], heavy: false, kind: 'render', packet: 'Render the clip.', recipe: `${DISH}/recipes/clip.md`, recipe_sha256: SHA }
  const answers = {
    'proxy-launch:': { status: 'running', runDir: 'x', detail: 'started' },
    'proxy-resume:': { status: 'done', runDir: 'x', state: 'done', reportPath: 'r', detail: 'measured' },
  }
  const launched = await run({ overrides: station, station: 'media', items: [item] }, answers)
  assertMarked(launched.prompts(/^proxy-launch:/)[0], 'media')
  const runDir = `${DISH}/runs/clip-20260101T000000Z-a1`
  const resumed = await run({ overrides: station, station: 'media', items: [{ ...item, status: 'running', runDir }], resume: [runDir] }, answers)
  assertMarked(resumed.prompts(/^proxy-resume:/)[0], 'media')
  assertMarked(resumed.prompts(/^inspect:clip:proxy$/)[0], 'media')
})

test('M6: a blind champion judge carries the station; the command judge and champion stewards do not', async () => {
  const review = { lenses: [{ id: 'look', title: 'Look', lens: 'How it looks' }], compare: { critics: null, gating: false, scoreRecord: null } }
  const station = (compare) => ({ config: { station: 'render', kinds: [{ id: 'clip', enabled: true, agent: 'acme:clip-cook', gate: ['clip-check'], compare }], review } })
  const item = {
    slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip',
    champion: { target: 'look', bar: `${REPO}/bars/acme.md`, challenger: 'recipe-new', challengerPack: `${REPO}/out/recipe-new`, metrics: `${REPO}/out/recipe-new/proxy.md`, seed: 42 },
  }
  const answers = {
    'champion-prepare:': { ok: true, gates: 'pass', gateDetail: 'all gates pass', champion: 'recipe-old', pairing: `${DISH}/compare/a/pairing.json`, pairs: [{ pair_id: 'q1', a_pack: `${DISH}/compare/a/packs/q1-A`, b_pack: `${DISH}/compare/a/packs/q1-B` }], missingLabel: null, detail: 'sealed' },
    'compare:': { verdict: 'PASS', verdictPath: '/c.md', trivialOnly: false, findings: [], comparison: { a: 'A', b: 'B', scores: [{ dimension: 'look', a: 4, b: 3 }], blockers: [], outcome: 'WIN' } },
    'judge-command:': { exitCode: 0, valid: true, outcome: 'WIN', detail: 'ok' },
    'champion-promote:': { ok: true, outcome: 'WIN', champion: 'recipe-new', previous: 'recipe-old', detail: 'promoted' },
  }
  const judged = await run({ overrides: station('champion'), station: 'render', items: [item] }, answers)
  const judges = judged.prompts(/^compare:/)
  assert.ok(judges.length >= 1, 'expected a blind judge')
  for (const call of judges) assertMarked(call, 'render')
  assertUnmarked(judged.prompts(/^champion-prepare:/)[0])
  assertUnmarked(judged.prompts(/^champion-promote:/)[0])

  const commanded = await run({ overrides: station({ mode: 'champion', command: 'acme-judge' }), station: 'render', items: [item] }, answers)
  const commands = commanded.prompts(/^judge-command:/)
  assert.ok(commands.length >= 1, 'expected a command judge')
  for (const call of commands) assertUnmarked(call)
})

test('M7: with no station anywhere, no prompt gets a station line', async () => {
  const { ledger, calls } = await run({ station: undefined })
  assert.equal(ledger.items[0].status, 'done')
  for (const call of calls) assertUnmarked(call)
})

test('M8: the line opens the prompt on its own, even with prompt overrides and writing rules', async () => {
  const writing = { rules: { report: ['Plain words.'], verdict: ['Plain words.'] } }
  const { prompts } = await run({ promptOverrides: { cook: ['COOK EXTRA'], inspector: ['INSPECTOR EXTRA'] }, writing })
  const cook = prompts(/^cook:/)[0]
  const inspector = prompts(/^inspect:/)[0]
  assert.ok(cook.prompt.includes('COOK EXTRA') && cook.prompt.includes('Plain words.'))
  assert.ok(inspector.prompt.includes('INSPECTOR EXTRA'))
  for (const call of [cook, inspector]) {
    assertMarked(call, 'code')
    assert.ok(call.prompt.startsWith('Brigade station: code\n'), `${call.label} has text before its station line`)
  }
})
