// Tests for how scripts/brigade-busser treats a finished dish's delivery branch and its
// worktree, and the files Brigade writes into a dish folder. Each test builds a throwaway git
// repo where the delivery branch was handed off locally (no remote PR) and a person
// fast-forwarded main onto it, then checks what the busser lists and removes.
// Run with: node --test test/scripts/busser-delivery.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUSSER = path.join(ROOT, 'scripts', 'brigade-busser')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const SLUG = 'away-mode'
const DELIVERY = 'feat/away-mode'

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeRepo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busser-delivery-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(repo)
  fs.mkdirSync(home)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'alex@example.com')
  git(repo, 'config', 'user.name', 'alex')
  git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'README.md'), 'acme\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\n')
  return { base, repo, home }
}

// Every git call the busser makes goes through a logging shim, so a test can prove nothing
// was forced.
function gitShim(fx) {
  const bin = path.join(fx.base, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  const log = path.join(fx.base, 'git.log')
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nprintf "%s\\n" "$*" >> ' + JSON.stringify(log) + '\nexec ' + JSON.stringify(real) + ' "$@"\n', { mode: 0o755 })
  return { bin, log }
}

function run(fx, args, extraEnv = {}) {
  const env = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo, ...extraEnv }
  delete env.BRIGADE_STATION
  delete env.CLAUDE_PROJECT_DIR
  const r = spawnSync(process.execPath, [BUSSER, ...args], { cwd: fx.repo, encoding: 'utf8', env })
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null }
}

function dishDir(fx) {
  return path.join(fx.repo, '.brigade', 'dishes', SLUG)
}

// A dish with an acceptance verdict. The finish markers are dated an hour ahead, because a real
// dish finishes after its worktrees were made and these fixtures make them afterwards.
function makeDish(fx, delivery = DELIVERY) {
  const dir = dishDir(fx)
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'PLAN.md'), ['---', 'doc: plan', 'schema: 1', 'dish: ' + SLUG, 'ticket: t1',
    'source: local', 'delivery_branch: ' + delivery, 'items: []', '---', '', '# Plan', ''].join('\n'))
  fs.writeFileSync(path.join(dir, 'reports', 'acceptance-verdict.md'), 'accepted\n')
  const later = (Date.now() + 3600000) / 1000
  for (const f of ['PLAN.md', path.join('reports', 'acceptance-verdict.md')]) fs.utimesSync(path.join(dir, f), later, later)
  return dir
}

// The delivery worktree under the worktree root with one commit on the delivery branch. With
// merged, main is fast-forwarded onto it the way a person does after a local handoff.
function makeDelivery(fx, { merged = true } = {}) {
  const wt = path.join(fx.repo, '.brigade', 'worktrees', SLUG)
  fs.mkdirSync(path.dirname(wt), { recursive: true })
  git(fx.repo, 'worktree', 'add', '-q', '-b', DELIVERY, wt, 'main')
  fs.writeFileSync(path.join(wt, 'away.txt'), 'away\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'away mode')
  if (merged) git(fx.repo, 'merge', '-q', '--ff-only', DELIVERY)
  return wt
}

const REF = 'refs/heads/' + DELIVERY
const rowFor = (rows, p) => rows.find((r) => r.path === p)
const branchExists = (fx, b) => git(fx.repo, 'branch', '--list', b) !== ''

test('a fast-forwarded delivery branch and its worktree are listed in a dry run, then removed with no force', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx)
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(dry.code, 0, dry.err)
  assert.deepEqual(rowFor(dry.json.would_remove, wt), { kind: 'worktree', path: wt, branch: DELIVERY, bytes: rowFor(dry.json.would_remove, wt).bytes })
  assert.deepEqual(rowFor(dry.json.would_remove, REF), { kind: 'branch', path: REF, branch: DELIVERY, bytes: 0 })
  assert.ok(fs.existsSync(wt) && branchExists(fx, DELIVERY), 'a dry run changes nothing')

  const saved = path.join(fx.base, 'dry.json')
  fs.writeFileSync(saved, dry.out)
  const shim = gitShim(fx)
  const a = run(fx, ['--dish', SLUG, '--apply', '--from', saved, '--record'], { PATH: shim.bin + path.delimiter + process.env.PATH })
  assert.equal(a.code, 0, a.err)
  assert.ok(a.json.removed.some((r) => r.kind === 'worktree' && r.path === wt))
  assert.ok(a.json.removed.some((r) => r.kind === 'branch' && r.path === REF))
  assert.ok(!fs.existsSync(wt))
  assert.ok(!branchExists(fx, DELIVERY))
  assert.ok(branchExists(fx, 'main'))
  assert.ok(git(fx.repo, 'show', 'main:away.txt').includes('away'), 'the delivered work is still on main')

  const calls = fs.readFileSync(shim.log, 'utf8').split('\n')
  assert.ok(calls.includes('worktree remove ' + wt), calls.join('\n'))
  assert.ok(calls.includes('branch -d ' + DELIVERY), calls.join('\n'))
  for (const c of calls) {
    assert.ok(!/(^| )(--force|-f|-D|--delete --force)( |$)/.test(c), 'forced: ' + c)
    assert.ok(!/^(push|fetch|remote)( |$)/.test(c), 'touched a remote: ' + c)
  }
  const v = spawnSync(process.execPath, [VALIDATE, path.join(fx.repo, a.json.recorded)], { encoding: 'utf8' })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('a delivery branch with a commit main lacks is kept not-contained, with its worktree', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx)
  fs.writeFileSync(path.join(wt, 'more.txt'), 'more\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'unmerged follow-up')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.kept, REF).reason, 'not-contained')
  assert.equal(rowFor(dry.json.kept, wt).reason, 'not-contained')
  assert.deepEqual(dry.json.would_remove, [])
  const a = run(fx, ['--dish', SLUG, '--apply'])
  assert.deepEqual(a.json.removed, [])
  assert.ok(fs.existsSync(wt) && branchExists(fx, DELIVERY))
})

test('a squash-merged delivery branch is kept not-contained', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx, { merged: false })
  git(fx.repo, 'merge', '-q', '--squash', DELIVERY)
  git(fx.repo, 'commit', '-q', '-m', 'squash away mode')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.kept, REF).reason, 'not-contained')
  assert.equal(rowFor(dry.json.kept, wt).reason, 'not-contained')
  assert.deepEqual(dry.json.would_remove, [])
})

test('a dirty delivery worktree is refused and its branch kept', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx)
  fs.writeFileSync(path.join(wt, 'wip.txt'), 'unsaved\n')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.refused, wt).reason, 'dirty')
  assert.equal(rowFor(dry.json.kept, REF).reason, 'checked-out')
  assert.deepEqual(dry.json.would_remove, [])
})

test('a delivery branch checked out in the main checkout is refused and never removed', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx)
  git(fx.repo, 'worktree', 'remove', wt)
  git(fx.repo, 'checkout', '-q', DELIVERY)
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.refused, REF).reason, 'checked-out')
  assert.ok(!dry.json.refused.some((r) => r.path === fx.repo), 'the main checkout is never a row')
  assert.ok(!dry.json.would_remove.some((r) => r.branch === DELIVERY))
  // Even a saved dry run that lists the branch and the main checkout changes nothing.
  const forged = path.join(fx.base, 'forged.json')
  fs.writeFileSync(forged, JSON.stringify({ dish: SLUG, would_remove: [
    { kind: 'worktree', path: fx.repo, branch: DELIVERY, bytes: 0 },
    { kind: 'branch', path: REF, branch: DELIVERY, bytes: 0 },
  ] }))
  const a = run(fx, ['--dish', SLUG, '--apply', '--from', forged])
  assert.equal(a.code, 0, a.err)
  assert.deepEqual(a.json.removed, [])
  assert.ok(branchExists(fx, DELIVERY))
  assert.equal(git(fx.repo, 'rev-parse', '--abbrev-ref', 'HEAD'), DELIVERY)
})

test('a delivery worktree outside the worktree root is refused with its branch', () => {
  const fx = makeRepo()
  makeDish(fx)
  const wt = makeDelivery(fx)
  git(fx.repo, 'worktree', 'remove', wt)
  const elsewhere = path.join(fx.base, 'elsewhere')
  git(fx.repo, 'worktree', 'add', '-q', elsewhere, DELIVERY)
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.refused, REF).reason, 'checked-out')
  assert.ok(!dry.json.refused.some((r) => r.path === elsewhere), 'a worktree outside the root is never a row')
  assert.deepEqual(dry.json.would_remove, [])
})

test('a dish whose delivery branch is main keeps main protected', () => {
  const fx = makeRepo()
  makeDish(fx, 'main')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(rowFor(dry.json.kept, 'refs/heads/main').reason, 'protected')
  assert.deepEqual(dry.json.would_remove, [])
})

test('files Brigade writes into a dish folder are not reported as unknown', () => {
  const fx = makeRepo()
  const dir = makeDish(fx)
  const files = ['events.jsonl', 'pr-body.md', 'lesson-proposal.md', 'bar.md', 'CONTEXT.md', 'INTENT.md', 'DESIGN.md', 'plan.html', 'analyst.md']
  const folders = ['champions', 'compare', 'recipes', 'prototypes', 'trials', 'briefs', 'packets', 'state', 'research']
  for (const f of files) fs.writeFileSync(path.join(dir, f), 'x\n')
  for (const d of folders) fs.mkdirSync(path.join(dir, d))
  // The steward keeps a cook's original beside a rebuilt report; it lives under reports/.
  fs.writeFileSync(path.join(dir, 'reports', 'api-cook.md.invalid'), 'original\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not ours\n')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(dry.code, 0, dry.err)
  const unknown = dry.json.kept.filter((k) => k.reason === 'unknown').map((k) => path.basename(k.path))
  assert.deepEqual(unknown, ['notes.txt'])
  assert.ok(!dry.json.would_remove.some((r) => r.path.startsWith(dir + path.sep)), 'nothing in the record is removable')
})

test('a trials folder with trial records is kept as durable, not unknown', () => {
  const fx = makeRepo()
  const dir = makeDish(fx)
  fs.mkdirSync(path.join(dir, 'trials', 'cache-warm'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'trials', 'cache-warm', 'trial.md'), 'trial\n')
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not ours\n')
  const dry = run(fx, ['--dish', SLUG])
  assert.equal(dry.code, 0, dry.err)
  // Only the stray file is unknown; the trial record is part of the durable record.
  const unknown = dry.json.kept.filter((k) => k.reason === 'unknown').map((k) => path.basename(k.path))
  assert.deepEqual(unknown, ['notes.txt'])
  assert.ok(!dry.json.would_remove.some((r) => r.path.startsWith(path.join(dir, 'trials') + path.sep)), 'trial records are not removable')
})
