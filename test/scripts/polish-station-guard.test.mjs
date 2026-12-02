// The station tool guard when several stations are in play: the repo's own and each open dish's
// plan station. Each guard keeps its own reason, and a station that is not the active one still
// resolves its guard through the same settings layers.

import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { combineGuards, FALLBACK_GUARD, guardFromResolve, guardVerdict } from '../../hooks/stations/lib/tool-guard.mjs'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const resolveRun = (config) => ({ exitCode: 0, stdout: JSON.stringify({ config }) })
const MEDIA = { reason: 'media stays local', denyReads: ['\\.(png|mp4)$'], denyTools: ['^mcp__.*upload'] }
const STUDIO = { reason: 'studio drafts stay local', denyReads: ['\\.pdf$'], denyTools: ['^mcp__.*publish'] }

test('a refusal carries the reason of the guard that refused, whichever station it came from', () => {
  const guard = combineGuards([guardFromResolve(resolveRun({ toolGuard: STUDIO })), guardFromResolve(resolveRun({ toolGuard: MEDIA }))])
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/take.mp4' }), 'media stays local')
  assert.equal(guardVerdict(guard, { tool: 'mcp__drive__upload_file' }), 'media stays local')
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/cut.pdf' }), 'studio drafts stay local')
  assert.equal(guardVerdict(guard, { tool: 'mcp__site__publish' }), 'studio drafts stay local')
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/notes.md' }), null)
})

test('a station that is off adds nothing, and an unknown one brings the fallback with its own reason', () => {
  const guard = combineGuards([{ state: 'off' }, guardFromResolve(resolveRun({ toolGuard: STUDIO })), { state: 'unknown', why: 'x' }])
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: 'cut.pdf' }), 'studio drafts stay local')
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: 'take.mov' }), FALLBACK_GUARD.reason)
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: 'src/main.py' }), null)
})

function repo(files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'station-guard-')))
  const root = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text)
  const env = { ...process.env, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), BRIGADE_PROJECT_DIR: root }
  for (const name of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB']) delete env[name]
  const config = (...args) => spawnSync('node', [path.join(PLUGIN, 'scripts', 'brigade-config'), ...args], { cwd: root, env, encoding: 'utf8' })
  return { config }
}

test('in a repo with no station, the media station still resolves its local-only guard by name', () => {
  const fx = repo({})
  const own = fx.config('resolve', '--json')
  assert.equal(own.status, 0, own.stderr)
  assert.deepEqual(guardFromResolve({ exitCode: own.status, stdout: own.stdout }), { state: 'off' })
  const media = fx.config('resolve', '--json', '--station', 'media')
  assert.equal(media.status, 0, media.stderr)
  const guard = combineGuards([guardFromResolve({ exitCode: own.status, stdout: own.stdout }), guardFromResolve({ exitCode: media.status, stdout: media.stdout })])
  assert.match(String(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/clips/take-1.mov' })), /local-only/)
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/src/app.ts' }), null)
})

test('the media privacy setting chosen in the repo applies when media is read by name', () => {
  const fx = repo({ 'brigade.config.json': JSON.stringify({ stationSettings: { media: { privacy: { hostedJudging: 'allowed' } } } }) })
  const media = fx.config('resolve', '--json', '--station', 'media')
  assert.equal(media.status, 0, media.stderr)
  assert.deepEqual(guardFromResolve({ exitCode: media.status, stdout: media.stdout }), { state: 'off' })
})
