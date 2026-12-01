// Tests for the configured worktree root, in brigade-config and in the execute workflow. One
// test per guarantee:
//   W1  brigade-config get worktreeRoot prints <repo>/.brigade/worktrees when unset
//   W2  it resolves ~ and relative values against the repo, and tidies .. and trailing slashes
//   W3  doctor refuses a root inside .git or equal to the repo root
//   W4  with the setting unset, the steward prompts read exactly as on the base commit
//   W5  with a custom root, the create, land and teardown prompts all name it
//   W6  a ~ value that reached execute unresolved stops the run before any dispatch
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { execFileSync, spawnSync } from 'node:child_process'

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

const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

// A throwaway repo with an optional team config, and brigade-config run against it.
function repo(team) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-root-')))
  fs.mkdirSync(path.join(dir, '.brigade'))
  fs.mkdirSync(path.join(dir, 'home'))
  if (team) fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify(team))
  return dir
}
function config(dir, ...argv) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: dir, BRIGADE_HOME: path.join(dir, 'home'), HOME: path.join(dir, 'home') }
  delete env.BRIGADE_STATION
  return spawnSync(process.execPath, [CONFIG, ...argv], { env, encoding: 'utf8' })
}

test('W1: unset prints the usual folder as an absolute path', () => {
  const dir = repo()
  const out = config(dir, 'get', 'worktreeRoot')
  assert.equal(out.status, 0, out.stderr)
  assert.equal(out.stdout, `${dir}/.brigade/worktrees\n`)
})

test('W2: ~, relative values, .. and trailing slashes resolve', () => {
  const cases = [
    ['../trees/', (d) => `${path.dirname(d)}/trees`],
    ['work/./trees/../wt', (d) => `${d}/work/wt`],
    ['~/wt', (d) => `${d}/home/wt`],
    ['/abs/wt/', () => '/abs/wt'],
  ]
  for (const [value, want] of cases) {
    const dir = repo({ worktreeRoot: value })
    const out = config(dir, 'get', 'worktreeRoot')
    assert.equal(out.status, 0, out.stderr)
    assert.equal(out.stdout.trim(), want(dir), value)
  }
})

test('W3: doctor refuses a root inside .git or at the repo root', () => {
  for (const [value, problem] of [['.git/wt', /worktreeRoot must not be inside \.git/], ['.', /worktreeRoot must not be the repo root/], ['', /worktreeRoot must be a non-empty path or null/]]) {
    const out = config(repo({ worktreeRoot: value }), 'doctor')
    assert.equal(out.status, 1, value)
    assert.match(out.stderr, problem)
  }
  assert.equal(config(repo({ worktreeRoot: '../trees' }), 'doctor').status, 0)
  assert.equal(config(repo(), 'doctor').status, 0)
})

// These lines are copied from the prompts the base commit's execute workflow wrote.
const BASE_LINES = [
  'git -C /path/to/repo worktree add /path/to/repo/.brigade/worktrees/d--a -b wip/d/a feat/d',
  'git -C /path/to/repo/.brigade/worktrees/d merge --ff-only wip/d/a',
  'git -C /path/to/repo/.brigade/worktrees/d merge-base --is-ancestor wip/d/a feat/d',
  'git -C /path/to/repo worktree remove /path/to/repo/.brigade/worktrees/d--a',
  'git -C /path/to/repo/.brigade/worktrees/d branch -d wip/d/a',
  'WORKTREE (work ONLY here, never the main checkout): /path/to/repo/.brigade/worktrees/d--a',
]

test('W4: unset, the prompts read exactly as before', async () => {
  for (const overrides of [{}, { config: { worktreeRoot: null } }, { config: { worktreeRoot: '/path/to/repo/.brigade/worktrees/' } }]) {
    const { calls } = await run({ overrides })
    const text = calls.map((c) => c.prompt).join('\n')
    for (const line of BASE_LINES) assert.ok(text.includes(line), line)
  }
})

test('W5: a custom root is named in every steward prompt', async () => {
  const { calls, ledger } = await run({ overrides: { config: { worktreeRoot: '/srv/trees/' } } })
  assert.equal(ledger.items[0].status, 'done')
  const create = calls.find((c) => c.label === 'steward-create:a').prompt
  const land = calls.find((c) => c.label === 'steward-land:a').prompt
  const cook = calls.find((c) => c.label === 'cook:a:0').prompt
  assert.ok(create.includes('git -C /path/to/repo worktree add /srv/trees/d--a -b wip/d/a feat/d'))
  assert.ok(land.includes('git -C /srv/trees/d merge --ff-only wip/d/a'))
  assert.ok(land.includes('git -C /srv/trees/d merge-base --is-ancestor wip/d/a feat/d'))
  assert.ok(land.includes('git -C /path/to/repo worktree remove /srv/trees/d--a'))
  assert.ok(land.includes('git -C /srv/trees/d branch -d wip/d/a'))
  assert.ok(cook.includes('WORKTREE (work ONLY here, never the main checkout): /srv/trees/d--a'))
  assert.ok(!calls.some((c) => c.prompt.includes('.brigade/worktrees')))
  // A resolved root set beside the whole resolve output wins over its raw setting.
  const whole = await run({ overrides: { config: { worktreeRoot: null }, worktreeRoot: '/srv/x' } })
  assert.ok(whole.calls.find((c) => c.label === 'steward-create:a').prompt.includes('worktree add /srv/x/d--a '))
  // A relative root is read from the repo root.
  const rel = await run({ overrides: { config: { worktreeRoot: '../trees' } } })
  assert.ok(rel.calls.find((c) => c.label === 'steward-create:a').prompt.includes('worktree add /path/to/trees/d--a '))
})

test('W6: an unresolved ~ root stops the run before any dispatch', async () => {
  const { calls, ledger } = await run({ overrides: { config: { worktreeRoot: '~/trees' } } })
  assert.equal(calls.length, 0)
  assert.match(ledger.reason, /pass the output of brigade-config get worktreeRoot/)
})
