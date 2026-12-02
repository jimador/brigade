// Tests for the busser's artifact store and cache handling: it lists a finished dish's
// intermediate and lost store rows, prunes them through brigade-store on --apply, removes the
// caches a plan marks disposable, and only lists every other cache. Each test builds a
// throwaway git repo with a store made by brigade-store itself.
// Run with: node --test test/scripts/busser-store.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUSSER = path.join(ROOT, 'scripts', 'brigade-busser')
const STORE = path.join(ROOT, 'scripts', 'brigade-store')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeRepo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busser-store-')))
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
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\nbuild-cache/\n')
  return { base, repo, home }
}

function env(fx) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR']) delete e[k]
  return e
}

function run(fx, args, script = BUSSER) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null }
}

function store(fx, args) {
  return execFileSync(process.execPath, [STORE, ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
}

// A finished dish whose plan started a minute ago, with any extra frontmatter lines.
function makeDish(fx, slug, extra = []) {
  const dir = path.join(fx.repo, '.brigade', 'dishes', slug)
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  const created = new Date(Date.now() - 60000).toISOString().replace(/\.\d+Z$/, 'Z')
  fs.writeFileSync(path.join(dir, 'PLAN.md'), ['---', 'doc: plan', 'schema: 1', 'dish: ' + slug, 'ticket: t1', 'source: local',
    'created: ' + created, 'delivery_branch: feat/' + slug, 'items: []', ...extra, '---', '', '# Plan', ''].join('\n'))
  fs.writeFileSync(path.join(dir, 'reports', 'acceptance-verdict.md'), 'accepted\n')
  return dir
}

// Stores a file of the given size and class for a dish and returns its manifest row.
function put(fx, slug, cls, name, size) {
  const file = path.join(fx.base, name)
  fs.writeFileSync(file, Buffer.alloc(size, name))
  return JSON.parse(store(fx, ['put', file, '--class', cls, '--dish', slug, '--by', 'item-a', '--name', name, '--json']))
}

function storeRoot(fx) {
  return path.join(fx.repo, '.brigade', 'store')
}

// Rewrites one manifest row's created time, to make it look older than the dish.
function backdate(fx, id, created) {
  const file = path.join(storeRoot(fx), 'manifest.jsonl')
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => {
    if (!l.trim()) return l
    const row = JSON.parse(l)
    return row.id === id ? JSON.stringify({ ...row, created }) : l
  })
  fs.writeFileSync(file, lines.join('\n'))
}

function liveIds(fx) {
  return JSON.parse(store(fx, ['list', '--json'])).map((r) => r.id)
}

function makeCache(dir, bytes) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.alloc(bytes))
}

const byPath = (rows, p) => rows.find((r) => r.path === p)

test('a dry run lists intermediate and lost rows from this dish, keeps older ones and never lists final or evidence', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const inter = put(fx, 'acme', 'intermediate', 'inter.bin', 1000)
  const lost = put(fx, 'acme', 'lost', 'lost.bin', 300)
  const old = put(fx, 'acme', 'intermediate', 'old.bin', 200)
  const fin = put(fx, 'acme', 'final', 'final.bin', 50)
  const ev = put(fx, 'acme', 'evidence', 'evidence.bin', 60)
  put(fx, 'other', 'intermediate', 'other.bin', 70)
  backdate(fx, old.id, '2020-01-01T00:00:00Z')
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(r.code, 0, r.err)
  const rows = r.json.would_remove.filter((w) => w.kind === 'store')
  assert.deepEqual(rows.map((w) => w.id).sort(), [inter.id, lost.id].sort())
  const i = rows.find((w) => w.id === inter.id)
  assert.equal(i.class, 'intermediate')
  assert.equal(i.bytes, 1000)
  assert.equal(i.path, path.join(storeRoot(fx), inter.path))
  assert.equal(rows.find((w) => w.id === lost.id).bytes, 300)
  assert.equal(byPath(r.json.kept, path.join(storeRoot(fx), old.path)).reason, 'predates-dish')
  const all = JSON.stringify(r.json)
  for (const row of [fin, ev]) assert.ok(!all.includes(row.id) && !all.includes(row.sha256), row.class + ' row appears in the report')
  assert.equal(r.json.extra.bytes_freed_store, 0)
  assert.equal(r.json.bytes_freed, 0)
  assert.equal(liveIds(fx).length, 6)
})

test('apply prunes the listed rows, records bytes_freed_store and leaves protected and older rows', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const inter = put(fx, 'acme', 'intermediate', 'inter.bin', 1000)
  const lost = put(fx, 'acme', 'lost', 'lost.bin', 300)
  const old = put(fx, 'acme', 'lost', 'old.bin', 200)
  const fin = put(fx, 'acme', 'final', 'final.bin', 50)
  const ev = put(fx, 'acme', 'evidence', 'evidence.bin', 60)
  backdate(fx, old.id, '2020-01-01T00:00:00Z')
  const a = run(fx, ['--dish', 'acme', '--apply', '--record'])
  assert.equal(a.code, 0, a.err)
  assert.equal(a.json.extra.bytes_freed_store, 1300)
  assert.equal(a.json.bytes_freed, 0)
  const removed = a.json.removed.filter((x) => x.kind === 'store')
  assert.deepEqual(removed.map((x) => x.path).sort(), [inter, lost].map((x) => path.join(storeRoot(fx), x.path)).sort())
  assert.ok(!fs.existsSync(path.join(storeRoot(fx), inter.path)))
  assert.ok(!fs.existsSync(path.join(storeRoot(fx), lost.path)))
  assert.deepEqual(liveIds(fx).sort(), [old.id, fin.id, ev.id].sort())
  for (const row of [old, fin, ev]) assert.ok(fs.existsSync(path.join(storeRoot(fx), row.path)))
  const v = spawnSync(process.execPath, [VALIDATE, path.join(fx.repo, a.json.recorded)], { encoding: 'utf8', env: env(fx) })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('apply with --from prunes only the store ids the saved dry run listed', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const first = put(fx, 'acme', 'intermediate', 'first.bin', 100)
  const dry = run(fx, ['--dish', 'acme'])
  const saved = path.join(fx.base, 'dry.json')
  fs.writeFileSync(saved, dry.out)
  const later = put(fx, 'acme', 'intermediate', 'later.bin', 100)
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved])
  assert.equal(a.code, 0, a.err)
  assert.deepEqual(a.json.removed.map((x) => x.id), [first.id])
  assert.deepEqual(liveIds(fx), [later.id])
  assert.equal(a.json.extra.bytes_freed_store, 100)
})

test('an unfinished dish lists no store rows and the key stays out without a store', () => {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  fs.rmSync(path.join(dir, 'reports', 'acceptance-verdict.md'))
  let r = run(fx, ['--dish', 'acme'])
  assert.ok(!('bytes_freed_store' in r.json.extra))
  put(fx, 'acme', 'intermediate', 'inter.bin', 100)
  r = run(fx, ['--dish', 'acme', '--apply'])
  assert.deepEqual(r.json.removed, [])
  assert.equal(r.json.extra.bytes_freed_store, 0)
  assert.equal(liveIds(fx).length, 1)
})

test('a disposable cache is removed on apply; other caches are listed with their size and stay', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', ['disposable_caches:', '  - .brigade/store/cache/acme-build', '  - "build-cache"'])
  put(fx, 'acme', 'final', 'final.bin', 10)
  const disposable = path.join(storeRoot(fx), 'cache', 'acme-build')
  const kept = path.join(storeRoot(fx), 'cache', 'shared-models')
  const inRepo = path.join(fx.repo, 'build-cache')
  makeCache(disposable, 500)
  makeCache(kept, 700)
  makeCache(inRepo, 900)
  const dry = run(fx, ['--dish', 'acme'])
  assert.equal(dry.code, 0, dry.err)
  const caches = dry.json.would_remove.filter((w) => w.kind === 'cache')
  assert.deepEqual(caches.map((c) => [c.path, c.bytes]).sort(), [[disposable, 500], [inRepo, 900]].sort())
  assert.deepEqual(byPath(dry.json.kept, kept), { path: kept, reason: 'cache-not-disposable', bytes: 700 })
  assert.deepEqual(dry.json.extra.caches.map((c) => [c.path, c.bytes, c.disposable]).sort(),
    [[disposable, 500, true], [inRepo, 900, true], [kept, 700, false]].sort())
  assert.ok(fs.existsSync(disposable))
  const a = run(fx, ['--dish', 'acme', '--apply', '--record'])
  assert.equal(a.code, 0, a.err)
  assert.ok(!fs.existsSync(disposable))
  assert.ok(!fs.existsSync(inRepo))
  assert.ok(fs.existsSync(kept))
  assert.equal(a.json.bytes_freed, 1400)
  assert.equal(byPath(a.json.kept, kept).reason, 'cache-not-disposable')
  const v = spawnSync(process.execPath, [VALIDATE, path.join(fx.repo, a.json.recorded)], { encoding: 'utf8', env: env(fx) })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('a flow list of disposable caches is read too', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', ['disposable_caches: [build-cache, ".brigade/store/cache/acme-build"]'])
  makeCache(path.join(fx.repo, 'build-cache'), 10)
  makeCache(path.join(storeRoot(fx), 'cache', 'acme-build'), 20)
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.would_remove.filter((w) => w.kind === 'cache').length, 2)
})

test('tracked, absolute, climbing, home, symlinked and store-internal cache paths are refused', () => {
  const fx = makeRepo()
  put(fx, 'acme', 'final', 'final.bin', 10)
  fs.mkdirSync(path.join(fx.base, 'outside'))
  fs.symlinkSync(path.join(fx.base, 'outside'), path.join(fx.repo, 'build-cache'))
  makeDish(fx, 'acme', ['disposable_caches:', '  - README.md', '  - ' + path.join(fx.base, 'outside'), '  - ../outside',
    '  - ~/models', '  - build-cache', '  - .brigade/store/objects', '  - .brigade/store/manifest.jsonl', '  - .brigade/store/cache'])
  fs.mkdirSync(path.join(storeRoot(fx), 'cache'), { recursive: true })
  const before = fs.readFileSync(path.join(storeRoot(fx), 'manifest.jsonl'), 'utf8')
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.json.would_remove.filter((w) => w.kind === 'cache'), [])
  const reason = (p) => (byPath(r.json.refused, p) || {}).reason
  assert.equal(reason(path.join(fx.repo, 'README.md')), 'tracked')
  assert.equal(reason(path.join(fx.base, 'outside')), 'outside-roots')
  assert.equal(r.json.refused.filter((x) => x.path === path.join(fx.base, 'outside')).length, 2)
  assert.equal(reason('~/models'), 'outside-roots')
  assert.equal(reason(path.join(fx.repo, 'build-cache')), 'symlink')
  assert.equal(reason(path.join(storeRoot(fx), 'objects')), 'off-limits')
  assert.equal(reason(path.join(storeRoot(fx), 'manifest.jsonl')), 'off-limits')
  assert.equal(reason(path.join(storeRoot(fx), 'cache')), 'off-limits')
  const a = run(fx, ['--dish', 'acme', '--apply'])
  assert.deepEqual(a.json.removed, [])
  assert.ok(fs.existsSync(path.join(fx.repo, 'README.md')))
  assert.ok(fs.existsSync(path.join(fx.base, 'outside')))
  assert.equal(fs.readFileSync(path.join(storeRoot(fx), 'manifest.jsonl'), 'utf8'), before)
})

test('a forged cache row in --from that the plan does not name is never removed', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const victim = path.join(fx.repo, 'build-cache')
  makeCache(victim, 10)
  const saved = path.join(fx.base, 'forged.json')
  fs.writeFileSync(saved, JSON.stringify({ dish: 'acme', would_remove: [{ kind: 'cache', path: victim, bytes: 10 }] }))
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved])
  assert.equal(a.code, 0, a.err)
  assert.deepEqual(a.json.removed, [])
  assert.ok(fs.existsSync(victim))
  assert.equal(byPath(a.json.kept, victim).reason, 'changed-since-dry-run: not-disposable')
})

test('with store.budgetGb set the budget is the store usage and warns at 90% or more', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  put(fx, 'acme', 'final', 'final.bin', 4096)
  const cfg = path.join(fx.repo, '.brigade', 'config.local.json')
  fs.writeFileSync(cfg, JSON.stringify({ store: { budgetGb: 0.000001 } }))
  let r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_basis, 'store.budgetGb')
  assert.ok(r.json.extra.budget_used_pct >= 90)
  assert.equal(r.json.extra.budget_warning, true)
  fs.writeFileSync(cfg, JSON.stringify({ store: { budgetGb: 1000 } }))
  r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_basis, 'store.budgetGb')
  assert.equal(r.json.extra.budget_warning, false)
  fs.rmSync(cfg)
  r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_basis, 'disk')
})

// The busser as it was before the store work, found in git history. Null when history is
// not there (a shallow or exported checkout), and the comparison is then skipped.
function baselineBusser(dir) {
  let commits = []
  try {
    commits = git(ROOT, 'log', '--format=%H', '--', 'scripts/brigade-busser').split('\n').filter(Boolean)
  } catch {
    return null
  }
  for (const c of commits) {
    let src
    try {
      src = git(ROOT, 'show', c + ':scripts/brigade-busser')
    } catch {
      continue
    }
    if (src.includes('disposable_caches')) continue
    // brigade-config reads its defaults and schema from beside the scripts folder.
    for (const sub of ['scripts', 'config', 'schemas']) fs.cpSync(path.join(ROOT, sub), path.join(dir, sub), { recursive: true })
    const file = path.join(dir, 'scripts', 'brigade-busser')
    fs.writeFileSync(file, src + '\n')
    return file
  }
  return null
}

// One finished dish with merged item work, scratch and a deterministic budget.
function plainFixture() {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  fs.mkdirSync(path.join(dir, 'tmp'))
  fs.writeFileSync(path.join(dir, 'tmp', 'scratch.txt'), 'scratch\n')
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ busser: { diskBudgetGb: 1 } }))
  const branch = 'wip/acme/a'
  const wt = path.join(fx.repo, '.brigade', 'worktrees', 'acme--a')
  git(fx.repo, 'worktree', 'add', '-q', '-b', branch, wt, 'main')
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'item a')
  git(fx.repo, 'merge', '-q', '--no-ff', '-m', 'land a', branch)
  fs.writeFileSync(path.join(dir, 'reports', 'a-cook.md'),
    ['---', 'doc: report', 'schema: 1', 'dish: acme', 'item: a', 'status: done', 'attempt: 1', 'branch: ' + branch, 'files_changed: []', 'commands: []', '---', ''].join('\n'))
  const later = Date.now() + 3600000
  for (const f of ['PLAN.md', path.join('reports', 'acceptance-verdict.md')]) fs.utimesSync(path.join(dir, f), later / 1000, later / 1000)
  return fx
}

test('with no store and no disposable caches the output is byte for byte what the older busser prints', (t) => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busser-baseline-')))
  const old = baselineBusser(scratch)
  if (!old) {
    t.skip('no pre-store busser in git history')
    return
  }
  const fx = plainFixture()
  for (const args of [['--dish', 'acme'], ['--all'], ['--dish', 'acme', '--json']]) {
    const now = run(fx, args)
    const then = run(fx, args, old)
    assert.equal(now.code, 0, now.err)
    assert.equal(now.out, then.out, args.join(' '))
  }
  // Apply changes the repo, so each busser gets its own copy of the fixture.
  const a = plainFixture()
  const b = plainFixture()
  const outA = run(a, ['--dish', 'acme', '--apply']).out.split(a.base).join('<base>')
  const outB = run(b, ['--dish', 'acme', '--apply'], old).out.split(b.base).join('<base>')
  assert.ok(outA.includes('"removed"'))
  assert.equal(outA, outB)
})
