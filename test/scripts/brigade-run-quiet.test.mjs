// Tests for scripts/brigade-run-quiet. Run with `node --test test/scripts/brigade-run-quiet.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'brigade-run-quiet')
const run = (...a) => spawnSync('node', [SCRIPT, ...a], { encoding: 'utf8' })

test('exits with the command exit code and prints failure lines and the tail', () => {
  const r = run('--tail', '1', '--', 'sh', '-c', 'echo one; echo "FAIL: widget"; echo done; exit 4')
  assert.equal(r.status, 4)
  assert.match(r.stdout, /^exit=4 lines=3 /)
  assert.match(r.stdout, /FAIL: widget/)
  assert.ok(r.stdout.trimEnd().endsWith('done'))
})

test('a passing command prints a short summary and keeps the whole log in the file', () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rq-')), 'x.log')
  const r = run('--log', log, '--tail', '1', '--', 'sh', '-c', 'echo a; echo b; echo c')
  assert.equal(r.status, 0)
  assert.doesNotMatch(r.stdout, /failure lines/)
  assert.equal(fs.readFileSync(log, 'utf8'), 'a\nb\nc\n')
})

test('a missing command exits 127 and no command exits 2', () => {
  assert.equal(run('--', 'no-such-command-xyz').status, 127)
  assert.equal(run('--tail', '3').status, 2)
})
