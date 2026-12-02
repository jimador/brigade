// Tests for how brigade-coord finds the repo. A held lease must be found the same way from the
// main checkout, a subfolder, a linked worktree and a worktree's subfolder, and a working
// directory outside any repo must say so instead of reporting a missing lease.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const COORD = path.join(ROOT, 'scripts', 'brigade-coord')

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
}

// No project variables, so only the working directory (or --repo) can name the repo.
const BARE_ENV = { ...process.env, ...GIT_ENV, BRIGADE_PROJECT_DIR: '', CLAUDE_PROJECT_DIR: '', CODEX_PROJECT_DIR: '' }

function coordIn(cwd, args, env = {}) {
  const r = spawnSync(process.execPath, [COORD, ...args], { cwd, encoding: 'utf8', env: { ...BARE_ENV, ...env } })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {
    json = null
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json }
}

// A repo with one commit, a subfolder, and a linked worktree that lives outside it.
function repoWithWorktree() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-coord-root-')))
  const repo = path.join(base, 'repo')
  fs.mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'src', 'deep', 'a.txt'), 'a\n')
  const git = (...args) => execFileSync('git', args, { cwd: repo, env: BARE_ENV, stdio: 'ignore' })
  git('init', '-q')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  const worktree = path.join(base, 'elsewhere', 'wt')
  git('worktree', 'add', '-q', worktree, '-b', 'wip/x')
  return { base, repo, worktree }
}

test('status and heartbeat find the same lease from the checkout, a subfolder and a worktree', () => {
  const { repo, worktree } = repoWithWorktree()
  const acquired = coordIn(repo, ['acquire', 'shared', 'claude'])
  assert.equal(acquired.code, 0, acquired.stderr)
  const owner = acquired.json.owner
  for (const cwd of [repo, path.join(repo, 'src', 'deep'), worktree, path.join(worktree, 'src', 'deep')]) {
    const status = coordIn(cwd, ['status', 'shared'])
    assert.equal(status.code, 0, status.stderr)
    assert.equal(status.json.held, true, `not held from ${cwd}`)
    assert.equal(status.json.owner, owner)
    const beat = coordIn(cwd, ['heartbeat', 'shared', owner])
    assert.equal(beat.code, 0, `heartbeat from ${cwd}: ${beat.stderr}`)
  }
  assert.equal(fs.existsSync(path.join(worktree, '.brigade')), false, 'a worktree got its own coordination folder')
})

test('a project variable naming a worktree maps to its main checkout', () => {
  const { repo, worktree } = repoWithWorktree()
  coordIn(repo, ['acquire', 'shared', 'claude'])
  const status = coordIn(os.tmpdir(), ['status', 'shared'], { CLAUDE_PROJECT_DIR: worktree })
  assert.equal(status.json.held, true, status.stderr)
})

test('--repo names the repo from anywhere, and a resource taken in a worktree lands in the main checkout', () => {
  const { base, repo, worktree } = repoWithWorktree()
  coordIn(repo, ['acquire', 'shared', 'claude'])
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-coord-outside-'))
  const status = coordIn(outside, ['status', 'shared', '--repo', repo])
  assert.equal(status.json.held, true, status.stderr)
  const eq = coordIn(outside, ['--repo=' + worktree, 'status', 'shared'])
  assert.equal(eq.json.held, true, eq.stderr)
  const took = coordIn(worktree, ['res-acquire', 'gpu', 'shared', '--kind', 'mutex', '--run-dir', path.join(base, 'run')])
  assert.equal(took.code, 0, took.stderr)
  assert.equal(fs.existsSync(path.join(repo, '.brigade', 'coordination', 'gpu.res')), true)
})

test('outside any repo it says no repository was found instead of no lease', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-coord-nowhere-'))
  for (const args of [['status', 'shared'], ['heartbeat', 'shared', 'claude-x'], ['res-status']]) {
    const r = coordIn(outside, args)
    assert.equal(r.code, 6, `${args.join(' ')}: ${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /no repository found/)
    assert.doesNotMatch(r.stdout + r.stderr, /no lease for/)
  }
  const key = coordIn(outside, ['review-key', 'Feature/Foo'])
  assert.equal(key.code, 0, key.stderr)
})
