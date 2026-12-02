// brigade-evidence picks up the active station on its own. A repo whose config names a station
// gets that station's evidence kinds without --station; an explicit --station still wins; and a
// repo on the code station, or with no station at all, classifies exactly as before.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EVIDENCE = path.join(ROOT, 'scripts', 'brigade-evidence')

// A throwaway repo with a made-up `demo` station that knows one extra kind. `base` is the
// team base file, where a repo names its station.
function fixture(base = null) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-evidence-active-'))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-evidence-active-home-'))
  fs.writeFileSync(path.join(repo, 'brigade.config-demo.json'),
    JSON.stringify({ evidence: { kinds: [{ id: 'metric', patterns: ['job status'] }] } }))
  if (base !== null) fs.writeFileSync(path.join(repo, 'brigade.config.json'), typeof base === 'string' ? base : JSON.stringify(base))
  return { repo, home }
}

function run(args, { repo, home }, extraEnv = {}) {
  const env = { ...process.env, BRIGADE_HOME: home, CLAUDE_PROJECT_DIR: repo }
  for (const name of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT',
    'BRIGADE_USER_DISK_BUDGET_GB', 'BRIGADE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[name]
  return spawnSync(process.execPath, [EVIDENCE, ...args], { cwd: repo, encoding: 'utf8', env: { ...env, ...extraEnv } })
}

const kindsOf = (r) => JSON.parse(r.stdout).commands.map((c) => c.kind)
const COMMANDS = ['bin/report job status', 'npm test', 'npm run lint', 'echo hi']

test('the station named in the repo config adds its kinds without --station', () => {
  const r = run(['classify', '--json', ...COMMANDS], fixture({ station: 'demo' }))
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(kindsOf(r), ['metric', 'test', 'lint', 'unknown'])
})

test('BRIGADE_STATION picks the station too, and cover accepts a claim on its kind', () => {
  const fx = fixture()
  const r = run(['classify', '--json', ...COMMANDS], fx, { BRIGADE_STATION: 'demo' })
  assert.deepEqual(kindsOf(r), ['metric', 'test', 'lint', 'unknown'])
  const c = run(['cover', '--claim', 'metric', '--', 'bin/report job status'], fx, { BRIGADE_STATION: 'demo' })
  assert.equal(c.status, 0, c.stdout + c.stderr)
})

test('an explicit --station wins over the active one', () => {
  const r = run(['classify', '--json', '--station', 'code', ...COMMANDS], fixture({ station: 'demo' }))
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(kindsOf(r), ['unknown', 'test', 'lint', 'unknown'])
})

test('with no station, or the code station, the output is what it always was', () => {
  const expected = [
    'full     unknown    bin/report job status',
    'full     test       npm test',
    'full     lint       npm run lint',
    'full     unknown    echo hi',
    '',
  ].join('\n')
  for (const base of [null, { station: 'code' }]) {
    const r = run(['classify', ...COMMANDS], fixture(base))
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, expected)
    assert.equal(r.stderr, '')
  }
  const code = run(['classify', ...COMMANDS], fixture(), { BRIGADE_STATION: 'code' })
  assert.equal(code.stdout, expected)
})

test('a config brigade-config cannot read leaves the plain code kinds, with no error', () => {
  const r = run(['classify', '--json', ...COMMANDS], fixture('{ not json'))
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(kindsOf(r), ['unknown', 'test', 'lint', 'unknown'])
})
