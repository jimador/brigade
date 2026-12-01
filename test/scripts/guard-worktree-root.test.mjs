// Pins for the git guard's worktree-root handling: a root outside the repo still counts as
// a worktree area, and a broken brigade-config lookup never loosens the guard.
// Run with `node --test test/scripts/guard-worktree-root.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GUARD = path.join(ROOT, 'hooks', 'guard.py')

function tmp(name) { return fs.mkdtempSync(path.join(os.tmpdir(), name)) }

// Runs the guard on one command and returns what it printed ('' means allowed).
function guard(command, { repo, home, plugin = ROOT }) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: repo, BRIGADE_HOME: home, CLAUDE_PLUGIN_ROOT: plugin }
  delete env.BRIGADE_STATION
  const r = spawnSync('python3', [GUARD], { input: JSON.stringify({ tool_input: { command } }), env, cwd: repo, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

function fixture(worktreeRoot) {
  const repo = fs.realpathSync(tmp('guard-repo-'))
  const home = tmp('guard-home-')
  if (worktreeRoot) fs.writeFileSync(path.join(repo, 'brigade.config.json'), JSON.stringify({ worktreeRoot }))
  return { repo, home }
}

test('a root outside the repo is judged as a worktree area', () => {
  const outside = fs.realpathSync(tmp('guard-wt-'))
  const f = fixture(outside)
  assert.equal(guard(`git add ${outside}/item-1/src/app.js`, f), '')
  assert.equal(guard(`git add ${outside}/item-1/.brigade/x`, f), '.brigade/ cannot be staged')
  assert.match(guard(`git add ${outside}/item-1`, f), /cannot be staged/)
  assert.match(guard(`git add ${outside}`, f), /cannot be staged/)
  assert.match(guard('git add .brigade/', f), /cannot be staged/)
})

test('the default root still blocks staging .brigade in the main repo', () => {
  const f = fixture(null)
  assert.equal(guard('git add .brigade/', f), '.brigade/ cannot be staged')
  assert.equal(guard(`git add ${f.repo}/.brigade/worktrees/item-1/src/app.js`, f), '')
  assert.match(guard(`git add ${f.repo}/.brigade/worktrees/item-1`, f), /cannot be staged/)
})

test('a failing brigade-config falls back to the default and still blocks', () => {
  const outside = fs.realpathSync(tmp('guard-wt-'))
  const f = fixture(outside)
  const plugin = tmp('guard-plugin-')
  fs.mkdirSync(path.join(plugin, 'scripts'))
  fs.writeFileSync(path.join(plugin, 'scripts', 'brigade-config'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  assert.equal(guard('git add .brigade/', { ...f, plugin }), '.brigade/ cannot be staged')
  assert.equal(guard(`git commit ${f.repo}/.brigade/notes.md -m x`, { ...f, plugin }), '.brigade/ cannot be committed')
  // With the lookup broken, the outside root is not trusted as a worktree.
  assert.equal(guard(`git add ${outside}/item-1/src/app.js`, { ...f, plugin }), '')
})
