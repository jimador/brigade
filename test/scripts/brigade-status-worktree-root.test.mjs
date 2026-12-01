// Tests for brigade-status with a moved worktree root. Each test builds a throwaway git repo, sets
// "worktreeRoot" in its brigade.config.json, adds real worktrees under that root and runs the real
// script. Run with `node --test test/scripts/*.test.mjs`.
//
// What these pin:
//   the usual root keeps the short '.brigade/worktrees/<name>' form in text and JSON;
//   a moved root prints '<root>/<name>' as brigade-config resolves it: '..' and a trailing slash
//   tidied away, a symlinked root kept as written, never resolved;
//   nothing outside the root is reported: not a symlink inside it, not a worktree in the usual
//   folder once the root has moved;
//   when brigade-config can't be run the usual folder is used.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const STATUS = path.join(ROOT, 'scripts', 'brigade-status')
const CLEANUP = 'git worktree ' + 'remove'

const temps = []
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }) })

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  temps.push(dir)
  return dir
}

const HOME = tempDir('brigade-home-')

function cleanEnv(extra = {}) {
  const env = { ...process.env, BRIGADE_HOME: HOME, ...extra }
  for (const k of ['BRIGADE_STATION', 'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k]
  return env
}

function git(cwd, ...args) {
  const r = spawnSync('git', [
    '-c', 'user.name=alex', '-c', 'user.email=alex@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
  ], { cwd, encoding: 'utf8', env: cleanEnv() })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

// A repo in its own folder under a fresh parent, with one finished dish and, when given, a
// worktreeRoot in brigade.config.json. The parent is where moved roots go.
function fixture(worktreeRoot) {
  const parent = tempDir('brigade-wtroot-')
  const dir = path.join(parent, 'repo')
  fs.mkdirSync(dir)
  git(dir, '-c', 'init.defaultBranch=main', 'init', '-q')
  fs.writeFileSync(path.join(dir, 'README.md'), 'demo\n')
  git(dir, 'add', 'README.md')
  git(dir, 'commit', '-q', '-m', 'init')
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.brigade/\nbrigade.config.json\n')
  fs.mkdirSync(path.join(dir, '.brigade', 'dishes', 'demo'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.brigade', 'config.md'), '# Brigade\n\n## Repo\n\n- main_branch: main\n')
  fs.writeFileSync(path.join(dir, '.brigade', 'dishes', 'demo', 'PLAN.md'),
    '---\ndish: demo\ndelivery_branch: feat/demo\nitems:\n  - { slug: alpha, status: done }\n  - { slug: beta, status: done }\n---\n')
  if (worktreeRoot !== undefined) fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify({ worktreeRoot }))
  return { parent, dir }
}

function run(dir, json = false, script = STATUS) {
  const r = spawnSync('bash', [script, ...(json ? ['--json'] : [])], {
    encoding: 'utf8', env: cleanEnv({ BRIGADE_PROJECT_DIR: dir }),
  })
  assert.equal(r.status, 0, r.stderr)
  return json ? JSON.parse(r.stdout) : r.stdout
}

function section(text, heading) {
  const lines = text.split('\n')
  const start = lines.indexOf(heading)
  if (start < 0) return null
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  return lines.slice(start + 1, end < 0 ? undefined : end).filter(Boolean)
}

// Checks the text report and the JSON for one clean, merged, finished worktree at `shown`.
function assertReports(dir, shown) {
  assert.deepEqual(section(run(dir), '## stale worktrees'), [
    `  ${shown}  reason: item done  branch: wip/demo/alpha  dirty: no  merged: yes`,
    `    cleanup: ${CLEANUP} ${shown}`,
  ])
  const stale = run(dir, true).stale_worktrees
  assert.deepEqual(stale.map((e) => [e.name, e.path, e.cleanup]), [['demo--alpha', shown, `${CLEANUP} ${shown}`]])
}

test('the usual root keeps the short relative form', () => {
  const { dir } = fixture()
  git(dir, 'worktree', 'add', '-q', '.brigade/worktrees/demo--alpha', '-b', 'wip/demo/alpha', 'main')
  assertReports(dir, '.brigade/worktrees/demo--alpha')
})

test('a root with ".." is printed resolved, in text and JSON', () => {
  const { parent, dir } = fixture('../trees/./x/..')
  git(dir, 'worktree', 'add', '-q', path.join(parent, 'trees', 'demo--alpha'), '-b', 'wip/demo/alpha', 'main')
  assertReports(dir, `${parent}/trees/demo--alpha`)
  assert.deepEqual(run(dir, true).worktrees, ['demo--alpha'])
  assert.deepEqual(section(run(dir), '## worktrees'), ['  demo--alpha'])
})

test('a trailing slash on the root is dropped', () => {
  const { parent, dir } = fixture(null)
  fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify({ worktreeRoot: `${parent}/trees/` }))
  git(dir, 'worktree', 'add', '-q', path.join(parent, 'trees', 'demo--alpha'), '-b', 'wip/demo/alpha', 'main')
  assertReports(dir, `${parent}/trees/demo--alpha`)
})

test('a symlinked root is printed as written, not resolved', () => {
  const { parent, dir } = fixture()
  fs.mkdirSync(path.join(parent, 'real-trees'))
  fs.symlinkSync(path.join(parent, 'real-trees'), path.join(parent, 'link-trees'))
  fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify({ worktreeRoot: `${parent}/link-trees` }))
  git(dir, 'worktree', 'add', '-q', path.join(parent, 'link-trees', 'demo--alpha'), '-b', 'wip/demo/alpha', 'main')
  assertReports(dir, `${parent}/link-trees/demo--alpha`)
})

test('nothing outside the root is ever printed', () => {
  const { parent, dir } = fixture('../trees')
  const root = path.join(parent, 'trees')
  git(dir, 'worktree', 'add', '-q', path.join(root, 'demo--alpha'), '-b', 'wip/demo/alpha', 'main')
  // A finished worktree that lives outside the root, reachable through a symlink inside it.
  git(dir, 'worktree', 'add', '-q', path.join(parent, 'elsewhere', 'demo--beta'), '-b', 'wip/demo/beta', 'main')
  fs.symlinkSync(path.join(parent, 'elsewhere', 'demo--beta'), path.join(root, 'demo--beta'))
  // One left in the usual folder from before the root moved.
  git(dir, 'worktree', 'add', '-q', '.brigade/worktrees/demo--gamma', '-b', 'wip/demo/gamma', 'main')
  assertReports(dir, `${root}/demo--alpha`)
  const text = section(run(dir), '## stale worktrees').join('\n')
  for (const outside of ['elsewhere', 'demo--beta', '.brigade/worktrees', 'demo--gamma']) assert.equal(text.includes(outside), false, outside)
  for (const entry of run(dir, true).stale_worktrees) {
    assert.ok(entry.path.startsWith(root + '/'))
    if (entry.cleanup !== null) assert.ok(entry.cleanup.startsWith(`${CLEANUP} ${root}/`))
  }
})

test('without brigade-config next to it, the usual folder is used', () => {
  const { parent, dir } = fixture('../trees')
  git(dir, 'worktree', 'add', '-q', '.brigade/worktrees/demo--alpha', '-b', 'wip/demo/alpha', 'main')
  const alone = path.join(tempDir('brigade-alone-'), 'brigade-status')
  fs.copyFileSync(STATUS, alone)
  assert.deepEqual(section(run(dir, false, alone), '## stale worktrees'), [
    '  .brigade/worktrees/demo--alpha  reason: item done  branch: wip/demo/alpha  dirty: no  merged: yes',
    `    cleanup: ${CLEANUP} .brigade/worktrees/demo--alpha`,
  ])
  assert.equal(fs.existsSync(path.join(parent, 'trees')), false)
})
