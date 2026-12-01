// Pins for the busser's surfaces outside the script: its agent, config keys, hooks, install,
// onboarding, command, upgrade step and docs.
// Run with: node --test test/scripts/busser-surfaces.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8')

test('the busser agent is a haiku agent capped at 40 turns that never forces anything', () => {
  const text = read('agents', 'brigade-busser.md')
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text)[1]
  assert.match(fm, /^model: haiku$/m)
  assert.match(fm, /^maxTurns: 40$/m)
  assert.match(fm, /^description: ".*"$/m)
  assert.ok(text.includes('You never decide what counts as accepted; that comes from verdicts and the plan.'))
  assert.ok(text.includes('brigade-busser --dish <slug> --apply --from <that file> --record'))
  assert.ok(text.includes('brigade-validate'))
  assert.ok(!/--force|\s-D\b|rm -rf/.test(text))
})

test('models.busser is a default everywhere and doctor passes', () => {
  assert.match(read('workflows', 'config.js'), /^  busser: 'brigade:brigade-busser',$/m)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'busser-home-'))
  const env = { ...process.env, HOME: home, BRIGADE_HOME: path.join(home, '.brigade') }
  delete env.BRIGADE_STATION
  const cfg = path.join(ROOT, 'scripts', 'brigade-config')
  const get = (key) => JSON.parse(execFileSync(process.execPath, [cfg, 'get', key, '--json'], { cwd: ROOT, env, encoding: 'utf8' }))
  assert.equal(get('models.busser').value, null)
  assert.deepEqual(get('busser').value, { warnScratchMb: 500, keepScratchDays: 0, diskBudgetGb: null, staleLeaseHours: 24 })
  execFileSync(process.execPath, [cfg, 'doctor'], { cwd: ROOT, env, stdio: 'ignore' })
  const global = JSON.parse(read('skills', 'brigade', 'templates', 'config.global.example.json'))
  assert.ok('busser' in global.models)
  assert.equal(global.busser.warnScratchMb, 500)
  for (const name of ['config.team.example.json', 'config.local.example.json']) {
    const layer = JSON.parse(read('skills', 'brigade', 'templates', name))
    assert.ok(layer.models && 'busser' in layer.models, name)
  }
})

test('the busser is in no tier ladder', () => {
  assert.ok(!/busser/i.test(read('skills', 'brigade', 'TIERS.md')))
})

test('the stop hook, the stop-hook validator and the turn budget cover the busser', () => {
  const hooks = JSON.parse(read('hooks', 'hooks.json'))
  const matchers = hooks.hooks.SubagentStop.map((h) => h.matcher.split('|'))
  assert.ok(matchers.some((m) => m.includes('brigade:brigade-busser')))
  assert.match(read('hooks', 'post-cook-validate.sh'), /cleanup_report/)
  assert.ok(read('hooks', 'post-cook-validate.sh').includes("-path '*/reports/*'"))
  // The turn budget covers every brigade: agent whose file sets maxTurns.
  assert.ok(read('hooks', 'turn-budget.mjs').includes("type.startsWith('brigade:')"))
})

test('install.sh installs and uninstalls the busser agent', () => {
  const sh = read('install.sh')
  assert.match(sh, /^AGENTS=\([^)]*\bbrigade-busser\b[^)]*\)$/m)
  assert.ok(sh.includes('for a in "${AGENTS[@]}"; do rm -f "$AGENTS_DEST/$a.md"; done'))
  execFileSync('bash', ['-n', path.join(ROOT, 'install.sh')])
})

test('onboarding lists the busser', () => {
  assert.match(read('skills', 'onboard', 'SKILL.md'), /^\| busser \|/m)
})

test('/brigade:busser applies only after the user says yes', () => {
  const text = read('commands', 'busser.md')
  assert.match(text, /^description: /m)
  assert.ok(text.includes('Apply only after the user says yes'))
  assert.ok(text.includes('brigade-busser" --all'))
})

test('the upgrade pass ends with a busser sweep that is an explicit exception to step 3', () => {
  const up = read('skills', 'onboard', 'UPGRADES.md')
  assert.ok(up.includes('7. **Busser sweep (last, its own approval).**'))
  assert.ok(up.includes('This step is the one exception to step 3'))
  assert.ok(read('commands', 'upgrade.md').includes('brigade-busser" --all'))
  assert.match(read('docs', 'installation.md'), /^### The busser sweep$/m)
})

test('the docs name the busser where people look for it', () => {
  assert.match(read('docs', 'architecture.md'), /^## The busser$/m)
  assert.match(read('docs', 'concepts.md'), /busser/i)
  assert.match(read('docs', 'configuration.md'), /^\| \x60busser\x60 \|/m)
  assert.match(read('docs', 'configuration.md'), /^## Busser$/m)
  assert.match(read('docs', 'configuration.md'), /warnScratchMb/)
  assert.match(read('docs', 'overrides.md'), /\x60busser\x60/)
  assert.match(read('docs', 'commands.md'), /^## \/brigade:busser$/m)
  assert.match(read('docs', 'scripts.md'), /^## brigade-busser$/m)
})

test('no roadmap ids or em dashes in what the busser ships', () => {
  for (const p of [['agents', 'brigade-busser.md'], ['commands', 'busser.md'], ['scripts', 'brigade-busser']]) {
    const text = read(...p)
    assert.ok(!/\b[EFRST]-\d+\b/.test(text), p.join('/') + ' has a roadmap id')
    assert.ok(!text.includes('—'), p.join('/') + ' has an em dash')
  }
})
