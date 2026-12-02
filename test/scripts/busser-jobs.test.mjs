// Tests for the busser's job cleanup: what it does with the runs, resource leases and terminal
// tabs a finished dish recorded in its processes registry (processes.jsonl). Every test builds a
// throwaway repo and a private copy of the plugin's scripts folder, with brigade-coord swapped
// for a stub that writes down how it was called, so lease releases can be checked without the
// real lease store. Jobs are launched and stopped with the real brigade-job.
// Run with: node --test test/scripts/busser-jobs.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HAS_JOB = fs.existsSync(path.join(ROOT, 'scripts', 'brigade-job'))
const needsJob = HAS_JOB ? {} : { skip: 'scripts/brigade-job is not there yet' }

const COORD_STUB = `#!/usr/bin/env node
// Stands in for brigade-coord: writes its arguments down and answers as told by coord-exit.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
fs.appendFileSync(path.join(here, 'coord-calls.jsonl'), JSON.stringify(process.argv.slice(2)) + '\\n')
let code = 0
try { code = Number(fs.readFileSync(path.join(here, 'coord-exit'), 'utf8').trim()) || 0 } catch {}
if (code) { process.stderr.write('stub: the holder is still alive\\n'); process.exit(code) }
process.stdout.write('{"released": true}\\n')
`

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// Processes this file starts, stopped when the test that started them ends.
function tracker(t) {
  const pids = []
  const groups = []
  t.after(() => {
    for (const g of groups) try { process.kill(-g, 'SIGKILL') } catch { /* gone */ }
    for (const p of pids) try { process.kill(p, 'SIGKILL') } catch { /* gone */ }
  })
  return { pid: (p) => pids.push(p), group: (g) => groups.push(g) }
}

function makeFixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busser-jobs-')))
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
  const scripts = path.join(base, 'plugin', 'scripts')
  fs.mkdirSync(path.dirname(scripts), { recursive: true })
  fs.cpSync(path.join(ROOT, 'scripts'), scripts, { recursive: true })
  fs.writeFileSync(path.join(scripts, 'brigade-coord'), COORD_STUB)
  return { base, repo, home, scripts }
}

function env(fx) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo }
  delete e.BRIGADE_STATION
  delete e.CLAUDE_PROJECT_DIR
  return e
}

function busser(fx, args) {
  const r = spawnSync(process.execPath, [path.join(fx.scripts, 'brigade-busser'), ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

function job(fx, args) {
  const r = spawnSync(process.execPath, [path.join(fx.scripts, 'brigade-job'), ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null }
}

function coordCalls(fx) {
  const f = path.join(fx.scripts, 'coord-calls.jsonl')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}

function dishDir(fx, slug) {
  return path.join(fx.repo, '.brigade', 'dishes', slug)
}

// A dish that is finished (it has an acceptance verdict).
function makeDish(fx, slug) {
  const dir = dishDir(fx, slug)
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'PLAN.md'), ['---', 'doc: plan', 'schema: 1', 'dish: ' + slug, 'ticket: t1', 'source: local',
    'delivery_branch: feat/' + slug, 'items: []', '---', '', '# Plan', ''].join('\n'))
  fs.writeFileSync(path.join(dir, 'reports', 'acceptance-verdict.md'), 'accepted\n')
  return dir
}

function register(fx, slug, entry) {
  fs.appendFileSync(path.join(dishDir(fx, slug), 'processes.jsonl'), JSON.stringify(entry) + '\n')
}

// A run folder written by hand, the way brigade-job leaves one: job.json, pid and, when given,
// an exit file. With register set it is also listed in the dish's registry.
function handRun(fx, slug, id, { pid, exit = null, resources, maxWall = null, startedAgoSec = 5, registerIt = true }) {
  const dir = path.join(dishDir(fx, slug), 'runs', id)
  fs.mkdirSync(dir, { recursive: true })
  const started = new Date(Date.now() - startedAgoSec * 1000).toISOString()
  const argv = ['sh', '-c', 'true']
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ argv, cwd: fx.repo, cmd_sha256: '0'.repeat(64), max_wall_sec: maxWall,
    heartbeat_sec: 10, launched: started, dish: slug, resources: resources || [] }))
  fs.writeFileSync(path.join(dir, 'pid'), String(pid) + '\n')
  fs.writeFileSync(path.join(dir, 'started'), started + '\n')
  fs.writeFileSync(path.join(dir, 'heartbeat'), started + '\n')
  if (exit !== null) fs.writeFileSync(path.join(dir, 'exit'), String(exit) + '\n')
  const real = fs.realpathSync(dir)
  if (registerIt) register(fx, slug, { run_dir: real, pid, started, dish: slug, cmd_sha256: '0'.repeat(64), ...(resources ? { resources } : {}) })
  return real
}

// A pid that has already exited, for runs whose wrapper is gone.
function goneId() {
  return spawnSync('true').pid
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function groupMembers(pgid) {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,pgid='], { encoding: 'utf8' })
  return out.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([p, g]) => g === pgid && p !== pgid).map(([p]) => p)
}

async function waitFor(check, ms = 10000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return check()
}

const rowsOf = (report, kind) => report.would_remove.filter((r) => r.kind === kind)

test('a dish without a processes registry reports exactly as before', () => {
  const fx = makeFixture()
  makeDish(fx, 'acme-plain')
  const r = busser(fx, ['--dish', 'acme-plain'])
  for (const key of ['stopped', 'released', 'tabs_listed']) assert.equal(key in r.extra, false, key)
  assert.deepEqual(r.would_remove.filter((x) => x.kind === 'job' || x.kind === 'resource'), [])
})

test('only runs the registry lists are considered, and only under this dish', (t) => {
  const fx = makeFixture()
  const procs = tracker(t)
  makeDish(fx, 'acme-login')
  makeDish(fx, 'acme-other')
  // A live process sits in an unregistered run folder: it is not a job, just scratch.
  const sleeper = spawn('sleep', ['30'], { stdio: 'ignore' })
  procs.pid(sleeper.pid)
  handRun(fx, 'acme-login', 'unlisted', { pid: sleeper.pid, exit: 0, registerIt: false })
  // A registry line pointing at another dish's run is not ours.
  const foreign = handRun(fx, 'acme-other', 'r1', { pid: goneId(), exit: 0, resources: ['db'], registerIt: false })
  register(fx, 'acme-login', { run_dir: foreign, pid: 1, started: new Date().toISOString(), dish: 'acme-login', resources: ['db'] })
  const r = busser(fx, ['--dish', 'acme-login'])
  assert.deepEqual(rowsOf(r, 'job'), [])
  assert.deepEqual(rowsOf(r, 'resource'), [])
  assert.ok(r.kept.some((k) => k.path === foreign && k.reason === 'job-not-ours'), JSON.stringify(r.kept))
  assert.ok(r.would_remove.some((w) => w.kind === 'scratch' && w.path.endsWith('/runs/unlisted')))
  assert.deepEqual(r.extra.stopped, [])
  assert.deepEqual(r.extra.released, [])
  assert.deepEqual(r.extra.tabs_listed, [])
  assert.ok(alive(sleeper.pid))
})

test('a pid reused by an unrelated process is never signalled', (t) => {
  const fx = makeFixture()
  const procs = tracker(t)
  makeDish(fx, 'acme-login')
  const stranger = spawn('sleep', ['30'], { stdio: 'ignore' })
  procs.pid(stranger.pid)
  // No exit file, past its max wall, and the pid now runs something else entirely.
  const run = handRun(fx, 'acme-login', 'r1', { pid: stranger.pid, maxWall: 1, startedAgoSec: 600 })
  const dry = busser(fx, ['--dish', 'acme-login'])
  assert.deepEqual(rowsOf(dry, 'job'), [], JSON.stringify(dry))
  const applied = busser(fx, ['--dish', 'acme-login', '--apply'])
  assert.deepEqual(applied.extra.stopped, [])
  assert.equal(applied.removed.some((x) => x.kind === 'job'), false)
  assert.ok(alive(stranger.pid), 'the unrelated process was signalled')
  void run
})

test('a dead run frees its leases through res-break --dead; another dish is never touched', (t) => {
  const fx = makeFixture()
  tracker(t)
  makeDish(fx, 'acme-login')
  makeDish(fx, 'acme-other')
  const mine = handRun(fx, 'acme-login', 'r1', { pid: goneId(), exit: 0, resources: ['db', 'port-5432'] })
  handRun(fx, 'acme-other', 'r1', { pid: goneId(), exit: 'killed', resources: ['cache'] })
  const dry = busser(fx, ['--dish', 'acme-login'])
  assert.deepEqual(rowsOf(dry, 'resource').map((r) => [r.name, r.path, r.bytes]), [['db', mine, 0], ['port-5432', mine, 0]])
  assert.deepEqual(coordCalls(fx), [], 'a dry run called brigade-coord')
  const dryFile = path.join(fx.base, 'dry.json')
  fs.writeFileSync(dryFile, JSON.stringify(dry))
  const applied = busser(fx, ['--dish', 'acme-login', '--apply', '--from', dryFile])
  assert.deepEqual(coordCalls(fx), [['res-break', '--dead', 'db', mine], ['res-break', '--dead', 'port-5432', mine]])
  assert.deepEqual(applied.extra.released, [{ name: 'db', run_dir: mine }, { name: 'port-5432', run_dir: mine }])
  assert.ok(applied.removed.some((r) => r.kind === 'resource' && r.name === 'db'))
  // The other dish's registry is never read, even when swept on its own later.
  assert.equal(coordCalls(fx).some((c) => c.includes('cache')), false)
})

test('a refused res-break is kept as remove-failed', (t) => {
  const fx = makeFixture()
  tracker(t)
  makeDish(fx, 'acme-login')
  const mine = handRun(fx, 'acme-login', 'r1', { pid: goneId(), exit: 1, resources: ['db'] })
  fs.writeFileSync(path.join(fx.scripts, 'coord-exit'), '1')
  const applied = busser(fx, ['--dish', 'acme-login', '--apply'])
  assert.deepEqual(applied.extra.released, [])
  assert.ok(applied.kept.some((k) => k.path === mine && k.reason === 'remove-failed: stub: the holder is still alive'), JSON.stringify(applied.kept))
})

test('tabs are listed and never closed', () => {
  const fx = makeFixture()
  makeDish(fx, 'acme-login')
  register(fx, 'acme-login', { rex_tab: 'tab-7', title: 'acme dev server', opened: '2026-07-04T03:10:00Z', dish: 'acme-login' })
  const before = fs.readFileSync(path.join(dishDir(fx, 'acme-login'), 'processes.jsonl'), 'utf8')
  const r = busser(fx, ['--dish', 'acme-login', '--apply'])
  assert.deepEqual(r.extra.tabs_listed, [{ tab: 'tab-7', title: 'acme dev server', opened: '2026-07-04T03:10:00Z' }])
  assert.equal(r.removed.length, 0)
  assert.equal(fs.readFileSync(path.join(dishDir(fx, 'acme-login'), 'processes.jsonl'), 'utf8'), before)
})

test('a finished job whose grandchild outlives it is stopped through brigade-job kill', needsJob, async (t) => {
  const fx = makeFixture()
  const procs = tracker(t)
  makeDish(fx, 'acme-login')
  const run = path.join(dishDir(fx, 'acme-login'), 'runs', 'r1')
  const launched = job(fx, ['launch', run, '--resource', 'db', '--', 'sh', '-c', 'sleep 30 & exit 0'])
  assert.equal(launched.code, 0, launched.err)
  const pgid = launched.json.pid
  procs.group(pgid)
  assert.ok(await waitFor(() => fs.existsSync(path.join(run, 'exit'))), 'the job never recorded its exit')
  assert.ok(await waitFor(() => groupMembers(pgid).length > 0), 'the grandchild is not running')
  const dry = busser(fx, ['--dish', 'acme-login'])
  const real = fs.realpathSync(run)
  assert.deepEqual(rowsOf(dry, 'job'), [{ kind: 'job', path: real, state: 'done', bytes: 0 }])
  assert.deepEqual(rowsOf(dry, 'resource'), [{ kind: 'resource', path: real, name: 'db', bytes: 0 }])
  const applied = busser(fx, ['--dish', 'acme-login', '--apply', '--record'])
  assert.deepEqual(applied.extra.stopped, [real])
  assert.deepEqual(applied.extra.released, [{ name: 'db', run_dir: real }])
  // The job was stopped before its lease was released, and both before its folder went.
  const kinds = applied.removed.map((r) => r.kind)
  assert.ok(kinds.indexOf('job') < kinds.indexOf('resource'), kinds.join(','))
  assert.ok(await waitFor(() => groupMembers(pgid).length === 0), 'the grandchild survived')
  // The recorded report passes the validator.
  const report = path.join(fx.repo, applied.recorded)
  const v = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-validate'), report], { encoding: 'utf8' })
  assert.equal(v.status, 0, v.stdout + v.stderr)
})

test('a job still running within its max wall is kept and its run folder stays', needsJob, async (t) => {
  const fx = makeFixture()
  const procs = tracker(t)
  makeDish(fx, 'acme-login')
  const run = path.join(dishDir(fx, 'acme-login'), 'runs', 'r1')
  const launched = job(fx, ['launch', run, '--max-wall', '600', '--resource', 'db', '--', 'sleep', '30'])
  assert.equal(launched.code, 0, launched.err)
  procs.group(launched.json.pid)
  t.after(() => job(fx, ['kill', run, '--grace-sec', '1']))
  assert.ok(await waitFor(() => fs.existsSync(path.join(run, 'child_pid'))))
  const real = fs.realpathSync(run)
  const applied = busser(fx, ['--dish', 'acme-login', '--apply'])
  assert.ok(applied.kept.some((k) => k.path === real && k.reason === 'job-running'), JSON.stringify(applied.kept))
  assert.deepEqual(applied.extra.stopped, [])
  assert.deepEqual(applied.extra.released, [])
  assert.deepEqual(coordCalls(fx), [])
  assert.ok(fs.existsSync(run), 'a running job lost its run folder')
  assert.ok(alive(launched.json.pid))
})

test('the validator accepts stopped, released and tabs_listed and rejects bad shapes', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'busser-jobs-validate-'))
  const write = (name, extra) => {
    const f = path.join(base, name)
    fs.writeFileSync(f, ['---', 'doc: cleanup_report', 'schema: 1', 'dish: acme-login', 'role: busser', 'model: script',
      'created: 2026-07-04T03:10:00Z', 'mode: apply', 'finished: true', 'removed: [{"kind": "job", "path": "/path/to/repo/.brigade/dishes/acme-login/runs/r1", "bytes": 0}]',
      'kept: []', 'refused: []', 'would_remove: []', 'bytes_freed: 0', 'extra: ' + JSON.stringify(extra), '---', '', '## Summary', '', 'apply.', ''].join('\n'))
    return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-validate'), f], { encoding: 'utf8' })
  }
  const runDir = '/path/to/repo/.brigade/dishes/acme-login/runs/r1'
  const good = write('good.md', { stopped: [runDir], released: [{ name: 'db', run_dir: runDir }], tabs_listed: [{ tab: 'tab-7', title: 'acme', opened: '2026-07-04T03:10:00Z' }] })
  assert.equal(good.status, 0, good.stdout + good.stderr)
  const notList = write('not-list.md', { stopped: runDir, released: [], tabs_listed: [] })
  assert.notEqual(notList.status, 0)
  assert.match(notList.stdout + notList.stderr, /extra\.stopped must be a list/)
  const noName = write('no-name.md', { stopped: [], released: [{ run_dir: runDir }], tabs_listed: [] })
  assert.notEqual(noName.status, 0)
  assert.match(noName.stdout + noName.stderr, /released row needs a name and a run_dir/)
  const badTabs = write('bad-tabs.md', { stopped: [], released: [], tabs_listed: {} })
  assert.notEqual(badTabs.status, 0)
})
