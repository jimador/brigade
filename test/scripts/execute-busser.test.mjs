// Tests for the busser run at handoff. One test per guarantee:
//   B1  with busser: true, after the last item lands, execute sends the busser agent once, in items-only mode,
//       dry run first, never with --force
//   B2  a busser that throws or reports failure is logged and the dish still completes
//   B3  nothing landed, or a caller that did not pass busser: true, means no busser run
//   B4  the busser agent comes from the resolved config
//   B5  HANDOFF.md names the busser step, its limited mode and an example
//   B6  the dry-run and apply commands in the rendered prompt run for real against a disposable dish, and fail on the pre-feature script
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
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
  const dry = busser.prompt.indexOf("${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser --dish dish --items-only > \"$RECEIPT\"\n")
  const apply = busser.prompt.indexOf("${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser --dish dish --items-only --apply --from \"$RECEIPT\" --record")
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
  assert.ok(handoff.includes('brigade-busser --dish rate-limit --items-only > "$RECEIPT"\n'))
  assert.ok(handoff.includes('brigade-busser --dish rate-limit --items-only --apply --from "$RECEIPT" --record'))
  assert.ok(!handoff.includes('--apply --record'))
  assert.match(handoff, /never\s+touches the dish folder/)
})

test('B4: the busser agent and script path follow config and args', async () => {
  const { calls } = await run({ busser: true, overrides: { config: { models: { busser: 'acme:sweeper' } } }, validator: '/opt/plugin/scripts/brigade-validate' })
  const busser = calls.find((c) => c.label === 'busser:handoff')
  assert.equal(busser.opts.agentType, 'acme:sweeper')
  assert.ok(busser.prompt.includes("'/opt/plugin/scripts/brigade-busser' --dish dish --items-only > \"$RECEIPT\""))
})

// --- B6: the prompt's own commands, run for real ---
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// A disposable repo with dish `local-dish` whose delivery branch feat/d (slug d) holds one landed
// item wip/d/a, recorded by a done cook report, and no acceptance verdict.
function fixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exec-busser-')))
  const repo = path.join(base, 'repo')
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'a@example.com')
  git(repo, 'config', 'user.name', 'a')
  git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\n')
  git(repo, 'branch', 'feat/d', 'main')
  const dir = path.join(repo, '.brigade', 'dishes', 'local-dish')
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'PLAN.md'), ['---', 'doc: plan', 'schema: 1', 'dish: local-dish', 'ticket: t', 'source: local', 'delivery_branch: feat/d', 'items:', '  - { slug: a, status: done }', '---', '', '# Plan', ''].join('\n'))
  const wt = path.join(repo, '.brigade', 'worktrees', 'd--a')
  git(repo, 'worktree', 'add', '-q', '-b', 'wip/d/a', wt, 'feat/d')
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'item a')
  const tmp = path.join(base, 'deliv')
  git(repo, 'worktree', 'add', '-q', tmp, 'feat/d')
  git(tmp, 'merge', '-q', '--no-ff', '-m', 'land a', 'wip/d/a')
  git(repo, 'worktree', 'remove', tmp)
  fs.writeFileSync(path.join(dir, 'reports', 'a-cook.md'), ['---', 'doc: report', 'schema: 1', 'dish: local-dish', 'item: a', 'status: done', 'attempt: 1', 'branch: wip/d/a', 'files_changed: []', 'commands: []', '---', ''].join('\n'))
  return { base, repo, wt }
}

// The receipt, dry-run and apply command lines of the rendered prompt, exactly as the agent would run them.
async function promptCommands(script) {
  const { calls } = await run({ busser: true, validator: path.join(path.dirname(script), 'brigade-validate'), dishDir: '/x/.brigade/dishes/local-dish' })
  const prompt = calls.find((c) => c.label === 'busser:handoff').prompt
  const lines = prompt.split('\n').filter((l) => /^\s+\S/.test(l)).map((l) => l.trim())
  const mk = lines.filter((l) => l.startsWith('RECEIPT=$(mktemp'))
  const cmds = lines.filter((l) => l.includes(`'${script}'`))
  assert.equal(mk.length, 1, prompt)
  assert.equal(cmds.length, 2, prompt)
  return { mk: mk[0], dry: cmds[0], apply: cmds[1] }
}

function sh(fx, cmd) {
  const env = { ...process.env, HOME: fx.base, BRIGADE_PROJECT_DIR: fx.repo, TMPDIR: fx.base }
  delete env.BRIGADE_STATION
  const r = spawnSync('sh', ['-c', cmd], { cwd: fx.repo, encoding: 'utf8', env })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

// A second item b, landed after the first dry run would have been taken: the same shape as a.
function landSecond(fx) {
  const { repo } = fx
  const wt = path.join(repo, '.brigade', 'worktrees', 'd--b')
  git(repo, 'worktree', 'add', '-q', '-b', 'wip/d/b', wt, 'feat/d')
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'item b')
  const tmp = path.join(fx.base, 'deliv2')
  git(repo, 'worktree', 'add', '-q', tmp, 'feat/d')
  git(tmp, 'merge', '-q', '--no-ff', '-m', 'land b', 'wip/d/b')
  git(repo, 'worktree', 'remove', tmp)
  const dir = path.join(repo, '.brigade', 'dishes', 'local-dish')
  fs.writeFileSync(path.join(dir, 'reports', 'b-cook.md'), fs.readFileSync(path.join(dir, 'reports', 'a-cook.md'), 'utf8').replace(/item: a/, 'item: b').replace('wip/d/a', 'wip/d/b'))
  return wt
}

const script = path.join(ROOT, 'scripts', 'brigade-busser')

test('B6: the prompt receipt, dry-run and apply commands clear the landed item and keep the delivery branch', async () => {
  const fx = fixture()
  const { mk, dry, apply } = await promptCommands(script)
  const d = sh(fx, `${mk}; ${dry}; echo "$RECEIPT"`)
  assert.equal(d.code, 0, d.err)
  const receipt = d.out.trim().split('\n').pop()
  assert.ok(receipt.startsWith(fx.base), receipt)
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt, 'utf8')).would_remove.map((r) => r.kind + ':' + r.branch), ['worktree:wip/d/a', 'branch:wip/d/a'])
  assert.ok(fs.existsSync(fx.wt), 'a dry run removes nothing')
  const a = sh(fx, `RECEIPT=${JSON.stringify(receipt)}; ${apply}`)
  assert.equal(a.code, 0, a.err)
  assert.equal(JSON.parse(a.out).removed.length, 2)
  assert.ok(!fs.existsSync(fx.wt))
  assert.equal(git(fx.repo, 'branch', '--list', 'wip/d/a'), '')
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/d'))
})

test('B6: an item that became eligible after the preview stays under its ref and worktree', async () => {
  const fx = fixture()
  const { mk, dry, apply } = await promptCommands(script)
  const receipt = sh(fx, `${mk}; ${dry}; echo "$RECEIPT"`).out.trim().split('\n').pop()
  const wtB = landSecond(fx)
  const a = sh(fx, `RECEIPT=${JSON.stringify(receipt)}; ${apply}`)
  assert.equal(a.code, 0, a.err)
  assert.ok(!fs.existsSync(fx.wt))
  assert.ok(fs.existsSync(wtB), 'b was not in the preview')
  assert.ok(git(fx.repo, 'branch', '--list', 'wip/d/b'))
  // Control: the old unbound apply line would have swept b too.
  const old = sh(fx, apply.replace(' --from "$RECEIPT"', ''))
  assert.equal(old.code, 0, old.err)
  assert.ok(!fs.existsSync(wtB))
})

test('B6: a failed or invalid preview applies nothing', async () => {
  const fx = fixture()
  const { mk, dry, apply } = await promptCommands(script)
  // The agent chains the phases; a failing dry run must not reach apply.
  const bad = sh(fx, `${mk} && ${dry.replace('--items-only', '--no-such-flag')} && ${apply}`)
  assert.notEqual(bad.code, 0)
  assert.ok(fs.existsSync(fx.wt))
  // An empty or garbage receipt is rejected by --from, never read as "everything".
  for (const body of ['', 'not json', '{}']) {
    const r = path.join(fx.base, 'bad.json')
    fs.writeFileSync(r, body)
    const a = sh(fx, `RECEIPT=${JSON.stringify(r)}; ${apply}`)
    assert.ok(fs.existsSync(fx.wt), `receipt ${JSON.stringify(body)} must not remove anything`)
    assert.ok(git(fx.repo, 'branch', '--list', 'wip/d/a'))
    assert.ok(a.code === 2 || JSON.parse(a.out).removed.length === 0, a.out + a.err)
  }
})

test('B6: the same commands fail against a busser without items-only', async () => {
  const fx = fixture()
  // A stand-in for the busser before --items-only existed: it rejects every flag it does not know.
  const old = path.join(fx.base, 'old', 'scripts', 'brigade-busser')
  fs.mkdirSync(path.dirname(old), { recursive: true })
  fs.writeFileSync(old, `#!/usr/bin/env node
const known = new Set(['--dish', '--all', '--apply', '--record', '--from', '--manifest', '--json'])
const bad = process.argv.slice(2).find((a) => a.startsWith('--') && !known.has(a))
if (bad) { console.error('unknown argument: ' + bad); process.exit(2) }
`, { mode: 0o755 })
  const { mk, dry } = await promptCommands(old)
  const d = sh(fx, `${mk} && ${dry}`)
  assert.equal(d.code, 2)
  assert.match(d.err, /unknown argument: --items-only/)
  assert.ok(git(fx.repo, 'branch', '--list', 'wip/d/a'))
})

test('B6: the rendered apply with an unset, empty or missing receipt mutates nothing', async () => {
  const fx = fixture()
  const { apply } = await promptCommands(script)
  const refs = () => git(fx.repo, 'for-each-ref') + '\n' + git(fx.repo, 'worktree', 'list')
  const before = refs()
  for (const setup of ['unset RECEIPT', 'RECEIPT=""', `RECEIPT=${JSON.stringify(path.join(fx.base, 'missing.json'))}`]) {
    const a = sh(fx, `${setup}; ${apply}`)
    assert.notEqual(a.code, 0, setup + a.out)
    assert.ok(fs.existsSync(fx.wt), setup)
    assert.equal(refs(), before, setup)
  }
})
