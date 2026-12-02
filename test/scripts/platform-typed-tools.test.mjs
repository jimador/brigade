// The typed tools run the same scripts the Planner runs in Bash. These tests run each tool's argv
// against a throwaway repo and compare its answer with the script run by hand, word for word.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { answerOf, argvFor, TOOLS } from '../../hooks/stations/lib/tools.mjs'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function repo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'typed-tools-')))
  const root = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '-q', '-b', 'main')
  git('-c', 'user.email=alex@example.com', '-c', 'user.name=alex', 'commit', '-q', '--allow-empty', '-m', 'start')
  fs.writeFileSync(path.join(root, 'brigade.config.json'), JSON.stringify({ tier: 'one-star' }))
  fs.mkdirSync(path.join(root, '.brigade', 'dishes', 'tidy-docs'), { recursive: true })
  fs.writeFileSync(path.join(root, '.brigade', 'dishes', 'tidy-docs', 'PLAN.md'), '---\ndoc: plan\ndish: tidy-docs\nitems: []\n---\n')
  const env = { ...process.env, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), BRIGADE_PROJECT_DIR: root }
  delete env.BRIGADE_STATION
  delete env.BRIGADE_USER_STATION
  return { root, env }
}

// Runs an argv the way the module's process.run does: from the repo root, as the module sets it.
function run(argv, fx) {
  const ran = spawnSync(argv[0], argv.slice(1), { cwd: fx.root, env: fx.env, encoding: 'utf8' })
  return { exitCode: ran.status, stdout: ran.stdout, stderr: ran.stderr }
}

const byHand = (fx, script, ...args) => run(['node', path.join(PLUGIN, 'scripts', script), ...args], fx)

test('the three tools are the read-only views the skills name', () => {
  assert.deepEqual(TOOLS.map(t => t.name), ['brigade_config', 'brigade_station', 'busser_dry_run'])
  for (const tool of TOOLS) assert.equal(tool.inputSchema.type, 'object')
})

test('brigade_config with no key is resolve --json, word for word', () => {
  const fx = repo()
  const plan = argvFor('brigade_config', {}, PLUGIN)
  const tool = answerOf('brigade_config', run(plan.argv, fx))
  assert.equal(tool.result, byHand(fx, 'brigade-config', 'resolve', '--json').stdout)
  assert.equal(JSON.parse(tool.result).config.tier, 'one-star')
})

test('brigade_config with a key is get --json, and a station flag passes through', () => {
  const fx = repo()
  const one = answerOf('brigade_config', run(argvFor('brigade_config', { key: 'tier' }, PLUGIN).argv, fx))
  assert.equal(one.result, byHand(fx, 'brigade-config', 'get', 'tier', '--json').stdout)
  const java = answerOf('brigade_config', run(argvFor('brigade_config', { station: 'java' }, PLUGIN).argv, fx))
  assert.equal(java.result, byHand(fx, 'brigade-config', 'resolve', '--json', '--station', 'java').stdout)
  assert.equal(JSON.parse(java.result).station.id, 'java')
})

test('brigade_station is station show, for the active station or a named one', () => {
  const fx = repo()
  const active = answerOf('brigade_station', run(argvFor('brigade_station', {}, PLUGIN).argv, fx))
  assert.equal(active.result, byHand(fx, 'brigade-config', 'station', 'show').stdout)
  const python = answerOf('brigade_station', run(argvFor('brigade_station', { id: 'python' }, PLUGIN).argv, fx))
  assert.equal(python.result, byHand(fx, 'brigade-config', 'station', 'show', 'python').stdout)
})

// With no store budget the busser reports how full the real disk is, which moves between two runs
// on a busy machine, so the two answers are compared with that one live number masked.
const steadyDisk = (json) => json.replace(/"budget_used_pct": [0-9.]+/g, '"budget_used_pct": <live>')

test('busser_dry_run is the busser dry run as JSON, for one dish or all, and never applies', () => {
  const fx = repo()
  const one = argvFor('busser_dry_run', { dish: 'tidy-docs' }, PLUGIN).argv
  assert.equal(steadyDisk(answerOf('busser_dry_run', run(one, fx)).result), steadyDisk(byHand(fx, 'brigade-busser', '--dish', 'tidy-docs', '--json').stdout))
  const all = argvFor('busser_dry_run', {}, PLUGIN).argv
  assert.equal(steadyDisk(answerOf('busser_dry_run', run(all, fx)).result), steadyDisk(byHand(fx, 'brigade-busser', '--all', '--json').stdout))
  for (const argv of [one, all]) assert.ok(!argv.includes('--apply') && !argv.includes('--record'))
  assert.equal(JSON.parse(answerOf('busser_dry_run', run(all, fx)).result).tool, 'brigade-busser')
})

test('input the scripts would not take is refused before anything runs', () => {
  for (const [tool, input] of [
    ['busser_dry_run', { dish: '../../etc' }],
    ['busser_dry_run', { dish: '--apply' }],
    ['brigade_config', { key: '--set' }],
    ['brigade_config', { station: 'a b' }],
    ['brigade_station', { id: '-x' }],
    ['no_such_tool', {}],
  ]) {
    assert.ok(typeof argvFor(tool, input, PLUGIN).error === 'string', tool + ' ' + JSON.stringify(input))
  }
})

test('a script that fails is the tool failing, with its first line', () => {
  const answer = answerOf('brigade_config', { exitCode: 1, stdout: '', stderr: 'brigade-config: no such key "x"\nmore' })
  assert.equal(answer.deny, 'brigade_config failed (exit 1): brigade-config: no such key "x"')
})
