import fs from 'node:fs'
import os from 'node:os'
// Tests for scripts/brigade-usage over the tiny transcripts in test/fixtures/usage.
// Run with `node --test test/scripts/brigade-usage.test.mjs`.
//
// Fixture prices (per million tokens, built-in table): s1 holds a sonnet message worth $3 (sent twice,
// counted once), a haiku message worth $0.335, a synthetic message and a 2020 message (both ignored);
// its subagent is an opus message worth $20 under agent type brigade-cook. s2 is one sonnet message
// with the old cache field, worth $2.50, in a different working folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'brigade-usage')
const FIX = path.join(ROOT, 'test', 'fixtures', 'usage')

function usage(...args) {
  const r = spawnSync('node', [SCRIPT, '--root', FIX, '--since', '2025-01-01', ...args], { encoding: 'utf8' })
  return r
}
function json(...args) {
  const r = usage('--json', ...args)
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0005, `${a} vs ${b}`)

test('prices each message once and rolls subagents into their session', () => {
  const rep = json()
  near(rep.totalCost, 25.835)
  assert.equal(rep.transcripts, 3)
  const s1 = rep.sessions.find((s) => s.session === 's1')
  near(s1.cost, 23.335)
  near(s1.subagentCost, 20)
  assert.equal(s1.cwd, '/path/to/repo/acme-dish')
  near(rep.sessions.find((s) => s.session === 's2').cost, 2.5)
})

test('reports by agent type and by model family', () => {
  const rep = json()
  const agent = Object.fromEntries(rep.agents.map((a) => [a.name, a.cost]))
  near(agent['brigade-cook'], 20)
  near(agent.main, 5.835)
  const model = Object.fromEntries(rep.models.map((m) => [m.name, m.cost]))
  near(model.opus, 20); near(model.sonnet, 5.5); near(model.haiku, 0.335)
  assert.equal(model.other, undefined)
})

test('the window drops older messages and --dish narrows to one working folder', () => {
  const all = usage('--json', '--since', '2026-01-03')
  near(JSON.parse(all.stdout).totalCost, 2.5)
  const dish = json('--dish', 'acme-dish')
  near(dish.totalCost, 23.335)
  assert.deepEqual(dish.sessions.map((s) => s.session), ['s1'])
  near(json('--match', 'other-repo').totalCost, 2.5)
})

test('a price override changes the cost', () => {
  const rep = json('--prices', '{"opus":{"output":30}}')
  near(rep.totalCost, 35.835)
  const env = spawnSync('node', [SCRIPT, '--root', FIX, '--since', '2025-01-01', '--json'], { encoding: 'utf8', env: { ...process.env, BRIGADE_USAGE_PRICES: '{"opus":{"output":30}}' } })
  near(JSON.parse(env.stdout).totalCost, 35.835)
})

test('the table output names the three breakdowns and bad flags exit 2', () => {
  const r = usage()
  assert.equal(r.status, 0)
  for (const h of ['By session', 'By agent type', 'By model', 'brigade-cook']) assert.ok(r.stdout.includes(h), h)
  assert.equal(usage('--days', 'zero').status, 2)
  assert.equal(usage('--nope').status, 2)
})

function tmpRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'busage-'))
  for (const [name, rows] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  }
  return root
}
const asst = (cwd, id, model, usage) => ({ type: 'assistant', timestamp: '2026-01-04T09:01:00Z', cwd, message: { id, model, usage, content: [] } })
const prompt = (cwd, text) => ({ type: 'user', timestamp: '2026-01-04T09:00:00Z', cwd, message: { content: text } })
function usageAt(root, ...args) {
  const r = spawnSync('node', [SCRIPT, '--root', root, '--since', '2025-01-01', '--json', ...args], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('--dish matches the slug as a whole folder name and via the first prompt, never as a substring', () => {
  const root = tmpRoot({
    'p/planner.jsonl': [prompt('/r/repo', 'run .brigade/dishes/acme-4/ now'), asst('/r/repo', 'a', 'claude-opus-x', { output_tokens: 100000 })],
    'p/cook.jsonl': [prompt('/r/repo-wt/acme-4', 'work'), asst('/r/repo-wt/acme-4', 'b', 'claude-haiku-x', { output_tokens: 1000000 })],
    'p/other.jsonl': [prompt('/r/repo-wt/acme-42', 'work'), asst('/r/repo-wt/acme-42', 'c', 'claude-haiku-x', { output_tokens: 1000000 })],
    'p/other2.jsonl': [prompt('/r/repo', 'see .brigade/dishes/acme-42/ please'), asst('/r/repo', 'd', 'claude-haiku-x', { output_tokens: 1000000 })],
  })
  near(usageAt(root, '--dish', 'acme-4').totalCost, 2.5)
  near(usageAt(root, '--dish', 'acme-42').totalCost, 1)
})

test('a message id repeated across files is counted once', () => {
  const row = asst('/r/repo', 'same', 'claude-haiku-x', { output_tokens: 1000000 })
  const root = tmpRoot({ 'p/a.jsonl': [row], 'p/b.jsonl': [row] })
  near(usageAt(root).totalCost, 0.5)
})

test('an exact model id in the prices wins over its family, and --help says figures are estimates', () => {
  const root = tmpRoot({ 'p/a.jsonl': [asst('/r/repo', 'x', 'claude-sonnet-9', { output_tokens: 1000000 })] })
  near(usageAt(root).totalCost, 10)
  near(usageAt(root, '--prices', '{"claude-sonnet-9":{"output":30}}').totalCost, 30)
  const h = spawnSync('node', [SCRIPT, '--help'], { encoding: 'utf8' })
  assert.match(h.stdout, /estimates/)
  assert.match(h.stdout, /BRIGADE_USAGE_PRICES/)
})
