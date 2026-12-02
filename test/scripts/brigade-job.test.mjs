// Tests for brigade-job's status and watch. Every run folder here is written by hand, so no real
// job runs; a "live wrapper" is a sleeping node process whose command line carries the
// '_wrap <run-dir>' marker the script looks for. Every process started here is killed at the end.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const JOB = path.join(ROOT, 'scripts', 'brigade-job')
const started = []
const folders = []

after(() => {
  for (const p of started) {
    try { process.kill(p.pid, 'SIGKILL') } catch {}
  }
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true })
})

// A scratch git repo with an acme dish. Returns its real path.
function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-job-')))
  folders.push(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  fs.mkdirSync(path.join(dir, '.brigade', 'dishes', 'acme', 'runs'), { recursive: true })
  return dir
}

// A hand-written run folder: job.json plus whatever files are given.
function runFolder(dir, id, files = {}) {
  const run = path.join(dir, '.brigade', 'dishes', 'acme', 'runs', id)
  fs.mkdirSync(run, { recursive: true })
  fs.writeFileSync(path.join(run, 'job.json'), JSON.stringify({ argv: ['true'], heartbeat_sec: 15, max_wall_sec: null, dish: 'acme' }))
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(run, name), text)
  return run
}

// A sleeping process that looks like our wrapper for run folder 'run', leading its own group.
function fakeWrapper(run) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', '_wrap', run], { detached: true, stdio: 'ignore' })
  child.unref()
  started.push(child)
  return child.pid
}

function runJob(cwd, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [JOB, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

async function status(cwd, run, extra = []) {
  const r = await runJob(cwd, ['status', run, ...extra])
  assert.equal(r.code, 0, r.stderr)
  return JSON.parse(r.stdout)
}

test('status reads every state from hand-written run folders', async () => {
  const dir = repo()
  const done = runFolder(dir, 'done', { exit: '0\n', pid: '999999\n' })
  const failed = runFolder(dir, 'failed', { exit: '7\n' })
  const timedOut = runFolder(dir, 'slow', { exit: 'timed-out\n' })
  const killed = runFolder(dir, 'killed', { exit: 'killed\n' })
  const gone = runFolder(dir, 'gone', { pid: '999999\n' })
  const running = runFolder(dir, 'running', { heartbeat: new Date().toISOString() })
  const stalled = runFolder(dir, 'stalled', { heartbeat: '2000-01-01T00:00:00.000Z' })
  const reused = runFolder(dir, 'reused', { heartbeat: new Date().toISOString() })
  fs.writeFileSync(path.join(running, 'pid'), fakeWrapper(running) + '\n')
  fs.writeFileSync(path.join(stalled, 'pid'), fakeWrapper(stalled) + '\n')
  const old = new Date('2000-01-01T00:00:00Z')
  fs.utimesSync(path.join(stalled, 'heartbeat'), old, old)
  // A live process that is not a wrapper for this folder: the pid was reused.
  fs.writeFileSync(path.join(reused, 'pid'), fakeWrapper(running) + '\n')

  const [sDone, sFailed, sSlow, sKilled, sGone, sRunning, sStalled, sReused] = await Promise.all([
    status(dir, done), status(dir, failed), status(dir, timedOut), status(dir, killed), status(dir, gone),
    status(dir, running), status(dir, stalled, ['--stale-sec', '5', '--json']), status(dir, reused),
  ])
  assert.equal(sDone.state, 'done')
  assert.equal(sDone.exit_code, 0)
  assert.equal(sDone.run_dir, done)
  assert.equal(sFailed.state, 'done')
  assert.equal(sFailed.exit_code, 7)
  assert.equal(sSlow.state, 'timed-out')
  assert.equal(sSlow.exit, 'timed-out')
  assert.equal(sSlow.exit_code, null)
  assert.equal(sKilled.state, 'dead')
  assert.equal(sGone.state, 'dead')
  assert.equal(sGone.live_child, false)
  assert.equal(sRunning.state, 'running')
  assert.equal(sRunning.stale_sec, 60)
  assert.equal(sRunning.past_max_wall, false)
  assert.equal(sStalled.state, 'stalled')
  assert.equal(sStalled.stale_sec, 5)
  assert.ok(sStalled.heartbeat_age_sec > 5)
  assert.equal(sReused.state, 'dead')
  assert.equal(sReused.live_child, false)
  for (const s of [sDone, sRunning, sStalled]) {
    for (const key of ['run_dir', 'state', 'pid', 'exit', 'exit_code', 'started', 'heartbeat_age_sec', 'stale_sec',
      'max_wall_sec', 'elapsed_sec', 'past_max_wall', 'live_child']) {
      assert.ok(key in s, 'status lacks ' + key)
    }
  }
})

test('status refuses a folder outside runs/', async () => {
  const dir = repo()
  const r = await runJob(dir, ['status', path.join(dir, '.brigade', 'dishes', 'acme', 'other')])
  assert.equal(r.code, 2)
})

test('watch reports a state change between two scans and stays quiet about old finished runs', async () => {
  const dir = repo()
  const live = runFolder(dir, 'live', { heartbeat: new Date().toISOString() })
  fs.writeFileSync(path.join(live, 'pid'), fakeWrapper(live) + '\n')
  const finished = runFolder(dir, 'finished', { exit: '0\n' })
  const old = new Date(Date.now() - 3600 * 1000)
  fs.utimesSync(path.join(finished, 'exit'), old, old)

  const lines = []
  const watch = spawn(process.execPath, [JOB, 'watch', '--all', '--count', '2', '--interval', '1'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
  started.push(watch)
  let buffer = ''
  let changed = false
  const closed = new Promise((resolve) => watch.on('close', resolve))
  watch.stdout.on('data', (d) => {
    buffer += d
    let at
    while ((at = buffer.indexOf('\n')) >= 0) {
      lines.push(buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
    }
    // After the first scan, the job ends.
    if (!changed && lines.length >= 1) {
      changed = true
      fs.writeFileSync(path.join(live, 'exit'), '4\n')
    }
  })
  const code = await closed
  assert.equal(code, 0)
  assert.deepEqual(lines, [
    'brigade-job: acme/live new -> running',
    'brigade-job: acme/live running -> done (exit 4); resume it with brigade-execute resume',
  ])
})
