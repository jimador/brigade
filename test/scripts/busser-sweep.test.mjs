// Tests for scripts/brigade-busser, the cleanup script for finished dishes. Every test builds
// a throwaway git repo with dishes, worktrees and branches, runs the script against it and
// checks what it lists, what it removes and what it leaves alone.
// Run with: node --test test/scripts/busser-sweep.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUSSER = path.join(ROOT, 'scripts', 'brigade-busser')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const STATUS = path.join(ROOT, 'scripts', 'brigade-status')

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeRepo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busser-')))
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
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true })
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\nbrigade.config.json\n')
  return { base, repo, home }
}

function env(fx, extra = {}) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo, ...extra }
  delete e.BRIGADE_STATION
  delete e.CLAUDE_PROJECT_DIR
  return e
}

function run(fx, args, extraEnv) {
  const r = spawnSync(process.execPath, [BUSSER, ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx, extraEnv) })
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null }
}

function dishDir(fx, slug) {
  return path.join(fx.repo, '.brigade', 'dishes', slug)
}

// A dish with a plan and, unless finished is null, an acceptance verdict or ABANDONED marker.
function makeDish(fx, slug, { finished = 'verdict', items = [], delivery = 'feat/' + slug } = {}) {
  const dir = dishDir(fx, slug)
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  const lines = ['---', 'doc: plan', 'schema: 1', 'dish: ' + slug, 'ticket: t1', 'source: local', 'delivery_branch: ' + delivery, 'items:']
  for (const it of items) lines.push('  - { slug: ' + it.slug + ', status: ' + it.status + ' }')
  if (items.length === 0) lines[lines.length - 1] = 'items: []'
  lines.push('---', '', '# Plan', '')
  fs.writeFileSync(path.join(dir, 'PLAN.md'), lines.join('\n'))
  if (finished === 'verdict') fs.writeFileSync(path.join(dir, 'reports', 'acceptance-verdict.md'), 'accepted\n')
  if (finished === 'abandoned') fs.writeFileSync(path.join(dir, 'ABANDONED'), '2026-07-04 superseded\n')
  // The fixtures build worktrees after this, but a real dish finishes after its items were
  // cooked, so the finish markers are dated an hour ahead.
  finishAt(fx, slug, Date.now() + 3600000)
  return dir
}

function finishAt(fx, slug, ms) {
  const dir = dishDir(fx, slug)
  for (const f of ['PLAN.md', 'ABANDONED', path.join('reports', 'acceptance-verdict.md')]) {
    const p = path.join(dir, f)
    if (fs.existsSync(p)) fs.utimesSync(p, ms / 1000, ms / 1000)
  }
}

function recordBranch(fx, slug, item, branch) {
  fs.writeFileSync(path.join(dishDir(fx, slug), 'reports', item + '-cook.md'),
    ['---', 'doc: report', 'schema: 1', 'dish: ' + slug, 'item: ' + item, 'status: done', 'attempt: 1', 'branch: ' + branch, 'files_changed: []', 'commands: []', '---', ''].join('\n'))
}

// An item worktree under the default root on its own branch, with one commit, merged into
// main as asked: 'merge' (a real merge), 'squash' or 'none'.
function makeItem(fx, slug, item, merge = 'merge', { record = true } = {}) {
  const branch = 'wip/' + slug + '/' + item
  const wt = path.join(fx.repo, '.brigade', 'worktrees', slug + '--' + item)
  fs.mkdirSync(path.dirname(wt), { recursive: true })
  git(fx.repo, 'worktree', 'add', '-q', '-b', branch, wt, 'main')
  fs.writeFileSync(path.join(wt, item + '.txt'), item + '\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'item ' + item)
  if (merge === 'merge') git(fx.repo, 'merge', '-q', '--no-ff', '-m', 'land ' + item, branch)
  if (merge === 'squash') {
    git(fx.repo, 'merge', '-q', '--squash', branch)
    git(fx.repo, 'commit', '-q', '-m', 'squash ' + item)
  }
  if (record) recordBranch(fx, slug, item, branch)
  return { branch, wt }
}

// The dish's delivery branch, cut from main. With ahead, it carries one commit main lacks, so
// the busser has to keep it.
function makeDelivery(fx, slug, { ahead = false } = {}) {
  git(fx.repo, 'branch', 'feat/' + slug, 'main')
  if (ahead) {
    const commit = git(fx.repo, 'commit-tree', '-p', 'feat/' + slug, '-m', 'unmerged delivery work', 'HEAD^{tree}')
    git(fx.repo, 'update-ref', 'refs/heads/feat/' + slug, commit)
  }
}

function snapshot(fx) {
  const list = (dir) => {
    const out = []
    const walk = (d) => {
      for (const n of fs.readdirSync(d).sort()) {
        const p = path.join(d, n)
        out.push(path.relative(fx.repo, p))
        if (fs.lstatSync(p).isDirectory()) walk(p)
      }
    }
    if (fs.existsSync(dir)) walk(dir)
    return out.join('\n')
  }
  return [git(fx.repo, 'branch', '-a'), git(fx.repo, 'worktree', 'list'), list(path.join(fx.repo, '.brigade'))].join('\n#\n')
}

const reasonOf = (rows, suffix) => (rows.find((r) => r.path.endsWith(suffix)) || {}).reason

test('a dry run prints the report shape and changes nothing', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme-login', { items: [{ slug: 'api', status: 'done' }] })
  const { wt } = makeItem(fx, 'acme-login', 'api')
  makeDelivery(fx, 'acme-login')
  const before = snapshot(fx)
  const r = run(fx, ['--dish', 'acme-login'])
  assert.equal(r.code, 0, r.err)
  for (const key of ['dish', 'mode', 'removed', 'kept', 'refused', 'bytes_freed', 'would_remove']) assert.ok(key in r.json, key)
  assert.equal(r.json.mode, 'dry-run')
  assert.equal(r.json.bytes_freed, 0)
  assert.deepEqual(r.json.removed, [])
  assert.ok(r.json.would_remove.some((w) => w.kind === 'worktree' && w.path === wt))
  assert.ok(r.json.would_remove.some((w) => w.kind === 'branch' && w.branch === 'wip/acme-login/api'))
  assert.equal(snapshot(fx), before)
})

test('protected, unrecorded, squash-merged and dirty rows are kept or refused', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { items: [{ slug: 'a', status: 'done' }] })
  makeDelivery(fx, 'acme', { ahead: true })
  recordBranch(fx, 'acme', 'main-rec', 'main')
  recordBranch(fx, 'acme', 'del-rec', 'feat/acme')
  // A recorded branch checked out in a worktree outside the worktree root is protected.
  git(fx.repo, 'branch', 'wip/acme/out', 'main')
  git(fx.repo, 'worktree', 'add', '-q', path.join(fx.base, 'elsewhere'), 'wip/acme/out')
  recordBranch(fx, 'acme', 'out', 'wip/acme/out')
  // Merged but never recorded by the dish.
  makeItem(fx, 'acme', 'stray', 'merge', { record: false })
  makeItem(fx, 'acme', 'squashed', 'squash')
  const dirty = makeItem(fx, 'acme', 'dirty', 'merge')
  fs.writeFileSync(path.join(dirty.wt, 'wip.txt'), 'unsaved\n')
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(r.code, 0, r.err)
  assert.equal(reasonOf(r.json.kept, 'refs/heads/main'), 'protected')
  // A delivery branch main does not hold yet is kept, even when a report names it.
  assert.equal(reasonOf(r.json.kept, 'refs/heads/feat/acme'), 'not-contained')
  assert.equal(reasonOf(r.json.refused, 'refs/heads/wip/acme/out'), 'checked-out')
  assert.equal(reasonOf(r.json.kept, 'refs/heads/wip/acme/stray'), 'not-created-by-dish')
  assert.equal(reasonOf(r.json.kept, 'refs/heads/wip/acme/squashed'), 'not-contained')
  assert.equal(reasonOf(r.json.refused, 'acme--dirty'), 'dirty')
  assert.deepEqual(r.json.would_remove, [])
})

test('a recorded branch checked out in a worktree made after the dish finished is refused', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const late = makeItem(fx, 'acme', 'late')
  // The dish finished before this worktree existed, so the worktree is someone's live work.
  finishAt(fx, 'acme', Date.now() - 3600000)
  const before = snapshot(fx)
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(reasonOf(r.json.refused, 'refs/heads/' + late.branch), 'checked-out')
  assert.equal(reasonOf(r.json.refused, 'acme--late'), 'checked-out')
  assert.deepEqual(r.json.would_remove, [])
  const a = run(fx, ['--dish', 'acme', '--apply'])
  assert.deepEqual(a.json.removed, [])
  assert.equal(snapshot(fx), before)
})

test('a branch checked out in a new worktree after the dry run is refused at apply', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const item = makeItem(fx, 'acme', 'a')
  git(fx.repo, 'worktree', 'remove', item.wt)
  const dry = run(fx, ['--dish', 'acme'])
  assert.ok(dry.json.would_remove.some((w) => w.kind === 'branch' && w.branch === item.branch))
  const saved = path.join(fx.base, 'dry.json')
  fs.writeFileSync(saved, dry.out)
  const live = path.join(fx.base, 'live')
  git(fx.repo, 'worktree', 'add', '-q', live, item.branch)
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved])
  assert.equal(a.code, 0, a.err)
  assert.deepEqual(a.json.removed, [])
  assert.ok(a.json.refused.some((x) => x.path === 'refs/heads/' + item.branch && /checked-out/.test(x.reason)))
  assert.ok(git(fx.repo, 'branch', '--list', item.branch))
  assert.ok(fs.existsSync(live))
})

test('a manifest from an outside tool: dry run first, only ignored untracked paths inside the repo go', () => {
  const fx = makeRepo()
  fs.appendFileSync(path.join(fx.repo, '.git', 'info', 'exclude'), 'out/\n')
  fs.mkdirSync(path.join(fx.repo, 'out', 'frames'), { recursive: true })
  fs.writeFileSync(path.join(fx.repo, 'out', 'frames', 'f1.png'), Buffer.alloc(1024))
  fs.writeFileSync(path.join(fx.repo, 'notes.txt'), 'untracked, not ignored\n')
  const outside = path.join(fx.base, 'outside')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, path.join(fx.repo, 'out', 'link'))
  const wt = makeItem(fx, 'acme', 'a', 'merge', { record: false })
  makeDish(fx, 'acme')
  const manifest = path.join(fx.base, 'manifest.json')
  fs.writeFileSync(manifest, JSON.stringify([
    { path: 'out/frames', reason: 'render frames' },
    { path: 'README.md' },
    { path: 'notes.txt' },
    { path: outside },
    { path: 'out/link' },
    { path: path.relative(fx.repo, wt.wt) },
    { path: '.git' },
    { path: '.brigade/dishes/acme/PLAN.md' },
    { path: '../outside' },
  ]))
  const before = snapshot(fx)
  const dry = run(fx, ['--manifest', manifest])
  assert.equal(dry.code, 0, dry.err)
  assert.equal(dry.json.dish, null)
  assert.equal(snapshot(fx), before)
  assert.ok(fs.existsSync(path.join(fx.repo, 'out', 'frames', 'f1.png')))
  assert.deepEqual(dry.json.would_remove.map((w) => path.relative(fx.repo, w.path)), ['out/frames'])
  assert.equal(dry.json.would_remove[0].reason, 'render frames')
  const why = (suffix) => reasonOf(dry.json.refused, suffix)
  assert.equal(why('README.md'), 'tracked')
  assert.equal(why('notes.txt'), 'not-ignored')
  assert.equal(why('outside'), 'outside-roots')
  assert.equal(why('out/link'), 'symlink')
  assert.equal(why('acme--a'), 'inside-worktree')
  assert.equal(why('.git'), 'off-limits')
  assert.equal(why('PLAN.md'), 'off-limits')
  assert.notEqual(run(fx, ['--manifest', manifest, '--record']).code, 0, 'a manifest-only run has no dish to record in')
  const saved = path.join(fx.base, 'dry.json')
  fs.writeFileSync(saved, dry.out)
  // A row that was never in the manifest is not removed even if it appears in the saved file.
  const forged = JSON.parse(dry.out)
  forged.would_remove.push({ kind: 'manifest', path: path.join(fx.repo, 'notes.txt') })
  fs.writeFileSync(path.join(fx.base, 'forged.json'), JSON.stringify(forged))
  const a = run(fx, ['--manifest', manifest, '--apply', '--from', path.join(fx.base, 'forged.json')])
  assert.equal(a.code, 0, a.err)
  assert.ok(!fs.existsSync(path.join(fx.repo, 'out', 'frames')))
  assert.ok(fs.existsSync(path.join(fx.repo, 'notes.txt')))
  assert.ok(fs.existsSync(path.join(fx.repo, 'README.md')))
  assert.ok(fs.existsSync(outside))
  assert.ok(fs.existsSync(wt.wt))
  assert.ok(a.json.removed.some((x) => x.kind === 'manifest' && x.path.endsWith('frames')))
})

test('a bad slug is refused before anything is read', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  for (const bad of ['..', '../acme', '/etc', fx.repo, 'Acme', '-x']) {
    const r = run(fx, ['--dish', bad])
    assert.equal(r.code, 2, 'slug ' + bad)
  }
})

test('a scratch symlink to a sibling dish is refused and never followed', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const sibling = makeDish(fx, 'other', { finished: null })
  fs.mkdirSync(path.join(sibling, 'keep'))
  fs.writeFileSync(path.join(sibling, 'keep', 'x.txt'), 'x\n')
  fs.symlinkSync(path.join(sibling, 'keep'), path.join(dishDir(fx, 'acme'), 'scratch'))
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(reasonOf(r.json.refused, 'scratch'), 'symlink')
  const a = run(fx, ['--dish', 'acme', '--apply'])
  assert.equal(a.code, 0, a.err)
  assert.ok(fs.existsSync(path.join(sibling, 'keep', 'x.txt')))
})

test('an unfinished dish lists nothing; an older all-done merged dish counts as finished', () => {
  const fx = makeRepo()
  makeDish(fx, 'open', { finished: null, items: [{ slug: 'a', status: 'dispatched' }] })
  makeItem(fx, 'open', 'a')
  const r = run(fx, ['--dish', 'open'])
  assert.equal(r.json.finished, false)
  assert.deepEqual([r.json.would_remove, r.json.kept, r.json.refused], [[], [], []])

  makeDish(fx, 'old', { finished: null, items: [{ slug: 'b', status: 'done' }] })
  makeItem(fx, 'old', 'b')
  makeDelivery(fx, 'old')
  const o = run(fx, ['--dish', 'old'])
  assert.equal(o.json.finished, true)
  assert.equal(o.json.extra.finished_because, 'all-items-done-and-merged')
  assert.ok(o.json.would_remove.some((w) => w.branch === 'wip/old/b'))
})

test('an ABANDONED dish counts as finished', () => {
  const fx = makeRepo()
  makeDish(fx, 'gone', { finished: 'abandoned', items: [{ slug: 'a', status: 'todo' }] })
  const r = run(fx, ['--dish', 'gone'])
  assert.equal(r.json.finished, true)
  assert.equal(r.json.extra.finished_because, 'abandoned')
})

test('--record writes a cleanup report the validator accepts', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  makeItem(fx, 'acme', 'a')
  const r = run(fx, ['--dish', 'acme', '--record'])
  assert.equal(r.code, 0, r.err)
  assert.equal(r.json.bytes_freed, 0)
  const file = path.join(fx.repo, r.json.recorded)
  assert.match(path.basename(file), /^cleanup-\d{8}T\d{6}Z\.md$/)
  const v = spawnSync(process.execPath, [VALIDATE, file], { encoding: 'utf8', env: env(fx) })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('the validator rejects a missing mode and a non-object extra, and accepts unknown extra keys', () => {
  const fx = makeRepo()
  const dir = path.join(makeDish(fx, 'acme'), 'reports')
  const write = (name, overrides) => {
    const fm = { doc: 'cleanup_report', schema: '1', dish: 'acme', role: 'busser', model: 'script', created: '2026-07-04T03:10:00Z',
      mode: 'dry-run', removed: '[]', kept: '[]', refused: '[]', bytes_freed: '0', extra: '{"budget_used_pct": 3}', ...overrides }
    const body = Object.entries(fm).filter(([, v]) => v !== null).map(([k, v]) => k + ': ' + v)
    const file = path.join(dir, name)
    fs.writeFileSync(file, ['---', ...body, '---', '', '## Summary', ''].join('\n'))
    return spawnSync(process.execPath, [VALIDATE, file], { encoding: 'utf8', env: env(fx) }).status
  }
  assert.equal(write('cleanup-ok.md', {}), 0)
  assert.equal(write('cleanup-unknown.md', { extra: '{"stopped": [], "something_new": 1}' }), 0)
  assert.notEqual(write('cleanup-nomode.md', { mode: null }), 0)
  assert.notEqual(write('cleanup-extra.md', { extra: '[1, 2]' }), 0)
  assert.notEqual(write('cleanup-badbytes.md', { bytes_freed: '12' }), 0)
})

test('apply removes merged clean work, keeps a branch that moved, and never touches protected branches', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  makeDelivery(fx, 'acme', { ahead: true })
  recordBranch(fx, 'acme', 'del-rec', 'feat/acme')
  const clean = makeItem(fx, 'acme', 'clean')
  const moved = makeItem(fx, 'acme', 'moved')
  const dry = run(fx, ['--dish', 'acme'])
  const saved = path.join(fx.base, 'dry.json')
  fs.writeFileSync(saved, dry.out)
  assert.ok(dry.json.would_remove.some((w) => w.branch === moved.branch))
  // The moved item gains a commit after the dry run.
  fs.writeFileSync(path.join(moved.wt, 'late.txt'), 'late\n')
  git(moved.wt, 'add', '.')
  git(moved.wt, 'commit', '-q', '-m', 'late')
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved, '--record'])
  assert.equal(a.code, 0, a.err)
  assert.equal(a.json.mode, 'apply')
  assert.ok(!fs.existsSync(clean.wt))
  assert.ok(!git(fx.repo, 'branch', '--list', clean.branch))
  assert.ok(a.json.removed.some((r) => r.kind === 'branch' && r.path === 'refs/heads/' + clean.branch))
  assert.ok(fs.existsSync(moved.wt))
  assert.ok(git(fx.repo, 'branch', '--list', moved.branch))
  assert.ok(a.json.kept.some((k) => k.path === moved.wt && /not-contained/.test(k.reason)))
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/acme'))
  assert.ok(git(fx.repo, 'branch', '--list', 'main'))
  const v = spawnSync(process.execPath, [VALIDATE, path.join(fx.repo, a.json.recorded)], { encoding: 'utf8', env: env(fx) })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('apply with --from never acts on a row the dish did not list or record', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const stray = makeItem(fx, 'acme', 'stray', 'merge', { record: false })
  const saved = path.join(fx.base, 'forged.json')
  fs.writeFileSync(saved, JSON.stringify({ dish: 'acme', would_remove: [
    { kind: 'worktree', path: stray.wt, branch: stray.branch },
    { kind: 'branch', path: 'refs/heads/main', branch: 'main' },
    { kind: 'scratch', path: fx.repo },
  ] }))
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved])
  assert.equal(a.code, 0, a.err)
  assert.deepEqual(a.json.removed, [])
  assert.ok(fs.existsSync(stray.wt))
  assert.ok(git(fx.repo, 'branch', '--list', 'main'))
  assert.ok(fs.existsSync(path.join(fx.repo, 'README.md')))
})

test('the script never forces anything outside its one removal helper', () => {
  const src = fs.readFileSync(BUSSER, 'utf8')
  const start = src.indexOf('export function removePath(')
  const end = src.indexOf('\n}\n', start)
  assert.ok(start > 0 && end > start)
  const outside = src.slice(0, start) + src.slice(end)
  for (const banned of ['--force\'', '"--force"', 'branch -D', "'-D'", 'rm -rf', 'force: true', 'rmSync']) {
    assert.ok(!outside.includes(banned), banned + ' appears outside removePath')
  }
  assert.ok(!src.includes('force: true'))
})

test('removePath refuses ., /, home, the repo root, paths outside the roots and symlinks', async () => {
  const { removePath } = await import(pathToFileURL(BUSSER).href)
  const fx = makeRepo()
  const dish = makeDish(fx, 'acme')
  const outsideDir = path.join(fx.base, 'outside')
  fs.mkdirSync(outsideDir)
  fs.symlinkSync(outsideDir, path.join(dish, 'link'))
  for (const target of ['.', '/', os.homedir(), fx.repo, outsideDir, path.join(dish, 'link'), path.join(dish, '..', '..', '..')]) {
    assert.throws(() => removePath(target, [dish], fx.repo), /refused/, String(target))
  }
  assert.ok(fs.existsSync(outsideDir))
  fs.mkdirSync(path.join(dish, 'tmp'))
  removePath(path.join(dish, 'tmp'), [dish], fx.repo)
  assert.ok(!fs.existsSync(path.join(dish, 'tmp')))
})

test('isContained answers contained, not-contained, dirty and missing-branch', async () => {
  const { isContained } = await import(pathToFileURL(BUSSER).href)
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const merged = makeItem(fx, 'acme', 'merged')
  const open = makeItem(fx, 'acme', 'open', 'none')
  const opts = { root: fx.repo, targets: ['main'] }
  assert.deepEqual(isContained(merged.wt, merged.branch, opts), { contained: true, reason: 'contained' })
  assert.deepEqual(isContained(open.wt, open.branch, opts), { contained: false, reason: 'not-contained' })
  fs.writeFileSync(path.join(merged.wt, 'wip.txt'), 'x\n')
  assert.deepEqual(isContained(merged.wt, merged.branch, opts), { contained: false, reason: 'dirty' })
  assert.deepEqual(isContained(null, 'wip/acme/nope', opts), { contained: false, reason: 'missing-branch' })
})

test('--json prints the same envelope for one dish and for all, and --from reads it back', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  const item = makeItem(fx, 'acme', 'a')
  const one = run(fx, ['--dish', 'acme', '--json'])
  const all = run(fx, ['--all', '--json'])
  for (const r of [one, all]) {
    assert.deepEqual(Object.keys(r.json).sort(), ['dishes', 'mode', 'schema', 'tool'])
    assert.equal(r.json.schema, 1)
    assert.equal(r.json.tool, 'brigade-busser')
    assert.equal(r.json.mode, 'dry-run')
    assert.equal(r.json.dishes[0].dish, 'acme')
  }
  const saved = path.join(fx.base, 'env.json')
  fs.writeFileSync(saved, one.out)
  const a = run(fx, ['--dish', 'acme', '--apply', '--from', saved, '--json'])
  assert.equal(a.json.mode, 'apply')
  assert.ok(!fs.existsSync(item.wt))
})

test('compaction removes recognised scratch only and the dish stays finished', () => {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  for (const d of ['briefs', 'packets', 'state']) fs.mkdirSync(path.join(dir, d))
  for (const f of ['plan.html', 'INTENT.md', 'analyst.md']) fs.writeFileSync(path.join(dir, f), 'x\n')
  for (const d of ['frames', 'tmp', 'scratch']) {
    fs.mkdirSync(path.join(dir, d))
    fs.writeFileSync(path.join(dir, d, 'big.bin'), Buffer.alloc(2048))
  }
  fs.mkdirSync(path.join(dir, 'runs', 'r1'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'runs', 'r1', 'log.txt'), 'done\n')
  fs.mkdirSync(path.join(dir, 'runs', 'r2'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'runs', 'r2', 'run.json'), JSON.stringify({ artifacts: ['out/final.mp4'] }))
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine\n')
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'dishes', 'sibling.txt'), 'outside\n')
  const r = run(fx, ['--dish', 'acme', '--apply'])
  assert.equal(r.code, 0, r.err)
  for (const gone of ['frames', 'tmp', 'scratch', 'runs/r1']) assert.ok(!fs.existsSync(path.join(dir, gone)), gone)
  for (const kept of ['PLAN.md', 'plan.html', 'INTENT.md', 'analyst.md', 'briefs', 'packets', 'reports', 'state', 'notes.txt', 'runs/r2/run.json']) {
    assert.ok(fs.existsSync(path.join(dir, kept)), kept)
  }
  assert.ok(fs.existsSync(path.join(fx.repo, '.brigade', 'dishes', 'sibling.txt')))
  assert.equal(reasonOf(r.json.kept, 'notes.txt'), 'unknown')
  assert.equal(reasonOf(r.json.kept, 'r2'), 'not-stored')
  assert.ok(r.json.bytes_freed >= 3 * 2048)
  const again = run(fx, ['--dish', 'acme'])
  assert.equal(again.json.finished, true)
  assert.ok(!again.json.would_remove.some((w) => w.kind === 'scratch'))
})

test('scratch younger than keepScratchDays is kept for retention', () => {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  fs.mkdirSync(path.join(dir, 'tmp'))
  fs.writeFileSync(path.join(fx.repo, 'brigade.config.json'), JSON.stringify({ busser: { warnScratchMb: 500, keepScratchDays: 3, diskBudgetGb: null, staleLeaseHours: 24 } }))
  const r = run(fx, ['--dish', 'acme'])
  assert.equal(reasonOf(r.json.kept, 'tmp'), 'retention')
})

test('the disk budget is reported in extra and warns at 90% or more', () => {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  fs.writeFileSync(path.join(dir, 'reports', 'pad.bin'), Buffer.alloc(4096))
  const cfg = (gb) => fs.writeFileSync(path.join(fx.repo, 'brigade.config.json'), JSON.stringify({ busser: { warnScratchMb: 500, keepScratchDays: 0, diskBudgetGb: gb, staleLeaseHours: 24 } }))
  cfg(0.000001)
  let r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_basis, 'busser.diskBudgetGb')
  assert.ok(r.json.extra.budget_used_pct >= 90)
  assert.equal(r.json.extra.budget_warning, true)
  cfg(1000)
  r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_warning, false)
  fs.rmSync(path.join(fx.repo, 'brigade.config.json'))
  r = run(fx, ['--dish', 'acme'])
  assert.equal(r.json.extra.budget_basis, 'disk')
  assert.equal(typeof r.json.extra.budget_used_pct, 'number')
})

test('a finished dish frees only its own stale lease', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme')
  makeDish(fx, 'other')
  const coord = path.join(fx.repo, '.brigade', 'coordination')
  fs.mkdirSync(coord, { recursive: true })
  const old = '2020-01-01T00:00:00Z'
  const lease = (slug, at) => fs.writeFileSync(path.join(coord, slug + '.lease'),
    JSON.stringify({ schema: 1, dish: slug, runtime: 'claude', owner: 'claude-' + slug, acquired_at: at, heartbeat_at: at }))
  lease('acme', old)
  lease('other', old)
  const r = run(fx, ['--dish', 'acme', '--apply'])
  assert.equal(r.code, 0, r.err)
  assert.ok(r.json.removed.some((x) => x.kind === 'lease'))
  assert.ok(!fs.existsSync(path.join(coord, 'acme.lease')))
  assert.ok(fs.existsSync(path.join(coord, 'other.lease')))
  lease('acme', new Date().toISOString())
  const fresh = run(fx, ['--dish', 'acme'])
  assert.equal(reasonOf(fresh.json.kept, 'acme.lease'), 'lease-recent')
})

test('--all over two finished dishes lists their leftovers and changes nothing', () => {
  const fx = makeRepo()
  makeDish(fx, 'one')
  makeItem(fx, 'one', 'a')
  makeDish(fx, 'two')
  makeItem(fx, 'two', 'b')
  fs.mkdirSync(path.join(dishDir(fx, 'two'), 'frames'))
  const before = snapshot(fx)
  const r = run(fx, ['--all'])
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.json.map((d) => d.dish), ['one', 'two'])
  assert.ok(r.json[0].would_remove.some((w) => w.branch === 'wip/one/a'))
  assert.ok(r.json[1].would_remove.some((w) => w.path.endsWith('frames')))
  assert.equal(snapshot(fx), before)
})

test('brigade-status hints at the busser only above busser.warnScratchMb', () => {
  const fx = makeRepo()
  const dir = makeDish(fx, 'acme')
  fs.mkdirSync(path.join(dir, 'tmp'))
  fs.writeFileSync(path.join(fx.repo, 'brigade.config.json'), JSON.stringify({ busser: { warnScratchMb: 1, keepScratchDays: 0, diskBudgetGb: null, staleLeaseHours: 24 } }))
  fs.writeFileSync(path.join(dir, 'tmp', 'a.bin'), Buffer.alloc(1048576))
  const status = () => spawnSync('bash', [STATUS], { cwd: fx.repo, encoding: 'utf8', env: env(fx) }).stdout
  assert.ok(!status().includes('/brigade:busser'), 'exactly at the threshold prints nothing')
  fs.writeFileSync(path.join(dir, 'tmp', 'b.bin'), Buffer.alloc(1))
  assert.match(status(), /## busser\n.*\/brigade:busser/)
})

// --- --items-only: the automatic handoff mode ---
// Items merge into the delivery branch (not main), and no acceptance verdict exists yet.
function makeItemInDelivery(fx, slug, item, { record = true, merge = true } = {}) {
  const branch = 'wip/' + slug + '/' + item
  const wt = path.join(fx.repo, '.brigade', 'worktrees', slug + '--' + item)
  git(fx.repo, 'worktree', 'add', '-q', '-b', branch, wt, 'feat/' + slug)
  fs.writeFileSync(path.join(wt, item + '.txt'), item + '\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'item ' + item)
  if (merge) {
    const tmp = path.join(fx.base, 'deliv-' + item)
    git(fx.repo, 'worktree', 'add', '-q', tmp, 'feat/' + slug)
    git(tmp, 'merge', '-q', '--no-ff', '-m', 'land ' + item, branch)
    git(fx.repo, 'worktree', 'remove', tmp)
  }
  if (record) recordBranch(fx, slug, item, branch)
  return { branch, wt }
}

test('items-only: a clean item merged into an unmerged delivery branch is cleared before any verdict', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null, items: [{ slug: 'a', status: 'todo' }] })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  fs.mkdirSync(path.join(dishDir(fx, 'acme'), 'runs', 'r1'), { recursive: true })
  fs.mkdirSync(path.join(dishDir(fx, 'acme'), 'scratch'), { recursive: true })
  // Without the flag an unfinished dish lists nothing.
  assert.deepEqual(run(fx, ['--dish', 'acme']).json.would_remove, [])
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.equal(dry.code, 0, dry.err)
  assert.deepEqual(dry.json.would_remove.map((r) => r.kind + ':' + (r.branch || '')), ['worktree:' + a.branch, 'branch:' + a.branch])
  assert.ok(fs.existsSync(a.wt))
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--record'])
  assert.equal(ap.code, 0, ap.err)
  assert.equal(ap.json.removed.length, 2)
  assert.ok(!fs.existsSync(a.wt))
  assert.ok(!git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/acme'))
  assert.ok(fs.existsSync(path.join(dishDir(fx, 'acme'), 'runs', 'r1')))
  assert.ok(fs.existsSync(path.join(dishDir(fx, 'acme'), 'scratch')))
})

test('items-only: dirty, unmerged, unrecorded and non-item rows survive; no non-item row is listed', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: 'verdict' })
  makeDelivery(fx, 'acme', { ahead: true })
  const dirty = makeItemInDelivery(fx, 'acme', 'dirty')
  fs.writeFileSync(path.join(dirty.wt, 'wip.txt'), 'unsaved\n')
  const open = makeItemInDelivery(fx, 'acme', 'open', { merge: false })
  const stray = makeItemInDelivery(fx, 'acme', 'stray', { record: false })
  // An item merged only into main, not the delivery branch, is not proven.
  const mainOnly = makeItem(fx, 'acme', 'mainonly', 'merge')
  fs.mkdirSync(path.join(dishDir(fx, 'acme'), 'runs', 'r1'), { recursive: true })
  const before = snapshot(fx)
  const r = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(r.json.would_remove.filter((w) => !['worktree', 'branch'].includes(w.kind)), [])
  assert.deepEqual(r.json.would_remove, [])
  assert.equal(reasonOf(r.json.refused, 'acme--dirty'), 'dirty')
  assert.equal(reasonOf(r.json.kept, 'refs/heads/' + open.branch), 'not-contained')
  assert.ok(!JSON.stringify(r.json).includes(stray.branch))
  assert.equal(reasonOf(r.json.kept, 'refs/heads/' + mainOnly.branch), 'not-contained')
  const a = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.deepEqual(a.json.removed, [])
  assert.equal(snapshot(fx), before)
})

test('items-only: a saved preview narrows but never widens, and a row that went dirty is kept', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const b = makeItemInDelivery(fx, 'acme', 'b')
  const saved = path.join(fx.base, 'saved.json')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  // Widen with a forged scratch row and the delivery branch; narrow by dropping b.
  const forged = [
    ...dry.json.would_remove.filter((w) => w.branch === a.branch),
    { kind: 'scratch', path: path.join(dishDir(fx, 'acme'), 'runs'), bytes: 0 },
    { kind: 'branch', path: 'refs/heads/feat/acme', branch: 'feat/acme', bytes: 0 },
  ]
  fs.mkdirSync(path.join(dishDir(fx, 'acme'), 'runs'), { recursive: true })
  fs.writeFileSync(saved, JSON.stringify({ dish: 'acme', would_remove: forged }))
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--from', saved])
  assert.deepEqual(ap.json.removed.map((r) => r.kind), ['worktree', 'branch'])
  assert.ok(git(fx.repo, 'branch', '--list', b.branch))
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/acme'))
  assert.ok(fs.existsSync(path.join(dishDir(fx, 'acme'), 'runs')))
  // Dirty after the preview: kept.
  fs.writeFileSync(saved, JSON.stringify(dry.json))
  fs.writeFileSync(path.join(b.wt, 'late.txt'), 'x\n')
  const ap2 = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--from', saved])
  assert.deepEqual(ap2.json.removed, [])
  assert.ok(fs.existsSync(b.wt))
})

test('items-only: refuses --manifest, and the full dry run keeps its wider scope without the flag', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { items: [{ slug: 'a', status: 'done' }] })
  makeDelivery(fx, 'acme')
  makeItem(fx, 'acme', 'a')
  fs.mkdirSync(path.join(dishDir(fx, 'acme'), 'scratch'), { recursive: true })
  const m = spawnSync(process.execPath, [BUSSER, '--dish', 'acme', '--items-only', '--manifest', 'x.json'], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  assert.equal(m.status, 2)
  const full = run(fx, ['--dish', 'acme'])
  const kinds = new Set(full.json.would_remove.map((w) => w.kind))
  assert.ok(kinds.has('scratch') && kinds.has('branch') && kinds.has('worktree'))
})

test('items-only: a dish slug that differs from the delivery slug still clears its item branch', () => {
  const fx = makeRepo()
  makeDish(fx, 'local-acme', { finished: null, delivery: 'feat/acme' })
  git(fx.repo, 'branch', 'feat/acme', 'main')
  const a = makeItemInDelivery(fx, 'acme', 'a', { record: false })
  recordBranch(fx, 'local-acme', 'a', a.branch)
  const ap = run(fx, ['--dish', 'local-acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.equal(ap.json.removed.length, 2)
  assert.ok(!git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/acme'))
})

// A git on PATH that, right after the second ancestry proof of a bare oid (the apply-time
// re-evaluation of the branch row), moves the item branch to a new commit. Everything else is
// passed straight to the real git, so the only difference is the late ref advance.
function makeAdvancingGit(fx, branch, opts = {}) {
  // branch: the full ref name to move (item or delivery); the trigger is the second bare-oid proof.
  branch = branch.replace(/^refs\/heads\//, '')
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const dir = path.join(fx.base, 'fakebin')
  fs.mkdirSync(dir, { recursive: true })
  const counter = path.join(fx.base, 'proofs')
  // opts.afterRecheck: advance on the first `worktree list` after the second proof (the apply-time
  // holder recheck), so the move lands between the last read and the update-ref transaction.
  const advance = [
    `    old=$("${real}" -C "${fx.repo}" rev-parse refs/heads/${branch})`,
    `    new=$("${real}" -C "${fx.repo}" commit-tree -p "$old" -m late "$old^{tree}")`,
    `    "${real}" -C "${fx.repo}" update-ref refs/heads/${branch} "$new" "$old"`,
  ]
  const flag = path.join(fx.base, 'armed')
  const script = [
    '#!/bin/sh',
    `"${real}" "$@"`,
    'rc=$?',
    ...(opts.afterRecheck
      ? [
          `if [ "$1" = worktree ] && [ "$2" = list ] && [ -f "${flag}" ]; then`,
          `  rm -f "${flag}"`,
          ...advance,
          'fi',
        ]
      : []),
    'if [ "$1" = merge-base ] && [ "$2" = --is-ancestor ] && printf %s "$3" | grep -Eq "^[0-9a-f]{40}$"; then',
    `  echo x >> "${counter}"`,
    `  if [ "$(wc -l < "${counter}" | tr -d ' ')" = 2 ]; then`,
    ...(opts.afterRecheck ? [`    touch "${flag}"`] : advance),
    '  fi',
    'fi',
    'exit $rc',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'git'), script, { mode: 0o755 })
  return dir
}

test('items-only: a branch that advances after its ancestry proof is kept, never deleted', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  git(fx.repo, 'worktree', 'remove', a.wt)
  const before = git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch)
  const bin = makeAdvancingGit(fx, a.branch)
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'], { PATH: bin + path.delimiter + process.env.PATH })
  assert.equal(ap.code, 0, ap.err)
  const after = git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch)
  assert.notEqual(after, before, 'the fixture git moved the branch')
  assert.ok(git(fx.repo, 'log', '-1', '--format=%s', after) === 'late')
  assert.ok(!ap.json.removed.some((r) => r.kind === 'branch'))
  assert.ok(ap.json.kept.some((k) => k.path === 'refs/heads/' + a.branch && /remove-failed/.test(k.reason)), JSON.stringify(ap.json.kept))
})

test('items-only R3: an item branch that advances after the holder recheck is kept by the transaction', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  git(fx.repo, 'worktree', 'remove', a.wt)
  const before = git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch)
  const bin = makeAdvancingGit(fx, a.branch, { afterRecheck: true })
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'], { PATH: bin + path.delimiter + process.env.PATH })
  assert.equal(ap.code, 0, ap.err)
  const after = git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch)
  assert.notEqual(after, before, 'the fixture git moved the item branch after the recheck')
  assert.equal(git(fx.repo, 'log', '-1', '--format=%s', after), 'late')
  assert.ok(!ap.json.removed.some((r) => r.kind === 'branch'))
  assert.ok(ap.json.kept.some((k) => k.path === 'refs/heads/' + a.branch && /remove-failed/.test(k.reason)), JSON.stringify(ap.json.kept))
})

test('items-only R3: a delivery branch that advances after the proof keeps the item branch', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  git(fx.repo, 'worktree', 'remove', a.wt)
  const itemBefore = git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch)
  const bin = makeAdvancingGit(fx, 'feat/acme')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'], { PATH: bin + path.delimiter + process.env.PATH })
  assert.equal(ap.code, 0, ap.err)
  assert.equal(git(fx.repo, 'log', '-1', '--format=%s', 'feat/acme'), 'late', 'the fixture git moved the delivery branch')
  assert.equal(git(fx.repo, 'rev-parse', 'refs/heads/' + a.branch), itemBefore)
  assert.ok(!ap.json.removed.some((r) => r.kind === 'branch'))
  assert.ok(ap.json.kept.some((k) => k.path === 'refs/heads/' + a.branch && /remove-failed/.test(k.reason)), JSON.stringify(ap.json.kept))
})

test('items-only R1: a branch-only saved preview keeps a branch whose clean worktree survives', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  const saved = path.join(fx.base, 'saved.json')
  fs.writeFileSync(saved, JSON.stringify({ dish: 'acme', would_remove: dry.json.would_remove.filter((r) => r.kind === 'branch') }))
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--from', saved])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(fs.existsSync(a.wt))
  assert.equal(reasonOf(ap.json.kept, 'refs/heads/' + a.branch), 'checked-out')
})

test('items-only R1: a worktree whose removal fails (locked) keeps its branch', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  git(fx.repo, 'worktree', 'lock', a.wt)
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(fs.existsSync(a.wt))
  assert.match(reasonOf(ap.json.kept, a.wt), /remove-failed/)
  assert.equal(reasonOf(ap.json.kept, 'refs/heads/' + a.branch), 'checked-out')
})

test('items-only R2: a symbolic ref named by a valid report is refused and its target survives', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  git(fx.repo, 'symbolic-ref', 'refs/heads/wip/acme/s', 'refs/heads/feat/acme')
  recordBranch(fx, 'acme', 's', 'wip/acme/s')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove, [])
  assert.equal(reasonOf(dry.json.refused, 'refs/heads/wip/acme/s'), 'symbolic-ref')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', 'feat/acme'))
  assert.equal(git(fx.repo, 'symbolic-ref', 'refs/heads/wip/acme/s'), 'refs/heads/feat/acme')
})

test('items-only R2: copied, linked, foreign and misnamed reports never authorize a deletion', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const reports = path.join(dishDir(fx, 'acme'), 'reports')
  const mk = (item) => makeItemInDelivery(fx, 'acme', item, { record: false })
  const copied = mk('copied')
  const linked = mk('linked')
  const foreign = mk('foreign')
  const other = mk('other')
  const ns = mk('ns')
  const body = (o) => ['---', 'doc: report', 'schema: 1', 'dish: ' + o.dish, 'item: ' + o.item, 'status: done', 'attempt: 1', 'branch: ' + o.branch, 'files_changed: []', 'commands: []', '---', ''].join('\n')
  // copied: a valid report for item "copied" filed under another item's name
  fs.writeFileSync(path.join(reports, 'x-cook.md'), body({ dish: 'acme', item: 'copied', branch: copied.branch }))
  // linked: a report symlink to a valid file outside the dish
  const ext = path.join(fx.base, 'ext.md')
  fs.writeFileSync(ext, body({ dish: 'acme', item: 'linked', branch: linked.branch }))
  fs.symlinkSync(ext, path.join(reports, 'linked-cook.md'))
  // foreign: another dish's report
  fs.writeFileSync(path.join(reports, 'foreign-cook.md'), body({ dish: 'elsewhere', item: 'foreign', branch: foreign.branch }))
  // misnamed: branch outside wip/<deliverySlug>/<item>
  fs.writeFileSync(path.join(reports, 'other-cook.md'), body({ dish: 'acme', item: 'other', branch: 'wip/elsewhere/acme' }))
  git(fx.repo, 'branch', 'wip/elsewhere/acme', other.branch)
  // out-of-namespace worktree: valid report, clean holder at a path the workflow never uses
  fs.writeFileSync(path.join(reports, 'ns-cook.md'), body({ dish: 'acme', item: 'ns', branch: ns.branch }))
  const moved = path.join(fx.repo, '.brigade', 'worktrees', 'zzz-' + 'ns')
  git(fx.repo, 'worktree', 'move', ns.wt, moved)
  const before = snapshot(fx)
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove, [])
  assert.equal(reasonOf(dry.json.refused, 'refs/heads/' + ns.branch), 'checked-out')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.deepEqual(ap.json.removed, [])
  assert.equal(snapshot(fx), before)
})

test('items-only: preview rows carry no internal proof oids', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  makeItemInDelivery(fx, 'acme', 'a')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.equal(dry.json.would_remove.length, 2)
  assert.ok(!/[0-9a-f]{40}/.test(dry.out), dry.out)
})

// --- items-only: a branch held by a paused git operation ---
function itemWithOperation(op) {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null, items: [{ slug: 'a', status: 'todo' }] })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  if (op === 'rebase') {
    fs.writeFileSync(path.join(fx.repo, 'a.txt'), 'main side\n')
    git(fx.repo, 'add', 'a.txt')
    git(fx.repo, 'commit', '-q', '-m', 'main a')
    assert.throws(() => git(a.wt, 'rebase', 'main'))
  } else if (op === 'bisect') {
    git(a.wt, 'bisect', 'start', 'HEAD', 'main')
  } else {
    git(a.wt, 'checkout', '-q', '--detach')
  }
  return { fx, a }
}

for (const op of ['rebase', 'bisect']) {
  test('items-only R' + (op === 'rebase' ? 1 : 2) + ': a paused ' + op + ' keeps the item ref and its checkout', () => {
    const { fx, a } = itemWithOperation(op)
    assert.throws(() => git(a.wt, 'symbolic-ref', '-q', 'HEAD'), 'HEAD is detached')
    const dry = run(fx, ['--dish', 'acme', '--items-only'])
    assert.equal(dry.code, 0, dry.err)
    assert.deepEqual(dry.json.would_remove, [])
    const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
    assert.equal(ap.code, 0, ap.err)
    assert.equal(ap.json.removed.length, 0)
    assert.ok(fs.existsSync(a.wt))
    assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  })
}

test('items-only: an ordinary detached checkout with no operation does not hold the branch', () => {
  const { fx, a } = itemWithOperation('plain')
  assert.throws(() => git(a.wt, 'symbolic-ref', '-q', 'HEAD'))
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove.map((r) => r.kind), ['branch'])
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.json.removed.length, 1)
  assert.ok(!git(fx.repo, 'branch', '--list', a.branch))
})

// --- items-only: uncertain state keeps the ref; a malformed --from never reaches apply ---
function refAndHolderPersist(fx, a) {
  assert.ok(git(fx.repo, 'branch', '--list', a.branch), 'item ref persists')
  assert.ok(fs.existsSync(a.wt), 'holder checkout persists')
}

test('items-only R1: a paused rebase whose checkout path is unavailable keeps the item ref', () => {
  const { fx, a } = itemWithOperation('rebase')
  const away = a.wt + '-away'
  fs.renameSync(a.wt, away)
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.equal(dry.code, 0, dry.err)
  assert.deepEqual(dry.json.would_remove, [])
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(fs.existsSync(away))
})

test('items-only R1: a paused bisect on a locked, unavailable worktree keeps the item ref', () => {
  const { fx, a } = itemWithOperation('bisect')
  git(fx.repo, 'worktree', 'lock', a.wt)
  fs.renameSync(a.wt, a.wt + '-away')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
})

test('items-only R1: operation state that cannot be read keeps the item ref', () => {
  const { fx, a } = itemWithOperation('plain')
  const admin = path.join(fx.repo, '.git', 'worktrees', fs.readdirSync(path.join(fx.repo, '.git', 'worktrees'))[0])
  fs.mkdirSync(path.join(admin, 'rebase-merge', 'head-name'), { recursive: true })
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  refAndHolderPersist(fx, a)
})

test('items-only E1: a different branch observed at the registered path is kept at removal', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  const saved = path.join(fx.base, 'saved.json')
  fs.writeFileSync(saved, JSON.stringify({ dish: 'acme', would_remove: dry.json.would_remove }))
  git(a.wt, 'switch', '-q', '-c', 'other-branch')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--from', saved])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed.filter((r) => r.kind === 'worktree'), [])
  assert.ok(fs.existsSync(a.wt))
  assert.equal(git(a.wt, 'branch', '--show-current'), 'other-branch')
})

// A git wrapper on PATH that logs every call and, when asked, switches a worktree to another
// branch right after the Nth "worktree list" has answered, so the switch lands inside the
// busser's own apply, after its fresh evaluation read and before the removal.
function gitWrapper(fx, name) {
  const bin = path.join(fx.base, name)
  fs.mkdirSync(bin)
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  const log = path.join(bin, 'log')
  const cnt = path.join(bin, 'count')
  fs.writeFileSync(path.join(bin, 'git'), [
    '#!/bin/sh',
    'echo "$*" >> "' + log + '"',
    'if [ "$1 $2" = "worktree list" ]; then',
    '  n=$(cat "' + cnt + '" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "' + cnt + '"',
    '  if [ -n "$SWITCH_WT" ] && [ "$n" = "$SWITCH_AT" ]; then',
    '    out=$("' + real + '" "$@"); rc=$?; "' + real + '" -C "$SWITCH_WT" switch -q -c other-branch; printf "%s\\n" "$out"; exit $rc',
    '  fi',
    'fi',
    'exec "' + real + '" "$@"',
    '',
  ].join('\n'), { mode: 0o755 })
  return { bin, log, env: { PATH: bin + path.delimiter + process.env.PATH } }
}

test('items-only E1: a branch switch landing after the apply-time evaluation keeps the worktree at removal', () => {
  const setup = () => {
    const fx = makeRepo()
    makeDish(fx, 'acme', { finished: null })
    makeDelivery(fx, 'acme', { ahead: true })
    return { fx, a: makeItemInDelivery(fx, 'acme', 'a') }
  }
  // Probe: with no switch, read the order of git calls from a logging wrapper.
  const p = setup()
  const probe = gitWrapper(p.fx, 'probe')
  const pr = run(p.fx, ['--dish', 'acme', '--items-only', '--apply'], probe.env)
  assert.equal(pr.code, 0, pr.err)
  assert.equal(pr.json.removed.filter((r) => r.kind === 'worktree').length, 1)
  const calls = fs.readFileSync(probe.log, 'utf8').split('\n').filter(Boolean)
  const removeAt = calls.findIndex((c) => c.startsWith('worktree remove'))
  assert.ok(removeAt > 0)
  // The apply-time evaluation is the last one before the removal; it ends with its dirtiness
  // check, so the switch goes right after the "worktree list" read that evaluation made.
  const evalStatus = calls.slice(0, removeAt).map((c, i) => [c, i]).filter(([c]) => c.startsWith('status --porcelain')).pop()[1]
  const switchAt = calls.slice(0, evalStatus).filter((c) => c.startsWith('worktree list')).length

  const { fx, a } = setup()
  const w = gitWrapper(fx, 'switcher')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'], { ...w.env, SWITCH_WT: a.wt, SWITCH_AT: String(switchAt) })
  assert.equal(ap.code, 0, ap.err)
  assert.equal(git(a.wt, 'branch', '--show-current'), 'other-branch', 'the switch happened inside the apply')
  assert.deepEqual(ap.json.removed.filter((r) => r.kind === 'worktree'), [])
  assert.ok(fs.existsSync(a.wt))
})

for (const [label, args] of [
  ['missing value', ['--apply', '--from']],
  ['empty value', ['--apply', '--from', '']],
  ['option string', ['--from', '--apply']],
  ['empty without apply', ['--from', '']],
]) {
  test('items-only R2: --from with ' + label + ' exits nonzero and removes nothing', () => {
    const fx = makeRepo()
    makeDish(fx, 'acme', { finished: null })
    makeDelivery(fx, 'acme', { ahead: true })
    const a = makeItemInDelivery(fx, 'acme', 'a')
    const r = run(fx, ['--dish', 'acme', '--items-only', ...args])
    assert.notEqual(r.code, 0)
    refAndHolderPersist(fx, a)
  })
}

test('items-only R2: omitting --from keeps the manual apply behavior on an eligible item', () => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.equal(ap.json.removed.length, 2)
  assert.ok(!git(fx.repo, 'branch', '--list', a.branch))
})

// --- items-only: refs reserved by a paused rebase --update-refs, and relative detached worktrees ---
// A delivery worktree whose branch carries the item commit and one more commit. Main then gains a
// conflicting commit, so "rebase --update-refs main" in the delivery worktree pauses on the second
// commit with the item ref scheduled for update, while the item's own checkout is gone.
function itemUnderUpdateRefs() {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null, items: [{ slug: 'a', status: 'todo' }] })
  makeDelivery(fx, 'acme')
  const a = makeItemInDelivery(fx, 'acme', 'a', { merge: false })
  git(fx.repo, 'worktree', 'remove', a.wt)
  const dw = path.join(fx.repo, '.brigade', 'worktrees', 'acme-delivery')
  git(fx.repo, 'worktree', 'add', '-q', dw, 'feat/acme')
  git(dw, 'merge', '-q', '--ff-only', a.branch)
  fs.writeFileSync(path.join(dw, 'd.txt'), 'delivery\n')
  git(dw, 'add', 'd.txt')
  git(dw, 'commit', '-q', '-m', 'delivery d')
  fs.writeFileSync(path.join(fx.repo, 'd.txt'), 'main\n')
  git(fx.repo, 'add', 'd.txt')
  git(fx.repo, 'commit', '-q', '-m', 'main d')
  const pause = () => {
    assert.throws(() => git(dw, 'rebase', '--update-refs', 'main'))
    assert.ok(fs.existsSync(path.join(fx.repo, '.git', 'worktrees', 'acme-delivery', 'rebase-merge', 'update-refs')))
  }
  return { fx, a, dw, pause }
}

test('items-only R1: a ref scheduled by a paused rebase --update-refs on another branch is kept in preview', () => {
  const { fx, a, pause } = itemUnderUpdateRefs()
  pause()
  assert.equal(git(fx.repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.equal(dry.code, 0, dry.err)
  assert.deepEqual(dry.json.would_remove, [])
  assert.equal(reasonOf(dry.json.kept, 'refs/heads/' + a.branch), 'checked-out')
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
})

test('items-only R1: a rebase --update-refs started after a valid preview keeps the ref at apply, and it continues', () => {
  const { fx, a, dw, pause } = itemUnderUpdateRefs()
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove.map((r) => r.kind), ['branch'])
  const saved = path.join(fx.base, 'saved.json')
  fs.writeFileSync(saved, dry.out)
  pause()
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply', '--from', saved])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  // The rebase finishes and the item ref is the rewritten commit, now inside the delivery branch.
  fs.writeFileSync(path.join(dw, 'd.txt'), 'resolved\n')
  git(dw, 'add', 'd.txt')
  execFileSync('git', ['rebase', '--continue'], { cwd: dw, env: { ...process.env, GIT_EDITOR: 'true' }, stdio: 'ignore' })
  assert.ok(git(fx.repo, 'branch', '--list', a.branch))
  git(fx.repo, 'merge-base', '--is-ancestor', a.branch, 'feat/acme')
  assert.notEqual(git(fx.repo, 'rev-parse', a.branch), git(fx.repo, 'rev-parse', 'main'))
})

test('items-only R1: a malformed update-refs file keeps the ref (ambiguous active state)', () => {
  const { fx, a, pause } = itemUnderUpdateRefs()
  pause()
  fs.appendFileSync(path.join(fx.repo, '.git', 'worktrees', 'acme-delivery', 'rebase-merge', 'update-refs'), 'stray\n')
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove, [])
  assert.equal(reasonOf(dry.json.kept, 'refs/heads/' + a.branch), 'checked-out')
})

function relativeDetached(fx) {
  const rel = path.join(fx.base, 'rel')
  try {
    git(fx.repo, 'worktree', 'add', '-q', '--relative-paths', '--detach', rel)
  } catch {
    return null // this git cannot make a relative worktree
  }
  return rel
}

test('items-only R1: a healthy detached relative worktree does not block ordinary cleanup', (t) => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const rel = relativeDetached(fx)
  if (!rel) return t.skip('git worktree add --relative-paths unsupported')
  assert.ok(!path.isAbsolute(fs.readFileSync(path.join(fx.repo, '.git', 'worktrees', 'rel', 'gitdir'), 'utf8').trim()))
  const dry = run(fx, ['--dish', 'acme', '--items-only'])
  assert.deepEqual(dry.json.would_remove.map((r) => r.kind), ['worktree', 'branch'])
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.json.removed.length, 2)
  assert.ok(!git(fx.repo, 'branch', '--list', a.branch))
  assert.ok(fs.existsSync(rel))
})

test('items-only R1: a relative worktree whose operation state is unreadable still keeps the ref', (t) => {
  const fx = makeRepo()
  makeDish(fx, 'acme', { finished: null })
  makeDelivery(fx, 'acme', { ahead: true })
  const a = makeItemInDelivery(fx, 'acme', 'a')
  const rel = relativeDetached(fx)
  if (!rel) return t.skip('git worktree add --relative-paths unsupported')
  fs.mkdirSync(path.join(fx.repo, '.git', 'worktrees', 'rel', 'rebase-merge', 'head-name'), { recursive: true })
  const ap = run(fx, ['--dish', 'acme', '--items-only', '--apply'])
  assert.equal(ap.code, 0, ap.err)
  assert.deepEqual(ap.json.removed, [])
  refAndHolderPersist(fx, a)
})
