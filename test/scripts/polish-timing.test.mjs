// The timing budgets stretch with machine load and only with machine load, and the plugin test
// wrapper retries only a busy machine's timeouts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { timeScale, budget, budgetNote } from '../timing.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test('a quiet machine keeps the budget as written', () => {
  assert.equal(timeScale({}, 3, 12), 1)
  assert.equal(timeScale({}, 12, 12), 1)
  assert.equal(budget(40000, 1), 40000)
  assert.equal(budgetNote(1), 'quiet-machine budget')
})

test('a machine busier than its cores stretches the budget by the overload', () => {
  assert.equal(timeScale({}, 36, 12), 3)
  assert.equal(budget(40000, timeScale({}, 36, 12)), 120000)
  assert.match(budgetNote(3), /stretched 3\.0x/)
})

test('BRIGADE_TEST_TIME_SCALE wins, and junk or values under 1 are ignored', () => {
  assert.equal(timeScale({ BRIGADE_TEST_TIME_SCALE: '1' }, 100, 10), 1)
  assert.equal(timeScale({ BRIGADE_TEST_TIME_SCALE: '2.5' }, 1, 10), 2.5)
  assert.equal(timeScale({ BRIGADE_TEST_TIME_SCALE: 'fast' }, 30, 10), 3)
  assert.equal(timeScale({ BRIGADE_TEST_TIME_SCALE: '0.5' }, 30, 10), 3)
  assert.equal(timeScale({ BRIGADE_TEST_TIME_SCALE: '' }, 5, 10), 1)
})

// Runs test/plugin-test.sh against a stand-in `claude` that plays back the given runs in turn.
function wrapper(runs, scale) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-test-'))
  runs.forEach((r, i) => fs.writeFileSync(path.join(dir, `run${i}`), `${r.exit}\n${r.out}`))
  fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh
n=$(cat "${dir}/count" 2>/dev/null || echo 0)
echo $((n + 1)) > "${dir}/count"
f="${dir}/run$n"
tail -n +2 "$f"
exit $(head -1 "$f")
`, { mode: 0o755 })
  const res = spawnSync('bash', [path.join(ROOT, 'test/plugin-test.sh')], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BRIGADE_TEST_TIME_SCALE: String(scale), BRIGADE_PLUGIN_TEST_RETRY_WAIT: '0' },
  })
  const calls = Number(fs.readFileSync(path.join(dir, 'count'), 'utf8'))
  fs.rmSync(dir, { recursive: true, force: true })
  return { status: res.status, out: res.stdout, calls }
}

const TIMED_OUT = { exit: 1, out: '(fail) a slow one [5001.2ms]\n  Error: timed out after 5000 ms\n\n 1 fail' }
const BROKEN = { exit: 1, out: '(fail) a wrong one [3.1ms]\n  Error: expected 1 to be 2\n\n 1 fail' }
const GREEN = { exit: 0, out: ' 5 pass\n 0 fail' }

test('a passing run passes once', () => {
  assert.deepEqual(wrapper([GREEN], 1).calls, 1)
})

test('a busy machine whose only failures are the kit limit gets one more run, and says so', () => {
  const r = wrapper([TIMED_OUT, GREEN], 3)
  assert.equal(r.status, 0)
  assert.equal(r.calls, 2)
  assert.match(r.out, /busy machine/)
  const again = wrapper([TIMED_OUT, TIMED_OUT], 3)
  assert.equal(again.status, 1)
  assert.equal(again.calls, 2)
})

test('a timeout on a quiet machine, or any other failure, fails at once', () => {
  const quiet = wrapper([TIMED_OUT, GREEN], 1)
  assert.equal(quiet.status, 1)
  assert.equal(quiet.calls, 1)
  const broken = wrapper([BROKEN, GREEN], 3)
  assert.equal(broken.status, 1)
  assert.equal(broken.calls, 1)
})
