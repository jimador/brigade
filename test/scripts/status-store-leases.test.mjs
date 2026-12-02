// Tests for the store and resources sections of scripts/brigade-status. The resources section
// reads brigade-coord res-status; these tests run status from a copy of the scripts with a
// stand-in brigade-coord, so they pin status's side of that contract on their own.
// Run with: node --test test/scripts/status-store-leases.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// A throwaway repo with an empty .brigade/, and a copy of the plugin's scripts, config and
// schema whose brigade-coord prints whatever the test hands it as res-status output.
function setup({ resStatus = null } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'status-store-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  const plugin = path.join(base, 'plugin')
  fs.mkdirSync(path.join(repo, '.brigade'), { recursive: true })
  fs.mkdirSync(home)
  git(repo, 'init', '-q', '-b', 'main')
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.brigade/\n')
  for (const dir of ['scripts', 'config', 'schemas']) fs.cpSync(path.join(ROOT, dir), path.join(plugin, dir), { recursive: true })
  if (resStatus !== null) {
    fs.writeFileSync(path.join(plugin, 'scripts', 'brigade-coord'),
      '#!/usr/bin/env node\nif (process.argv[2] !== "res-status") process.exit(2)\nprocess.stdout.write(' + JSON.stringify(resStatus) + ')\n')
  }
  return { base, repo, home, plugin }
}

function env(fx, extra = {}) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo, ...extra }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR']) delete e[k]
  return e
}

function status(fx, extra = {}) {
  const r = spawnSync('bash', [path.join(fx.plugin, 'scripts', 'brigade-status')], { cwd: fx.repo, encoding: 'utf8', env: env(fx, extra) })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}

// A PATH with node, git and the shell basics, and no jq or python.
function pathWithoutJq(fx) {
  const bin = path.join(fx.base, 'bin')
  fs.mkdirSync(bin)
  const tools = ['node', 'git', 'bash', 'sh', 'awk', 'sed', 'grep', 'ls', 'cat', 'tail', 'head', 'dirname', 'basename', 'tr', 'sort', 'wc', 'mkdir', 'env', 'pwd', 'cut', 'date', 'find']
  for (const t of tools) {
    const where = spawnSync('bash', ['-c', 'command -v ' + t], { encoding: 'utf8' }).stdout.trim()
    if (where.startsWith('/')) fs.symlinkSync(where, path.join(bin, t))
  }
  return bin
}

test('with no store and no resources, the text output is the committed base case', () => {
  const fx = setup()
  const expected = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'status', 'base-case.txt'), 'utf8')
  assert.equal(status(fx), expected)
  const withStub = setup({ resStatus: 'no resources\n' })
  assert.equal(status(withStub), expected, 'a coordination folder with no resources adds nothing')
})

test('the store section prints du against the effective budget', () => {
  const fx = setup()
  fs.writeFileSync(path.join(fx.repo, 'clip.bin'), 'frames\n')
  const put = spawnSync(process.execPath, [path.join(fx.plugin, 'scripts', 'brigade-store'), 'put', 'clip.bin', '--class', 'intermediate', '--dish', 'd1', '--by', 'i1'],
    { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  assert.equal(put.status, 0, put.stderr)
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ store: { budgetGb: 2 } }))
  const out = status(fx)
  assert.match(out, /^## store\n  root: .*\/\.brigade\/store\n  intermediate: 1 object, 7 B\n  total: 1 object, 7 B of 2 GB budget \(0%, store\.budgetGb\)\n/m)
})

test('the resources section marks holds whose heartbeat is older than leases.staleAfterMinutes', () => {
  const fx = setup({
    resStatus: [
      'gpu (capacity): 2 of 2 slots in use, 0 left',
      '  dish-a holds 1: heartbeat 30s ago, run running, /path/to/runs/a',
      '  dish-b holds 1: heartbeat 7200s ago, run dead, /path/to/runs/b',
      'disk (budget): 4 of 10 GB drawn, 6 left',
      '  dish-c holds 4: no heartbeat, run exited, /path/to/runs/c',
      '',
    ].join('\n'),
  })
  let out = status(fx)
  assert.match(out, /^## resources\n  gpu \(capacity\): 2 of 2 slots in use, 0 left\n    dish-a holds 1: heartbeat 30s ago, run running, \/path\/to\/runs\/a\n    dish-b holds 1: heartbeat 7200s ago, run dead, \/path\/to\/runs\/b \(stale\)\n/m)
  assert.match(out, /    dish-c holds 4: no heartbeat, run exited, \/path\/to\/runs\/c\n/)
  assert.doesNotMatch(out, /runs\/a \(stale\)/)
  fs.writeFileSync(path.join(fx.repo, '.brigade', 'config.local.json'), JSON.stringify({ leases: { staleAfterMinutes: 0.25 } }))
  out = status(fx)
  assert.match(out, /runs\/a \(stale\)/, 'a shorter threshold marks the 30 second hold too')
})

test('text mode needs no jq or python', () => {
  const fx = setup({ resStatus: 'gpu (mutex): 1 of 1 in use, 0 left\n  dish-a holds 1: heartbeat 99999s ago, run dead, /path/to/runs/a\n' })
  fs.writeFileSync(path.join(fx.repo, 'clip.bin'), 'x\n')
  spawnSync(process.execPath, [path.join(fx.plugin, 'scripts', 'brigade-store'), 'put', 'clip.bin', '--class', 'final', '--dish', 'd1', '--by', 'i1'], { cwd: fx.repo, env: env(fx) })
  const bin = pathWithoutJq(fx)
  assert.equal(spawnSync('bash', ['-c', 'command -v jq python3'], { env: { PATH: bin } }).stdout.length, 0, 'the test PATH really has no jq or python')
  const out = status(fx, { PATH: bin })
  assert.match(out, /^## store\n/m)
  assert.match(out, /run dead, \/path\/to\/runs\/a \(stale\)/)
})
