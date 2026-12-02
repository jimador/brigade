// Pins for the stations the plugin ships beyond java and python: the typescript and kotlin
// language stations, the home and lights text stations, the `overrides` field in
// `brigade-config stations --json`, and the rule that the /config menu's default station never
// beats a station the repo config names. Each test runs the real brigade-config against a
// throwaway repo and home folder.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { validateConfig } from '../../scripts/lib/config-schema.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const readJson = (rel) => JSON.parse(read(rel))
const EM_DASH = String.fromCharCode(0x2014)
const ROADMAP_ID = /\b[EFRST]-\d+\b/

// A throwaway repo and home, with no station picked by the caller's shell.
function sandbox(extra = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stations-content-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(path.join(repo, '.brigade'), { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  const env = { ...process.env, BRIGADE_PROJECT_DIR: repo, BRIGADE_HOME: home }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
  return { repo, home, env: { ...env, ...extra } }
}

function config(box, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [CONFIG, ...args], { encoding: 'utf8', env: { ...box.env, ...extraEnv }, cwd: box.repo })
  return { status: r.status, out: r.stdout + r.stderr, json: () => JSON.parse(r.stdout) }
}

const matches = (station, id, command) =>
  station.evidence.kinds.find((k) => k.id === id).patterns.some((p) => new RegExp(p).test(command))

test('the typescript and kotlin stations only add to code and verify with their toolchains', () => {
  for (const name of ['typescript', 'kotlin']) {
    const s = readJson(`config/config-${name}.json`)
    for (const key of ['station', 'kinds', 'tier', 'models', 'maxParallel']) assert.ok(!(key in s), `${name} must not set ${key}`)
    assert.ok(Array.isArray(s.gate) && s.gate.length > 0, `${name} gate`)
    assert.ok(s.prompts.cook.append.length > 0 && s.prompts.cookHeavy.append.length > 0, `${name} cook guidance`)
    const guidance = read(`config/config-${name}.md`)
    assert.ok(guidance.startsWith('# '), `${name} guidance file`)
    assert.doesNotMatch(guidance, ROADMAP_ID)
    assert.ok(!guidance.includes(EM_DASH), `${name} guidance has an em dash`)
  }
  const ts = readJson('config/config-typescript.json')
  assert.deepEqual(ts.gate, [
    'if [ -f bun.lock ] || [ -f bun.lockb ]; then bunx tsc --noEmit; else npx tsc --noEmit; fi',
    'if [ -f bun.lock ] || [ -f bun.lockb ]; then bun run test; else npm test; fi',
  ])
  assert.deepEqual(ts.evidence.kinds.map((k) => k.id), ['tsc', 'tests'])
  for (const cmd of ['npx tsc --noEmit', 'bunx tsc --noEmit']) assert.ok(matches(ts, 'tsc', cmd), cmd)
  for (const cmd of ['npm test', 'bun run test', 'bun test src/a.test.ts', 'npx vitest run', 'npx jest']) assert.ok(matches(ts, 'tests', cmd), cmd)
  assert.ok(!matches(ts, 'tests', 'npx tsc --noEmit'))
  assert.ok(!matches(ts, 'tsc', 'npm test'))

  const kt = readJson('config/config-kotlin.json')
  assert.deepEqual(kt.gate, ['if [ -x ./gradlew ]; then ./gradlew build; else gradle build; fi'])
  assert.deepEqual(kt.evidence.kinds.map((k) => k.id), ['gradle', 'junit', 'detekt', 'ktlint'])
  for (const cmd of ['./gradlew build', 'gradle build']) {
    assert.ok(matches(kt, 'gradle', cmd), cmd)
    assert.ok(matches(kt, 'junit', cmd), cmd)
  }
  assert.ok(matches(kt, 'junit', "./gradlew :service:test --tests 'acme.WidgetTest'"))
  assert.ok(matches(kt, 'detekt', './gradlew detekt'))
  assert.ok(matches(kt, 'ktlint', './gradlew ktlintCheck'))
  assert.ok(!matches(kt, 'detekt', './gradlew build'))
})

test('the home and lights stations route by kind, keep their work as text, and hand off one apply step', () => {
  const box = sandbox()
  for (const [id, prefix, effects, apply] of [['home', 'H', 'reversible', './scripts/apply-home'], ['lights', 'L', 'physical', './scripts/upload-show']]) {
    const r = config(box, ['resolve', '--station', id, '--json'])
    assert.equal(r.status, 0, r.out)
    const { config: c, valid, problems } = r.json()
    assert.equal(valid, true, JSON.stringify(problems))
    assert.ok(c.kinds.length >= 3, `${id} kinds`)
    for (const k of c.kinds) {
      assert.equal(k.agent, 'brigade:brigade-cook', `${id}/${k.id} agent`)
      assert.ok(k.gate.length > 0, `${id}/${k.id} gate`)
    }
    assert.equal(c.packet.rulePrefix, prefix)
    for (const key of ['template', 'rules']) {
      assert.ok(path.isAbsolute(c.packet[key]) && fs.existsSync(c.packet[key]), `${id} packet.${key} resolves to a shipped file`)
      const text = fs.readFileSync(c.packet[key], 'utf8')
      assert.doesNotMatch(text, ROADMAP_ID)
      assert.ok(!text.includes(EM_DASH), `${id} packet.${key} has an em dash`)
    }
    assert.match(fs.readFileSync(c.packet.rules, 'utf8'), new RegExp('\\*\\*' + prefix + '1 '))
    assert.equal(c.handoff.apply.effects, effects)
    assert.equal(c.handoff.apply.command, apply)
    assert.equal(c.handoff.apply.dryRun, apply + ' --dry-run')
    assert.ok(c.handoff.review.length > 0)
    // Text in git: no store, no leases.
    assert.ok(!('storage' in c) && !('resources' in c), `${id} needs no store and no leases`)
    const guidance = read(`config/config-${id}.md`)
    assert.doesNotMatch(guidance, ROADMAP_ID)
    assert.ok(!guidance.includes(EM_DASH), `${id} guidance has an em dash`)
    assert.equal(config(box, ['doctor', '--station', id]).status, 0)
  }
  const lights = config(box, ['resolve', '--station', 'lights', '--json']).json().config
  const kind = (id) => lights.kinds.find((k) => k.id === id)
  assert.equal(kind('wiring').heavy, true)
  assert.ok(kind('show').triggers.includes('changes timing across more than one controller'))
  assert.deepEqual(kind('show').gate, ['./scripts/check-show'])
  assert.equal(lights.stationSettings.lights.preview.target, 'simulator')
})

test('the lights preview setting switches the show gate to strict only when it names the controller', () => {
  const box = sandbox()
  fs.writeFileSync(path.join(box.repo, '.brigade', 'config.local.json'), JSON.stringify({ stationSettings: { lights: { preview: { target: 'controller' } } } }))
  const r = config(box, ['get', 'kinds', '--station', 'lights', '--json'])
  assert.equal(r.status, 0, r.out)
  const kinds = r.json().value
  assert.deepEqual(kinds.find((k) => k.id === 'show').gate, ['./scripts/check-show --strict'])
  assert.deepEqual(kinds.find((k) => k.id === 'schedule').gate, ['./scripts/check-show'])
  assert.equal(config(box, ['doctor', '--station', 'lights']).status, 0)
  fs.writeFileSync(path.join(box.repo, '.brigade', 'config.local.json'), JSON.stringify({ stationSettings: { lights: { preview: { target: 'stage' } } } }))
  const bad = config(box, ['doctor', '--station', 'lights'])
  assert.notEqual(bad.status, 0)
  assert.match(bad.out, /preview\.target is "stage", not one of simulator, controller/)
})

test('stations --json lists the keys each station file sets, additively and matching its schema', () => {
  const box = sandbox()
  fs.writeFileSync(path.join(box.repo, 'brigade.config-java.json'), JSON.stringify({ $schema: 'x', maxParallel: 2, gate: ['true'] }))
  fs.writeFileSync(path.join(box.repo, 'brigade.config-broken.json'), '{ not json')
  const r = config(box, ['stations', '--json'])
  assert.equal(r.status, 0, r.out)
  const out = r.json()
  const byId = Object.fromEntries(out.stations.map((s) => [s.id, s]))
  for (const id of ['java', 'python', 'typescript', 'kotlin']) {
    const keys = byId[id].overrides[`defaults:${id}`]
    assert.ok(keys.includes('evidence') && keys.includes('gate'), `${id}: ${keys}`)
    assert.deepEqual(keys, [...keys].sort(), `${id} keys are sorted`)
  }
  assert.deepEqual(byId.code.overrides, { 'defaults:code': [] })
  // One entry per file, keyed by its source; $schema is not a setting.
  assert.deepEqual(byId.java.overrides['team:java'], ['gate', 'maxParallel'])
  assert.deepEqual(Object.keys(byId.java.overrides), byId.java.files.map((f) => f.source))
  // An unreadable file still lists, with no keys.
  assert.deepEqual(byId.broken.overrides, { 'team:broken': [] })
  // Additive: every field the output always had is still there, in the same order, and
  // overrides comes after them.
  for (const s of out.stations) assert.deepEqual(Object.keys(s), ['id', 'active', 'files', 'guidance', 'kinds', 'hasGuidance', 'overrides'])
  assert.deepEqual(Object.keys(out), ['active', 'stations'])
  const schema = readJson('schemas/brigade-stations.schema.json')
  assert.deepEqual(validateConfig(schema, out), [])
  assert.ok(!schema.properties.stations.items.required.includes('overrides'), 'overrides stays optional in the published shape')
  assert.match(read('types/config.d.ts'), /overrides\?: Record<string, string\[\]>/)
})

test('the /config menu default never beats a station the repo config names', () => {
  const box = sandbox()
  fs.writeFileSync(path.join(box.repo, '.brigade', 'config.md'), '# Brigade config\n\n## Repo\n\n- station: lights\n')
  const pick = (value) => config(box, ['get', 'station', '--json'], value === undefined ? {} : { BRIGADE_USER_STATION: value }).json()
  assert.deepEqual(pick('code'), { key: 'station', value: 'lights', from: 'config.md' })
  assert.deepEqual(pick(undefined), { key: 'station', value: 'lights', from: 'config.md' })
  // A real pick in the menu still counts.
  assert.deepEqual(pick('home'), { key: 'station', value: 'home', from: 'userConfig' })
  // With nothing in the repo, the menu's code and no menu at all resolve the same way.
  const bare = sandbox()
  const r = config(bare, ['get', 'station', '--json'], { BRIGADE_USER_STATION: 'code' }).json()
  assert.equal(r.value, 'code')
  assert.equal(config(bare, ['resolve', '--json'], { BRIGADE_USER_STATION: 'code' }).out, config(bare, ['resolve', '--json']).out)
})
