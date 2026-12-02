// Pins for station override fragments. An override's `set` is a piece of the station's fields,
// so a kind it patches does not have to restate the kind's agent. Doctor checks the piece for
// types and unknown keys, then checks the station as it would be with the override merged in,
// and `get kinds --json` names the override that changed a kind.
// Each test runs the real brigade-config against a throwaway repo and home folder.
// Run with `node --test test/scripts/polish-station-overrides.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')

// A made-up tinsel station: one show kind, a setting, and one override that tightens the gate
// when the setting says the show plays on the real controller. `set` is the override's fragment.
function tinsel(set) {
  return {
    kinds: [{ id: 'show', agent: 'brigade:brigade-cook', gate: ['./scripts/check-show'] }],
    settings: [{
      name: 'preview.target', type: 'enum', values: ['simulator', 'controller'],
      default: 'simulator', description: 'Where a show plays during review.',
    }],
    overrides: [{ when: { setting: 'preview.target', in: ['controller'] }, set }],
  }
}

// A throwaway repo holding the tinsel station, with no station picked by the caller's shell.
// `target` picks the setting's value in the local layer; leave it out for the default.
function sandbox(profile, target) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'polish-overrides-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(path.join(repo, '.brigade'), { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(repo, 'brigade.config-tinsel.json'), JSON.stringify(profile, null, 2))
  if (target) {
    const local = { stationSettings: { tinsel: { preview: { target } } } }
    fs.writeFileSync(path.join(repo, '.brigade', 'config.local.json'), JSON.stringify(local))
  }
  const env = { ...process.env, BRIGADE_PROJECT_DIR: repo, BRIGADE_HOME: home }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
  return { repo, env }
}

function config(box, args) {
  const r = spawnSync(process.execPath, [CONFIG, ...args, '--station', 'tinsel'], { encoding: 'utf8', env: box.env, cwd: box.repo })
  return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout }
}

const STRICT = { kinds: [{ id: 'show', gate: ['./scripts/check-show --strict'] }] }

test('an override fragment that patches a kind without restating its agent passes doctor', () => {
  for (const target of [undefined, 'controller']) {
    const r = config(sandbox(tinsel(STRICT), target), ['doctor'])
    assert.equal(r.status, 0, `doctor with preview.target=${target || 'default'}: ${r.out}`)
  }
})

test('an override fragment with an unknown key or a wrong type fails doctor', () => {
  const cases = [
    [{ kinds: [{ id: 'show', gates: ['./scripts/check-show --strict'] }] }, 'overrides[0].set.kinds[show].gates'],
    [{ kinds: [{ id: 'show', heavy: 'yes' }] }, 'overrides[0].set.kinds[show].heavy'],
    [{ packet: { sizeBar: { files: 'many' } } }, 'overrides[0].set.packet.sizeBar.files'],
  ]
  for (const [set, where] of cases) {
    const r = config(sandbox(tinsel(set)), ['doctor'])
    assert.equal(r.status, 1, `doctor passed ${JSON.stringify(set)}: ${r.out}`)
    assert.ok(r.out.includes(where), `doctor did not point at ${where}: ${r.out}`)
  }
})

test('an override whose merged result misses a required field fails doctor and names the override', () => {
  // A new kind needs an agent: the station's base has no lamp kind to fill it in from.
  const set = { kinds: [{ id: 'lamp', gate: ['./scripts/check-lamp'] }] }
  const r = config(sandbox(tinsel(set)), ['doctor'])
  assert.equal(r.status, 1, r.out)
  assert.match(r.out, /overrides\[0\] would leave the profile broken: kinds\[lamp\]\.agent is required/)
  // A piece of a nested object is merged too, so a sizeBar with only files is still incomplete.
  const half = config(sandbox(tinsel({ packet: { sizeBar: { files: 4 } } })), ['doctor'])
  assert.equal(half.status, 1, half.out)
  assert.match(half.out, /overrides\[0\] would leave the profile broken: packet\.sizeBar\.lines is required/)
})

test('get kinds --json names the override that changed a kind', () => {
  const on = config(sandbox(tinsel(STRICT), 'controller'), ['get', 'kinds', '--json'])
  assert.equal(on.status, 0, on.out)
  const got = JSON.parse(on.stdout)
  assert.deepEqual(got.value, [{ id: 'show', agent: 'brigade:brigade-cook', gate: ['./scripts/check-show --strict'] }])
  assert.equal(got.from, 'override:preview.target=controller')
  // With the override switched off, the kinds are the station's own.
  const off = JSON.parse(config(sandbox(tinsel(STRICT)), ['get', 'kinds', '--json']).stdout)
  assert.deepEqual(off.value[0].gate, ['./scripts/check-show'])
  assert.notEqual(off.from, 'override:preview.target=controller')
})

test('a number setting needs a number as its default and as its chosen value', () => {
  const withNumber = (dflt) => {
    const p = tinsel(STRICT)
    p.settings.push({ name: 'preview.brightness', type: 'number', default: dflt, description: 'How bright the show plays.' })
    return p
  }
  const write = (box, value) => fs.writeFileSync(path.join(box.repo, '.brigade', 'config.local.json'),
    JSON.stringify({ stationSettings: { tinsel: { preview: { brightness: value } } } }))
  assert.equal(config(sandbox(withNumber(0.5)), ['doctor']).status, 0)
  const good = sandbox(withNumber(0.5))
  write(good, 0.8)
  assert.equal(config(good, ['doctor']).status, 0)
  const bad = config(sandbox(withNumber('bright')), ['doctor'])
  assert.equal(bad.status, 1, bad.out)
  assert.ok(bad.out.includes('settings[preview.brightness].default "bright" must be a number'), bad.out)
  const picked = sandbox(withNumber(0.5))
  write(picked, 'full')
  const r = config(picked, ['doctor'])
  assert.equal(r.status, 1, r.out)
  assert.ok(r.out.includes('stationSettings.tinsel.preview.brightness is "full", not a number'), r.out)
})
