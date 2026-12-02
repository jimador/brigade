// Tests for scripts/brigade-store, the artifact store, and the store settings brigade-config
// reads for it. Every test builds a throwaway git repo and runs the real commands against it.
// Run with: node --test test/scripts/store-artifacts.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const STORE = path.join(ROOT, 'scripts', 'brigade-store')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')
const { CLASSES } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'store.mjs')).href)

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeRepo({ exclude = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'store-')))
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
  if (exclude) fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\n')
  fs.mkdirSync(path.join(repo, '.brigade'), { recursive: true })
  return { base, repo, home, store: path.join(repo, '.brigade', 'store') }
}

function env(fx, extra = {}) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo, ...extra }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR']) {
    if (!(k in extra)) delete e[k]
  }
  return e
}

function run(fx, args, { extraEnv = {}, cwd = fx.repo } = {}) {
  const r = spawnSync(process.execPath, [STORE, ...args], { cwd, encoding: 'utf8', env: env(fx, extraEnv) })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

function cfg(fx, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [CONFIG, ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx, extraEnv) })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

function file(fx, name, text) {
  const p = path.join(fx.repo, name)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text)
  return p
}

function put(fx, name, cls, { dish = 'd1', by = 'i1', labels = [], text = name + '\n' } = {}) {
  const p = file(fx, path.join('out', name), text)
  const r = run(fx, ['put', p, '--class', cls, '--dish', dish, '--by', by, '--name', 'out/' + name, ...labels.flatMap((l) => ['--label', l]), '--json'])
  assert.equal(r.code, 0, r.err)
  return JSON.parse(r.out)
}

const manifest = (fx) => fs.readFileSync(path.join(fx.store, 'manifest.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

// Rewrites one row's created time, the way a store that has been around a while looks.
function backdate(fx, id, created) {
  const rows = manifest(fx).map((r) => (r.id === id && r.sha256 ? { ...r, created } : r))
  fs.writeFileSync(path.join(fx.store, 'manifest.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
}

function appendRow(fx, row) {
  fs.appendFileSync(path.join(fx.store, 'manifest.jsonl'), JSON.stringify(row) + '\n')
}

test('classes prints the shared class list, one per line', () => {
  const fx = makeRepo()
  const r = run(fx, ['classes'])
  assert.equal(r.code, 0)
  assert.deepEqual(r.out.trim().split('\n'), CLASSES)
  assert.deepEqual(CLASSES, ['source', 'final', 'champion', 'superseded', 'evidence', 'lost', 'intermediate'])
})

test('put stores by sha256 under the store root and get returns the same bytes', () => {
  const fx = makeRepo()
  const row = put(fx, 'clip.mp4', 'final', { text: 'frame data\n' })
  assert.match(row.sha256, /^[0-9a-f]{64}$/)
  assert.equal(row.bytes, 11)
  assert.equal(row.class, 'final')
  assert.equal(row.dish, 'd1')
  assert.equal(row.by, 'i1')
  assert.equal(row.name, 'out/clip.mp4')
  for (const key of ['id', 'sha256', 'bytes', 'class', 'dish', 'by', 'name', 'created']) assert.ok(key in manifest(fx)[0], key)
  assert.ok(fs.existsSync(path.join(fx.store, 'objects', row.sha256.slice(0, 2), row.sha256)))
  const got = run(fx, ['get', row.id])
  assert.equal(got.code, 0, got.err)
  assert.equal(got.out, 'frame data\n')
  const out = path.join(fx.base, 'copy.mp4')
  assert.equal(run(fx, ['get', row.id, '--out', out]).code, 0)
  assert.equal(fs.readFileSync(out, 'utf8'), 'frame data\n')
  assert.equal(fs.readdirSync(path.join(fx.store, 'tmp')).length, 0, 'put leaves no temporary file behind')
})

test('put is idempotent: the same file, class, dish, item and name is one row', () => {
  const fx = makeRepo()
  const a = put(fx, 'a.bin', 'intermediate')
  const b = put(fx, 'a.bin', 'intermediate')
  assert.equal(a.id, b.id)
  assert.equal(b.existed, true)
  assert.equal(manifest(fx).length, 1)
})

test('get refuses an object whose size or hash no longer matches the manifest', () => {
  const fx = makeRepo()
  const row = put(fx, 'a.bin', 'final', { text: 'abcdef\n' })
  const obj = path.join(fx.store, row.path)
  fs.chmodSync(obj, 0o644)
  fs.writeFileSync(obj, 'abcdeX\n')
  let r = run(fx, ['get', row.id])
  assert.equal(r.code, 1)
  assert.match(r.err, /does not match its sha256/)
  fs.writeFileSync(obj, 'short\n')
  r = run(fx, ['get', row.id])
  assert.equal(r.code, 1)
  assert.match(r.err, /bytes, the manifest says 7/)
  assert.equal(run(fx, ['get', '0123456789abcdef']).code, 1, 'an unknown id is refused')
})

test('labels live in labels.jsonl beside the manifest, never in the manifest', () => {
  const fx = makeRepo()
  const row = put(fx, 'a.bin', 'champion', { labels: ['take 3', 'take 3', 'warm grade'] })
  assert.equal(run(fx, ['label', row.id, 'approved by alex']).code, 0)
  assert.equal(run(fx, ['label', row.id, 'warm grade']).code, 0)
  const r = run(fx, ['labels', row.id])
  assert.equal(r.code, 0)
  assert.deepEqual(r.out.trim().split('\n'), ['take 3', 'warm grade', 'approved by alex'])
  for (const m of manifest(fx)) assert.ok(!('label' in m) && !('labels' in m))
  const rows = fs.readFileSync(path.join(fx.store, 'labels.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows.length, 3)
  for (const l of rows) assert.deepEqual(Object.keys(l).sort(), ['created', 'id', 'label'])
  assert.equal(run(fx, ['label', row.id, 'two\nlines']).code, 2)
})

test('concurrent puts each append one whole row under the lock', async () => {
  const fx = makeRepo()
  const files = Array.from({ length: 8 }, (_, i) => file(fx, 'out/f' + i + '.bin', 'content ' + i + '\n'))
  const runs = files.map((p, i) => new Promise((resolve) => {
    const child = spawn(process.execPath, [STORE, 'put', p, '--class', 'intermediate', '--dish', 'd1', '--by', 'i' + i, '--label', 'batch'], { cwd: fx.repo, env: env(fx) })
    let err = ''
    child.stderr.on('data', (d) => { err += d })
    child.on('close', (code) => resolve({ code, err }))
  }))
  for (const r of await Promise.all(runs)) assert.equal(r.code, 0, r.err)
  const rows = manifest(fx)
  assert.equal(rows.length, 8)
  assert.equal(new Set(rows.map((r) => r.id)).size, 8)
  const labels = fs.readFileSync(path.join(fx.store, 'labels.jsonl'), 'utf8').trim().split('\n')
  assert.equal(labels.length, 8)
  assert.ok(!fs.existsSync(path.join(fx.store, '.lock')), 'the lock is released')
})

test('recover-lock clears a lock its holder left, and keeps a live one without --force', () => {
  const fx = makeRepo()
  put(fx, 'a.bin', 'intermediate')
  const lock = path.join(fx.store, '.lock')
  fs.mkdirSync(lock)
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, created: new Date().toISOString() }))
  let r = run(fx, ['recover-lock'])
  assert.equal(r.code, 1, 'a live holder is not cleared without --force')
  assert.ok(fs.existsSync(lock))
  // A dead holder: a child that has already exited.
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: Number(dead), created: new Date().toISOString() }))
  r = run(fx, ['recover-lock'])
  assert.equal(r.code, 0, r.err)
  assert.ok(!fs.existsSync(lock))
  assert.ok(fs.readdirSync(fx.store).some((n) => n.startsWith('.lock-broken-')), 'the old lock is set aside, not deleted')
  fs.mkdirSync(lock)
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid }))
  assert.equal(run(fx, ['recover-lock', '--force']).code, 0)
  assert.ok(!fs.existsSync(lock))
  put(fx, 'b.bin', 'intermediate')
})

test('put refuses a store root that git tracks, and accepts one outside the repo', () => {
  const fx = makeRepo()
  file(fx, 'data/keep.txt', 'tracked\n')
  git(fx.repo, 'add', 'data/keep.txt')
  git(fx.repo, 'commit', '-q', '-m', 'data')
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { root: 'data' } }))
  const p = file(fx, 'out/a.bin', 'x\n')
  let r = run(fx, ['put', p, '--class', 'final', '--dish', 'd1', '--by', 'i1'])
  assert.equal(r.code, 1)
  assert.match(r.err, /holds files git tracks/)
  assert.ok(!fs.existsSync(path.join(fx.repo, 'data', 'manifest.jsonl')))
  const outside = path.join(fx.base, 'elsewhere', 'store')
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { root: outside } }))
  r = run(fx, ['put', p, '--class', 'final', '--dish', 'd1', '--by', 'i1'])
  assert.equal(r.code, 0, r.err)
  assert.ok(fs.existsSync(path.join(outside, 'manifest.jsonl')))
  assert.equal(run(fx, ['root']).out.trim(), outside)
})

test('from a linked worktree the store resolves to the main checkout', () => {
  const fx = makeRepo()
  const wt = path.join(fx.base, 'wt', 'd1--i1')
  git(fx.repo, 'worktree', 'add', '-q', '-b', 'wip/d1/i1', wt)
  fs.writeFileSync(path.join(wt, 'render.bin'), 'render\n')
  const r = spawnSync(process.execPath, [STORE, 'put', 'render.bin', '--class', 'intermediate', '--dish', 'd1', '--by', 'i1'], {
    cwd: wt, encoding: 'utf8', env: env(fx, { BRIGADE_PROJECT_DIR: wt }),
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(manifest(fx).length, 1, 'the row is in the main checkout store')
  assert.ok(!fs.existsSync(path.join(wt, '.brigade', 'store')))
})

test('list filters by class and dish, and du sums by class against the budget', () => {
  const fx = makeRepo()
  put(fx, 'a.bin', 'final', { text: 'aaaa\n' })
  put(fx, 'b.bin', 'intermediate', { text: 'bbbbbbbb\n' })
  put(fx, 'c.bin', 'intermediate', { dish: 'd2', text: 'cc\n' })
  let r = run(fx, ['list', '--class', 'intermediate', '--json'])
  assert.equal(JSON.parse(r.out).length, 2)
  r = run(fx, ['list', '--class', 'intermediate', '--dish', 'd2', '--json'])
  assert.deepEqual(JSON.parse(r.out).map((x) => x.name), ['out/c.bin'])
  assert.equal(run(fx, ['list', '--class', 'nope']).code, 2)
  r = run(fx, ['du', '--json'])
  const du = JSON.parse(r.out)
  assert.equal(du.bytes, 5 + 9 + 3)
  assert.deepEqual(du.classes, { final: { objects: 1, bytes: 5 }, intermediate: { objects: 2, bytes: 12 } })
  assert.equal(du.budget_gb, null)
  r = run(fx, ['du'])
  assert.match(r.out, /^final: 1 object, 5 B$/m)
  assert.match(r.out, /^total: 3 objects, 17 B \(no budget set\)$/m)
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { budgetGb: 1 } }))
  assert.equal(JSON.parse(run(fx, ['du', '--json']).out).budget_from, 'store.budgetGb')
  assert.match(run(fx, ['du']).out, /of 1 GB budget \(0%, store\.budgetGb\)/)
})

test('a station profile storage.budgetGb wins over store.budgetGb', () => {
  const fx = makeRepo()
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { budgetGb: 10 } }))
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local-lights.json'), JSON.stringify({ storage: { budgetGb: 2 } }))
  let du = JSON.parse(run(fx, ['du', '--json']).out)
  assert.equal(du.budget_gb, 10)
  du = JSON.parse(run(fx, ['du', '--json', '--station', 'lights']).out)
  assert.equal(du.budget_gb, 2)
  assert.equal(du.budget_from, 'storage.budgetGb')
  du = JSON.parse(run(fx, ['du', '--json'], { extraEnv: { BRIGADE_STATION: 'lights' } }).out)
  assert.equal(du.budget_gb, 2)
})

test('du --if-any prints nothing when there is no store', () => {
  const fx = makeRepo()
  const r = run(fx, ['du', '--if-any'])
  assert.equal(r.code, 0)
  assert.equal(r.out, '')
})

test('prune refuses every protected class, in any case, and changes nothing', () => {
  const fx = makeRepo()
  const rows = ['source', 'final', 'champion', 'evidence', 'superseded'].map((c) => put(fx, c + '.bin', c))
  const before = fs.readFileSync(path.join(fx.store, 'manifest.jsonl'), 'utf8')
  for (const cls of ['source', 'final', 'Final', 'CHAMPION', 'evidence', 'Superseded']) {
    const r = run(fx, ['prune', '--dish', 'd1', '--class', cls, '--before', '2999-01-01', '--apply'])
    assert.equal(r.code, 1, cls)
    assert.match(r.err, /never pruned/)
  }
  assert.equal(fs.readFileSync(path.join(fx.store, 'manifest.jsonl'), 'utf8'), before, 'no row is marked')
  for (const row of rows) assert.ok(fs.existsSync(path.join(fx.store, row.path)), row.class + ' file kept')
  assert.equal(run(fx, ['prune', '--dish', 'd1', '--class', 'bogus', '--before', '2999-01-01']).code, 2)
})

test('prune without --dish needs --all, and --all stays a dry run without --apply', () => {
  const fx = makeRepo()
  const a = put(fx, 'a.bin', 'intermediate')
  const b = put(fx, 'b.bin', 'lost', { dish: 'd2' })
  let r = run(fx, ['prune', '--class', 'intermediate', '--before', '2999-01-01'])
  assert.equal(r.code, 2)
  assert.match(r.err, /--all/)
  r = run(fx, ['prune', '--all', '--class', 'intermediate', '--before', '2999-01-01', '--json'])
  assert.equal(r.code, 0, r.err)
  const dry = JSON.parse(r.out)
  assert.equal(dry.mode, 'dry-run')
  assert.deepEqual(dry.would_prune.map((x) => x.id), [a.id])
  assert.ok(fs.existsSync(path.join(fx.store, a.path)))
  r = run(fx, ['prune', '--all', '--class', 'Lost', '--before', '2999-01-01', '--apply', '--json'])
  const done = JSON.parse(r.out)
  assert.deepEqual(done.pruned.map((x) => x.id), [b.id])
  assert.ok(!fs.existsSync(path.join(fx.store, b.path)))
  assert.ok(fs.existsSync(path.join(fx.store, a.path)), 'another class is untouched')
  assert.deepEqual(JSON.parse(run(fx, ['list', '--json']).out).map((x) => x.id), [a.id])
  const last = manifest(fx).at(-1)
  assert.deepEqual(Object.keys(last).sort(), ['by', 'id', 'pruned'], 'pruning appends a mark, it never rewrites a row')
})

test('prune keeps rows on or after --before, honours --since and --id, and keeps shared content', () => {
  const fx = makeRepo()
  const old = put(fx, 'old.bin', 'intermediate', { text: 'same\n' })
  const fresh = put(fx, 'fresh.bin', 'intermediate')
  const kept = put(fx, 'kept.bin', 'final', { text: 'same\n' })
  backdate(fx, old.id, '2026-01-10T00:00:00Z')
  backdate(fx, fresh.id, '2026-03-01T00:00:00Z')
  let r = JSON.parse(run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2026-02-01', '--json']).out)
  assert.deepEqual(r.would_prune.map((x) => x.id), [old.id])
  r = JSON.parse(run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2026-04-01', '--since', '2026-02-01T00:00:00Z', '--json']).out)
  assert.deepEqual(r.would_prune.map((x) => x.id), [fresh.id])
  r = JSON.parse(run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2026-04-01', '--id', old.id, '--json']).out)
  assert.deepEqual(r.would_prune.map((x) => x.id), [old.id])
  r = JSON.parse(run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2026-02-01', '--apply', '--json']).out)
  assert.deepEqual(r.pruned.map((x) => x.id), [old.id])
  assert.equal(r.bytes_freed, 0, 'the content is still used by a final row')
  assert.ok(fs.existsSync(path.join(fx.store, kept.path)))
  assert.equal(run(fx, ['get', kept.id]).out, 'same\n')
  assert.equal(run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2026-13-01']).code, 2)
})

test('prune skips and reports rows whose path climbs out, is absolute outside, or is a symlink that leads out', () => {
  const fx = makeRepo()
  put(fx, 'a.bin', 'intermediate')
  const outside = path.join(fx.base, 'precious.txt')
  fs.writeFileSync(outside, 'do not delete\n')
  const sha = 'b'.repeat(64)
  appendRow(fx, { id: '1111111111111111', sha256: sha, bytes: 14, class: 'intermediate', dish: 'd1', by: 'i1', name: 'x', path: '../../precious.txt', created: '2026-01-01T00:00:00Z' })
  appendRow(fx, { id: '2222222222222222', sha256: sha, bytes: 14, class: 'intermediate', dish: 'd1', by: 'i1', name: 'y', path: outside, created: '2026-01-01T00:00:00Z' })
  const linkSha = 'c'.repeat(64)
  const linkPath = path.join('objects', 'cc', linkSha)
  fs.mkdirSync(path.join(fx.store, 'objects', 'cc'), { recursive: true })
  fs.symlinkSync(outside, path.join(fx.store, linkPath))
  appendRow(fx, { id: '3333333333333333', sha256: linkSha, bytes: 14, class: 'intermediate', dish: 'd1', by: 'i1', name: 'z', path: linkPath, created: '2026-01-01T00:00:00Z' })
  const r = run(fx, ['prune', '--dish', 'd1', '--class', 'intermediate', '--before', '2999-01-01', '--apply', '--json'])
  assert.equal(r.code, 0, r.err)
  const out = JSON.parse(r.out)
  const reasons = Object.fromEntries(out.skipped.map((s) => [s.id, s.reason]))
  assert.deepEqual(reasons, { '1111111111111111': 'dot-dot', '2222222222222222': 'outside-root', '3333333333333333': 'symlink-out' })
  assert.equal(out.pruned.length, 1)
  assert.equal(fs.readFileSync(outside, 'utf8'), 'do not delete\n')
  assert.ok(fs.lstatSync(path.join(fx.store, linkPath)).isSymbolicLink(), 'the link itself is left for a person to look at')
  assert.equal(run(fx, ['get', '3333333333333333']).code, 1)
})

test('doctor accepts the store defaults and rejects an unknown store key or a bad budget', () => {
  const fx = makeRepo()
  assert.equal(cfg(fx, ['doctor']).code, 0)
  assert.equal(cfg(fx, ['get', 'store.root']).out.trim(), path.join(fx.repo, '.brigade', 'store'))
  assert.equal(JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json']).out).value, null)
  assert.equal(JSON.parse(cfg(fx, ['get', 'leases.staleAfterMinutes', '--json']).out).value, 60)
  for (const [set, why] of [['store.cache=1', /store\.cache: unknown key/], ['store.budgetGb=0', /store\.budgetGb must be null or a number above 0/],
    ['store.budgetGb="big"', /store\.budgetGb/], ['store.root="."', /store\.root must not be the repo root/],
    ['storage.budgetGb=-1', /storage\.budgetGb must be a number above 0/], ['leases.staleAfterMinutes=0', /leases\.staleAfterMinutes must be a number above 0/],
    ['leases.after=1', /leases\.after: unknown key/]]) {
    const r = cfg(fx, ['--set', set, 'doctor'])
    assert.equal(r.code, 1, set)
    assert.match(r.out + r.err, why, set)
  }
})

test('the menu store root and disk budget sit where the menu station does: above global, below the repo files', () => {
  const fx = makeRepo()
  const menu = { BRIGADE_USER_STORE_ROOT: path.join(fx.base, 'menu-store'), BRIGADE_USER_DISK_BUDGET_GB: '5' }
  let r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json'], menu).out)
  assert.deepEqual([r.value, r.from], [5, 'userConfig'])
  r = JSON.parse(cfg(fx, ['get', 'store.root', '--json'], menu).out)
  assert.deepEqual([r.value, r.from], [path.join(fx.base, 'menu-store'), 'userConfig'])
  assert.match(cfg(fx, ['layers'], menu).out, /userConfig\s+found\s+environment: .*BRIGADE_USER_STORE_ROOT/)
  fs.mkdirSync(path.join(fx.home, '.brigade'), { recursive: true })
  fs.writeFileSync(path.join(fx.home, '.brigade', 'config.json'), JSON.stringify({ store: { budgetGb: 7 } }))
  r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json'], menu).out)
  assert.deepEqual([r.value, r.from], [5, 'userConfig'], 'the menu beats your global file, as the station row does')
  r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json']).out)
  assert.deepEqual([r.value, r.from], [7, 'global'], 'with the menu empty the global file counts')
  fs.writeFileSync(path.join(fx.repo, 'brigade.config.json'), JSON.stringify({ store: { budgetGb: 8 } }))
  r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json'], menu).out)
  assert.deepEqual([r.value, r.from], [8, 'team'])
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { budgetGb: 9 } }))
  r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json'], menu).out)
  assert.deepEqual([r.value, r.from], [9, 'local'])
  r = JSON.parse(cfg(fx, ['get', 'store.budgetGb', '--json'], { ...menu, BRIGADE_STORE_BUDGET_GB: '11' }).out)
  assert.deepEqual([r.value, r.from], [11, 'env BRIGADE_STORE_BUDGET_GB'], 'the environment beats the files')
  r = cfg(fx, ['doctor'], { BRIGADE_USER_DISK_BUDGET_GB: 'lots' })
  assert.equal(r.code, 1)
  assert.match(r.out + r.err, /\[userConfig\] store\.budgetGb/)
  // The store itself follows the menu root when nothing else sets one.
  fs.rmSync(path.join(fx.repo, '.brigade', 'config.local.json'))
  const p = file(fx, 'out/a.bin', 'a\n')
  r = run(fx, ['put', p, '--class', 'final', '--dish', 'd1', '--by', 'i1'], { extraEnv: menu })
  assert.equal(r.code, 0, r.err)
  assert.ok(fs.existsSync(path.join(fx.base, 'menu-store', 'manifest.jsonl')))
})
