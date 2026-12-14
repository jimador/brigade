// Tests for scripts/brigade-wait: file, lock and job modes, the timeout, and the gh modes with a
// fake gh on PATH. Run with `node --test test/scripts/brigade-wait.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'brigade-wait')

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'bwait-')) }
function run(args, env = {}) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
}
function oneLine(r) {
  assert.equal(r.stdout.trim().split('\n').length, 1, r.stdout)
  return r.stdout.trim()
}
function fakeGh(dir, body) {
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return { PATH: `${bin}:${process.env.PATH}` }
}

test('file mode returns at once when the file is already there', () => {
  const d = tmp(); const f = path.join(d, 'done.txt'); fs.writeFileSync(f, 'x')
  const r = run(['file', f, '--timeout', '5'])
  assert.equal(r.status, 0)
  assert.match(oneLine(r), /^waited on file .*done\.txt: appeared after \d+s$/)
})

test('file mode waits for a file that shows up later', async () => {
  const d = tmp(); const f = path.join(d, 'later.txt')
  const child = spawn('node', [SCRIPT, 'file', f, '--timeout', '10', '--interval', '0.05'])
  let out = ''; child.stdout.on('data', (b) => { out += b })
  setTimeout(() => fs.writeFileSync(f, 'x'), 300)
  const code = await new Promise((res) => child.on('close', res))
  assert.equal(code, 0)
  assert.match(out, /appeared/)
})

test('lock mode returns when the lock is removed and times out while it is held', async () => {
  const d = tmp(); const lock = path.join(d, 'gpu.lock'); fs.mkdirSync(lock)
  const held = run(['lock', lock, '--timeout', '1', '--interval', '0.05'])
  assert.equal(held.status, 124)
  assert.match(oneLine(held), /timed out/)
  const child = spawn('node', [SCRIPT, 'lock', lock, '--timeout', '10', '--interval', '0.05'])
  let out = ''; child.stdout.on('data', (b) => { out += b })
  setTimeout(() => fs.rmdirSync(lock), 300)
  assert.equal(await new Promise((res) => child.on('close', res)), 0)
  assert.match(out, /lock freed/)
})

test('job mode reads the run folder exit file', () => {
  const d = tmp()
  fs.writeFileSync(path.join(d, 'exit'), '0\n')
  assert.equal(run(['job', d, '--timeout', '5']).status, 0)
  fs.writeFileSync(path.join(d, 'exit'), '3\n')
  const bad = run(['job', d, '--timeout', '5'])
  assert.equal(bad.status, 1)
  assert.match(oneLine(bad), /job failed \(exit 3\)/)
})

test('timeout exits 124 with one line', () => {
  const d = tmp()
  const r = run(['file', path.join(d, 'never'), '--timeout', '1', '--interval', '0.1'])
  assert.equal(r.status, 124)
  assert.match(oneLine(r), /timed out after/)
})

test('pr mode passes gh output through the exit code', () => {
  const d = tmp()
  const okEnv = fakeGh(d, 'exit 0')
  const ok = run(['pr', '12', '--timeout', '10'], okEnv)
  assert.equal(ok.status, 0); assert.match(oneLine(ok), /pr 12: checks passed/)
  const badEnv = fakeGh(tmp(), 'exit 1')
  const bad = run(['pr', '12', '--timeout', '10'], badEnv)
  assert.equal(bad.status, 1); assert.match(oneLine(bad), /failed \(gh exit 1\)/)
})

test('run mode asks gh for --exit-status and a hung gh times out', () => {
  const d = tmp(); const log = path.join(d, 'args.txt')
  const env = fakeGh(d, `echo "$@" > ${log}; exit 0`)
  assert.equal(run(['run', '99'], env).status, 0)
  assert.equal(fs.readFileSync(log, 'utf8').trim(), 'run watch 99 --exit-status')
  const slow = fakeGh(tmp(), 'exec sleep 30')
  const r = run(['run', '99', '--timeout', '1'], slow)
  assert.equal(r.status, 124)
})

test('bad usage exits 2', () => {
  assert.equal(run([]).status, 2)
  assert.equal(run(['file']).status, 2)
  assert.equal(run(['file', 'x', '--timeout', 'soon']).status, 2)
})

test('pr mode: no checks reported ends as no-checks with exit 0 after the grace period', () => {
  const env = fakeGh(tmp(), 'echo "no checks reported on the main branch" >&2; exit 1')
  const r = run(['pr', '7', '--grace', '0.3', '--interval', '0.05', '--timeout', '10'], env)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(oneLine(r), /^waited on pr 7: no-checks after \d+s$/)
})

test('pr mode: checks that appear during the grace period are waited on', () => {
  const d = tmp()
  const flag = path.join(d, 'seen')
  const env = fakeGh(d, `if [ -f ${flag} ]; then exit 0; fi; touch ${flag}; echo "no checks reported" >&2; exit 1`)
  const r = run(['pr', '7', '--grace', '5', '--interval', '0.05', '--timeout', '10'], env)
  assert.equal(r.status, 0)
  assert.match(oneLine(r), /checks passed/)
})

test('pr mode: a real failure is still exit 1', () => {
  const env = fakeGh(tmp(), 'echo "build failed" >&2; exit 1')
  const r = run(['pr', '7', '--grace', '0.3'], env)
  assert.equal(r.status, 1)
  assert.match(oneLine(r), /failed \(gh exit 1\)/)
})
