// Pins for the order of the session-start hook: the upgrade check runs before anything else,
// so its notice is the first line printed, the state block that follows already shows the
// state after the silent apply, and a session with nothing to upgrade prints exactly what it
// printed before the check moved. Each test runs the real hook against a throwaway repo.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ONBOARD = path.join(ROOT, 'scripts', 'brigade-onboard')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

const tmp = (tag) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${tag}-`)))

// A clean environment: a throwaway home, no station pick from the caller, and git that reads
// no global or system config, so a person's signing or identity settings never leak in.
function cleanEnv(repo, extra = {}) {
  const home = tmp('home')
  const gitGlobal = path.join(home, 'gitconfig')
  fs.writeFileSync(gitGlobal, '')
  const env = { ...process.env, CLAUDE_PROJECT_DIR: repo, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), GIT_CONFIG_GLOBAL: gitGlobal, GIT_CONFIG_NOSYSTEM: '1' }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_PLUGIN_ROOT', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_DIR', 'GIT_WORK_TREE', 'EMAIL']) delete env[k]
  return { ...env, ...extra }
}

const IDENTITY = { GIT_AUTHOR_NAME: 'alex', GIT_AUTHOR_EMAIL: 'alex@acme.test', GIT_COMMITTER_NAME: 'alex', GIT_COMMITTER_EMAIL: 'alex@acme.test' }

function run(script, args, env, cwd) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env, cwd: cwd || env.CLAUDE_PROJECT_DIR })
}
const git = (cwd, args, env) => spawnSync('git', args, { cwd, encoding: 'utf8', env })

const HOOK = path.join(ROOT, 'hooks', 'session-start.sh')
// The commit just before the check moved, for the byte-for-byte comparison.
const BASE = 'f0143af'

// A plugin folder that runs `hookText` as its hook against this checkout's scripts and
// skills, so two versions of the hook can run side by side under the same root path shape.
function pluginWith(hookText) {
  const dir = tmp('hook-plugin')
  fs.mkdirSync(path.join(dir, 'hooks'))
  fs.writeFileSync(path.join(dir, 'hooks', 'session-start.sh'), hookText, { mode: 0o755 })
  for (const name of ['scripts', 'skills', '.claude-plugin', 'stations']) {
    if (fs.existsSync(path.join(ROOT, name))) fs.symlinkSync(path.join(ROOT, name), path.join(dir, name))
  }
  return dir
}

function hook(repo, env, hookPath = HOOK) {
  const r = spawnSync('bash', [hookPath], { encoding: 'utf8', env, cwd: repo })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

function repoWithBoard() {
  const repo = tmp('hook-repo')
  fs.mkdirSync(path.join(repo, '.brigade'))
  fs.writeFileSync(path.join(repo, '.brigade', 'config.md'), '# cfg\n\n## Repo\n\n- main_branch: main\n- tier: two-star\n')
  // Open work is already upgraded, so the only drift left is the onboarding record.
  const r = run(ONBOARD, ['work-record'], cleanEnv(repo))
  assert.equal(r.status, 0, r.stderr)
  return repo
}

const stateBlock = (out) => out.slice(out.indexOf('<brigade-state>'))

test('with drift, the upgrade notice is the first line and sits outside the state block', () => {
  const repo = repoWithBoard()
  const env = cleanEnv(repo)
  const out = hook(repo, env)
  const lines = out.split('\n')
  const first = lines.find((l) => l.trim() !== '')
  assert.equal(first, '## onboarding upgrade applied')
  assert.equal(lines[0], first)
  assert.ok(out.indexOf('## onboarding upgrade applied') < out.indexOf('<brigade-state>'))
  // The state block printed after it is the settled state: a second session, with nothing
  // left to apply, prints the same block and no notice.
  const second = hook(repo, env)
  assert.ok(second.startsWith('<brigade-state>'), second.slice(0, 200))
  assert.equal(stateBlock(out), stateBlock(second))
})

test('with no drift, the output is byte-identical to the hook before the check moved', (t) => {
  const show = spawnSync('git', ['show', `${BASE}:hooks/session-start.sh`], { cwd: ROOT, encoding: 'utf8' })
  if (show.status !== 0) {
    t.skip(`base commit ${BASE} is not in this checkout`)
    return
  }
  const repo = repoWithBoard()
  const env = cleanEnv(repo)
  hook(repo, env) // settle the drift first
  const newText = fs.readFileSync(HOOK, 'utf8')
  const PLANNER = 'echo "Whatever the tier:'
  const plannerLines = (text) => text.split('\n').filter((l) => l.startsWith(PLANNER))
  assert.equal(plannerLines(show.stdout).length, 1, 'base hook should print one planner sentence')
  assert.equal(plannerLines(newText).length, 1, 'current hook should print one planner sentence')
  // The banner's planner sentence was reworded on purpose after BASE, so swap it into the old
  // hook first; everything else the hook prints must still match byte for byte.
  const oldText = show.stdout.split('\n').map((l) => (l.startsWith(PLANNER) ? plannerLines(newText)[0] : l)).join('\n')
  const oldPlugin = pluginWith(oldText)
  const newPlugin = pluginWith(newText)
  const norm = (out, dir) => out.split(dir).join('<plugin>')
  const before = norm(hook(repo, env, path.join(oldPlugin, 'hooks', 'session-start.sh')), oldPlugin)
  const after = norm(hook(repo, env, path.join(newPlugin, 'hooks', 'session-start.sh')), newPlugin)
  assert.equal(after, before)
})

test('with open work to upgrade, the work notice comes first too', () => {
  const repo = repoWithBoard()
  fs.rmSync(path.join(repo, '.brigade', 'upgrade.json'))
  const out = hook(repo, cleanEnv(repo))
  const lines = out.split('\n').filter((l) => l.trim() !== '')
  assert.equal(lines[0], '## onboarding upgrade applied')
  const work = lines.findIndex((l) => l.startsWith('Open work predates brigade'))
  assert.ok(work > 0 && work < lines.indexOf('<brigade-state>'))
})

test('a pending git-init adds no hook output line', () => {
  const repo = repoWithBoard()
  const env = cleanEnv(repo)
  hook(repo, env)
  const out = hook(repo, env)
  assert.doesNotMatch(out, /git-init|git init/)
  assert.ok(!fs.existsSync(path.join(repo, '.git')))
})
