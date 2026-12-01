// Tests for brigade-evidence. Plain classification runs with no station; the station cases build a
// throwaway repo with one station and run the real script against it. All station fixture
// writing sits in writeStation, so a change in where stations are stored edits one place.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EVIDENCE = path.join(ROOT, 'scripts', 'brigade-evidence')

// The one place that knows how a station is stored for these tests.
function writeStation(repoDir, homeDir, id, profile) {
  const dir = path.join(repoDir, '.brigade-stations', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'station.json'), JSON.stringify({ id, ...profile }, null, 2))
}

function fixture(id, profile) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-evidence-repo-'))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-evidence-home-'))
  if (id) writeStation(repo, home, id, profile)
  return { repo, home }
}

function run(args, { repo, home } = fixture()) {
  const env = { ...process.env, BRIGADE_HOME: home, CLAUDE_PROJECT_DIR: repo }
  delete env.BRIGADE_STATION
  delete env.BRIGADE_PROJECT_DIR
  delete env.CODEX_PROJECT_DIR
  return spawnSync(process.execPath, [EVIDENCE, ...args], { cwd: repo, encoding: 'utf8', env })
}

const kindsOf = (r) => JSON.parse(r.stdout).commands.map((c) => c.kind)

test('without --station the shipped code kinds classify as before', () => {
  const r = run(['classify', '--json', 'npm run lint', 'tsc --noEmit', 'npm run build', 'npm test', 'cargo check', 'job status --all'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(kindsOf(r), ['lint', 'typecheck', 'build', 'test', 'check', 'unknown'])
})

test('a station kind classifies a matching command; code kinds still apply', () => {
  const fx = fixture('demo', { evidence: { kinds: [{ id: 'metric', patterns: ['job status'] }] } })
  const r = run(['classify', '--json', '--station', 'demo', 'bin/report Job Status --id 7', 'npm test', 'echo hi'], fx)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.deepEqual(kindsOf(r), ['metric', 'test', 'unknown'])
})

test('cover accepts a claim on a station kind', () => {
  const fx = fixture('demo', { evidence: { kinds: [{ id: 'metric', patterns: ['job status'] }] } })
  const r = run(['cover', '--station', 'demo', '--claim', 'metric', '--', 'bin/report job status'], fx)
  assert.equal(r.status, 0, r.stdout + r.stderr)
})

test('the same command stays unknown without the station flag', () => {
  const fx = fixture('demo', { evidence: { kinds: [{ id: 'metric', patterns: ['job status'] }] } })
  const r = run(['classify', '--json', 'bin/report job status'], fx)
  assert.deepEqual(kindsOf(r), ['unknown'])
})

test('--station without an id is a usage error', () => {
  const r = run(['classify', '--station', '', 'npm test'])
  assert.equal(r.status, 1)
})
