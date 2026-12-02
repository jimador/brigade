// Tests for the verdict history the execute workflow keeps across a rework. The latest verdict
// stays at reports/<item>-verdict.md, and before a rework cook is dispatched a steward moves the
// earlier one to reports/<item>-verdict-<attempt>.md, numbered from the item's attempt count.
//   H1 an item with no rework runs exactly as before: no keep step and no extra prompt text
//   H2 a FAIL then a PASS keeps the first verdict as -verdict-1.md and the rework cook is told to read it
//   H3 two FAILs keep -verdict-1.md and -verdict-2.md, and the last cook reads both
//   H4 a keep step that moved nothing, or returned nothing, adds no file to the cook's prompt
//   H5 a cook that returned nothing still counts as an attempt, so the numbers follow attempts
//   H6 the keep command really moves the file, never writes over a kept one, and says when there is nothing
//   H7 brigade-validate accepts a kept file as a verdict
//   H8 the busser leaves kept verdicts in place as part of the dish's durable record
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const BUSSER = path.join(ROOT, 'scripts', 'brigade-busser')

const DISH = '/path/to/dish'
const VERDICT_PATH = `${DISH}/reports/a-verdict.md`
const KEPT_1 = `${DISH}/reports/a-verdict-1.md`
const KEPT_2 = `${DISH}/reports/a-verdict-2.md`
const PACKET = '## Packet: a\n- **files:**\n  - src/a.js (edit)\n'
const EARLIER = 'Earlier verdicts on this item'

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })
const tempDir = (prefix) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  scratch.push(dir)
  return dir
}

const done = { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: `${DISH}/reports/a-cook.md`, filesChanged: ['src/a.js'], summary: 's' }
const pass = () => ({ verdict: 'PASS', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [] })
const fail = (id) => ({ verdict: 'FAIL', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [{ id, severity: 'high', location: 'src/a.js:1', summary: 'broken' }] })
// What a steward says after running the keep command, by the kept path it was given.
const keptLine = (prompt) => `kept: ${prompt.match(/mv '[^']+' '([^']+)'/)[1]}`

// Runs the workflow for one item. `script` maps a label prefix to answers handed out in order;
// the last answer repeats. The keep step answers keptLine unless the script says otherwise.
async function run(script) {
  const calls = []
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  const answer = (prefix) => {
    const q = queues[prefix]
    if (!q || !q.length) throw new Error(`no scripted answer for ${prefix}`)
    return q.length > 1 ? q.shift() : q[0]
  }
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt, opts })
    const label = opts.label
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('commit:')) return { ok: true, detail: 'nothing to commit' }
    if (label.startsWith('keep-verdict:')) {
      if (!queues['keep-verdict:']) return { ok: true, detail: keptLine(prompt) }
      const a = answer('keep-verdict:')
      return typeof a === 'function' ? a(prompt) : a
    }
    for (const prefix of ['cook:', 'inspect:']) if (label.startsWith(prefix)) return answer(prefix)
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: DISH, repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: PACKET }],
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const labels = calls.map((c) => c.label)
  const prompt = (label) => (calls.find((c) => c.label === label) || {}).prompt
  return { item: ledger.items[0], calls, labels, prompt }
}

test('H1: an item with no rework has no keep step and no earlier-verdicts text', async () => {
  const { item, labels, prompt } = await run({ 'cook:': [done], 'inspect:': [pass()] })
  assert.equal(item.status, 'done')
  assert.equal(item.verdictPath, VERDICT_PATH)
  assert.deepEqual(labels.filter((l) => !l.startsWith('commit:')), ['steward-create:a', 'cook:a:0', 'inspect:a:0', 'probe:a:0', 'steward-land:a'])
  assert.ok(!prompt('cook:a:0').includes(EARLIER))
  assert.ok(!prompt('cook:a:0').includes('a-verdict-'))
  assert.ok(prompt('inspect:a:0').includes(`Write your verdict to: ${VERDICT_PATH}`))
})

test('H2: a FAIL then a PASS keeps the first verdict as -verdict-1.md before the rework cook', async () => {
  const { item, labels, prompt, calls } = await run({ 'cook:': [done], 'inspect:': [fail('F1'), pass()] })
  assert.equal(item.status, 'done')
  assert.equal(item.verdictPath, VERDICT_PATH, 'the latest verdict keeps its usual path')
  const at = (l) => labels.indexOf(l)
  assert.ok(at('inspect:a:0') < at('keep-verdict:a:1'))
  assert.ok(at('keep-verdict:a:1') < at('cook:a:1'))
  const keep = prompt('keep-verdict:a:1')
  assert.ok(keep.includes(`mv '${VERDICT_PATH}' '${KEPT_1}'`), keep)
  assert.ok(keep.includes(`if [ -e '${KEPT_1}' ]; then echo 'already kept: ${KEPT_1}'`))
  const call = calls.find((c) => c.label === 'keep-verdict:a:1')
  assert.equal(call.opts.agentType, calls.find((c) => c.label === 'steward-create:a').opts.agentType)
  const cook = prompt('cook:a:1')
  assert.ok(cook.includes(EARLIER))
  assert.ok(cook.includes(`  ${KEPT_1}`))
  assert.ok(cook.indexOf('### Attempt 1') < cook.indexOf(EARLIER), 'the files follow the findings summary')
  // The second inspector still writes to the usual path.
  assert.ok(prompt('inspect:a:1').includes(`Write your verdict to: ${VERDICT_PATH}`))
})

test('H3: two FAILs keep one file per attempt and the last cook reads both', async () => {
  const { item, labels, prompt } = await run({ 'cook:': [done], 'inspect:': [fail('F1'), fail('F2'), pass()] })
  assert.equal(item.status, 'done')
  assert.deepEqual(labels.filter((l) => l.startsWith('keep-verdict:')), ['keep-verdict:a:1', 'keep-verdict:a:2'])
  assert.ok(prompt('keep-verdict:a:2').includes(`mv '${VERDICT_PATH}' '${KEPT_2}'`))
  const second = prompt('cook:a:1')
  assert.ok(second.includes(KEPT_1) && !second.includes(KEPT_2))
  const third = prompt('cook:a:2')
  assert.ok(third.includes(`  ${KEPT_1}\n  ${KEPT_2}`), third)
})

test('H4: nothing kept, or no answer, adds no file to the rework prompt and the run goes on', async () => {
  for (const reply of [{ ok: true, detail: 'nothing to keep' }, null]) {
    const { item, prompt } = await run({ 'cook:': [done], 'inspect:': [fail('F1'), pass()], 'keep-verdict:': [reply] })
    assert.equal(item.status, 'done')
    assert.ok(!prompt('cook:a:1').includes(EARLIER))
    assert.ok(prompt('cook:a:1').includes('### Attempt 1'), 'the findings summary is still there')
  }
  // A file kept by an earlier run is still worth reading.
  const { prompt } = await run({ 'cook:': [done], 'inspect:': [fail('F1'), pass()], 'keep-verdict:': [(p) => ({ ok: true, detail: 'already ' + keptLine(p) })] })
  assert.ok(prompt('cook:a:1').includes(KEPT_1))
})

test('H5: a cook that returned nothing still counts, so the number follows the attempt count', async () => {
  const { labels, item } = await run({ 'cook:': [null, done, done], 'inspect:': [fail('F1'), pass()] })
  assert.equal(item.status, 'done')
  assert.deepEqual(labels.filter((l) => l.startsWith('keep-verdict:')), ['keep-verdict:a:1', 'keep-verdict:a:2'])
})

// The one shell line from the keep prompt, pointed at a real folder.
async function keepCommand(dir) {
  const { prompt } = await run({ 'cook:': [done], 'inspect:': [fail('F1'), pass()] })
  const line = prompt('keep-verdict:a:1').split('\n').find((l) => l.startsWith('if [ -e '))
  return line.split(DISH).join(dir)
}
const sh = (cmd) => execFileSync('sh', ['-c', cmd], { encoding: 'utf8' }).trim()

test('H6: the keep command moves the verdict, never writes over a kept file, and says when there is none', async () => {
  const dir = tempDir('verdict-keep-')
  fs.mkdirSync(path.join(dir, 'reports'))
  const cmd = await keepCommand(dir)
  const latest = path.join(dir, 'reports', 'a-verdict.md')
  const kept = path.join(dir, 'reports', 'a-verdict-1.md')

  assert.equal(sh(cmd), 'nothing to keep')
  fs.writeFileSync(latest, 'first\n')
  assert.equal(sh(cmd), `kept: ${kept}`)
  assert.equal(fs.readFileSync(kept, 'utf8'), 'first\n')
  assert.ok(!fs.existsSync(latest), 'the usual path is free for the next verdict')

  fs.writeFileSync(latest, 'second\n')
  assert.equal(sh(cmd), `already kept: ${kept}`)
  assert.equal(fs.readFileSync(kept, 'utf8'), 'first\n')
  assert.equal(fs.readFileSync(latest, 'utf8'), 'second\n')
})

const VERDICT_DOC = (attempt, verdict) => [
  '---', 'doc: verdict', 'schema: 1', 'dish: dish', 'item: a', 'role: inspector', 'model: m',
  'created: 2026-01-01T00:00:00Z', `verdict: ${verdict}`, `attempt_reviewed: ${attempt}`, 'reran_gate: true',
  verdict === 'FAIL' ? 'findings:\n  - { id: F1, severity: high, location: "src/a.js:1", summary: broken }' : 'findings: []',
  'trivial_only: false', '---', '', '## Verdict', verdict, '', '## Findings', verdict === 'FAIL' ? 'F1: broken.' : 'None.', '',
  '## Evidence check', 'Reran the gate.', '',
].join('\n')

test('H7: brigade-validate accepts a kept verdict and the latest one alike', () => {
  const dir = tempDir('verdict-validate-')
  const reports = path.join(dir, 'reports')
  fs.mkdirSync(reports)
  fs.writeFileSync(path.join(reports, 'a-verdict-1.md'), VERDICT_DOC(1, 'FAIL'))
  fs.writeFileSync(path.join(reports, 'a-verdict.md'), VERDICT_DOC(2, 'PASS'))
  const r = spawnSync(process.execPath, [VALIDATE, reports], { encoding: 'utf8', cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /^ok\s+\S*a-verdict-1\.md \(verdict\)$/m)
  assert.match(r.stdout, /^ok\s+\S*a-verdict\.md \(verdict\)$/m)
})

test('H8: the busser keeps every verdict of a finished dish', () => {
  const base = tempDir('verdict-busser-')
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(repo)
  fs.mkdirSync(home)
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'alex@example.com')
  git('config', 'user.name', 'alex')
  git('config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'README.md'), 'acme\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\n')
  const dish = path.join(repo, '.brigade', 'dishes', 'acme')
  fs.mkdirSync(path.join(dish, 'reports'), { recursive: true })
  fs.mkdirSync(path.join(dish, 'tmp'))
  fs.writeFileSync(path.join(dish, 'tmp', 'scratch.bin'), Buffer.alloc(1024))
  fs.writeFileSync(path.join(dish, 'PLAN.md'), ['---', 'doc: plan', 'schema: 1', 'dish: acme', 'ticket: t1', 'source: local', 'delivery_branch: feat/acme', 'items: []', '---', '', '# Plan', ''].join('\n'))
  fs.writeFileSync(path.join(dish, 'reports', 'acceptance-verdict.md'), 'accepted\n')
  fs.writeFileSync(path.join(dish, 'reports', 'a-verdict-1.md'), VERDICT_DOC(1, 'FAIL'))
  fs.writeFileSync(path.join(dish, 'reports', 'a-verdict.md'), VERDICT_DOC(2, 'PASS'))
  const env = { ...process.env, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), BRIGADE_PROJECT_DIR: repo }
  delete env.BRIGADE_STATION
  delete env.CLAUDE_PROJECT_DIR
  const r = spawnSync(process.execPath, [BUSSER, '--dish', 'acme', '--apply'], { cwd: repo, encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.ok(!fs.existsSync(path.join(dish, 'tmp')), 'scratch went, so the sweep really ran')
  for (const name of ['a-verdict-1.md', 'a-verdict.md']) {
    assert.ok(fs.existsSync(path.join(dish, 'reports', name)), name)
    assert.ok(!JSON.stringify(out.removed).includes(name), name)
  }
})
