// Tests for scripts/lib/fleet.mjs: placement values, `requires` objects and fleet inventories.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parsePlacement, requiresProblems, inventoryProblems } from '../../scripts/lib/fleet.mjs'

const fixture = () => JSON.parse(readFileSync(
  fileURLToPath(new URL('../fixtures/fleet/inventory.json', import.meta.url)), 'utf8'))

test('E1 parsePlacement accepts exactly the four forms', () => {
  assert.deepEqual(parsePlacement('local'), { mode: 'local', host: null })
  assert.deepEqual(parsePlacement('prefer-fleet'), { mode: 'prefer-fleet', host: null })
  assert.deepEqual(parsePlacement('fleet'), { mode: 'fleet', host: null })
  assert.deepEqual(parsePlacement('fleet:mac1'), { mode: 'fleet', host: 'mac1' })
  for (const bad of ['', 'remote', 'Local', 'fleet:', 'fleet:Mac1', 'fleet:../x', 'fleet:a b', 'fleet:-x', 7, null, undefined, {}]) {
    assert.ok(parsePlacement(bad).error, `expected error for ${String(bad)}`)
  }
})

test('E2 allowPin false rejects fleet:<name>', () => {
  assert.ok(parsePlacement('fleet:mac1', { allowPin: false }).error)
  assert.deepEqual(parsePlacement('fleet', { allowPin: false }), { mode: 'fleet', host: null })
})

test('E3 requiresProblems: empty is valid, each bad field adds one problem', () => {
  assert.deepEqual(requiresProblems(undefined), [])
  assert.deepEqual(requiresProblems({}), [])
  const good = { executionOS: ['linux'], agent: 'claude', account: 'default', tools: ['git'], labels: ['gpu'],
    cpu: 2, ramGiB: 4, scratchGiB: 10, wallMinutes: 30, display: true,
    gpu: { backend: 'cuda', count: 1, minFreeVramMiB: 4096 } }
  assert.deepEqual(requiresProblems(good), [])
  const bad = { executionOS: ['beos'], agent: 'gemini', account: '', tools: [''], labels: 'x', cpu: 0,
    ramGiB: -1, scratchGiB: 'big', wallMinutes: 1.5, display: false, gpu: { backend: 'rocm', count: 1 } }
  for (const [k, v] of Object.entries(bad)) {
    const p = requiresProblems({ [k]: v })
    assert.equal(p.length, 1, `${k}: ${p.join('; ')}`)
    assert.ok(p[0].startsWith(`requires.${k}`))
  }
  assert.deepEqual(requiresProblems({ colour: 'red' }), ['requires.colour is not a known field'])
  assert.deepEqual(requiresProblems({ gpu: { backend: 'cuda', count: 1, vram: 3 } }, 'item'),
    ['item.gpu.vram is not a known field'])
})

test('hostile requires inputs are rejected', () => {
  assert.equal(requiresProblems({ gpu: { backend: 'cuda', count: 0 } }).length, 1)
  assert.equal(requiresProblems({ executionOS: [] }).length, 1)
  assert.equal(requiresProblems('linux').length, 1)
  assert.equal(requiresProblems(null).length, 1)
})

test('E4 the fixture inventory is valid', () => {
  assert.deepEqual(inventoryProblems(fixture()), [])
})

test('E5 a machine allowAgents entry missing from defaults is a problem', () => {
  const inv = fixture()
  inv.defaults.allowAgents = ['claude']
  inv.machines.mac1.allowAgents = ['claude', 'codex']
  const p = inventoryProblems(inv)
  assert.equal(p.length, 1)
  assert.match(p[0], /^fleet\.machines\[mac1\]\.allowAgents codex .*narrows only/)
  const r = fixture()
  r.machines.linux1.allowRepos = ['acme/other']
  assert.match(inventoryProblems(r)[0], /allowRepos acme\/other .*narrows only/)
})

test('E6 runner wsl2 on a linux host is a problem', () => {
  const inv = fixture()
  inv.machines.linux1.environment.runner = 'wsl2'
  const p = inventoryProblems(inv)
  assert.equal(p.length, 1)
  assert.match(p[0], /^fleet\.machines\[linux1\]\.environment\.runner wsl2 requires hostOS windows/)
})

test('OR20 hand-typed hardware facts are unknown fields', () => {
  const a = fixture()
  a.machines.mac1.cores = 12
  assert.deepEqual(inventoryProblems(a), ['fleet.machines[mac1].cores is not a known field'])
  const b = fixture()
  b.machines.gpu1.gpus[0].vramMiB = 12288
  assert.deepEqual(inventoryProblems(b), ['fleet.machines[gpu1].gpus[0].vramMiB is not a known field'])
  for (const k of ['ramTotalGiB', 'gpuModel']) {
    const c = fixture()
    c.machines.linux1[k] = 1
    assert.deepEqual(inventoryProblems(c), [`fleet.machines[linux1].${k} is not a known field`])
  }
})

test('inventory shape: required fields, closed levels, no pinned default', () => {
  assert.ok(inventoryProblems(null).length)
  assert.ok(inventoryProblems({ version: 1, machines: {} }).length)
  assert.ok(inventoryProblems({ version: 2, machines: { a: { ssh: 'a', environment: { hostOS: 'linux', runner: 'native' } } } }).length)
  const inv = fixture()
  inv.defaults.placement = 'fleet:mac1'
  assert.equal(inventoryProblems(inv).length, 1)
  const open = fixture()
  open.extra = {}
  open.defaults.open = true
  assert.equal(inventoryProblems(open).length, 2)
  const noEnv = fixture()
  delete noEnv.machines.linux1.environment
  delete noEnv.machines.linux1.ssh
  assert.equal(inventoryProblems(noEnv).length, 2)
  const gm = fixture()
  gm.machines.gpu1.gpus[0].mode = 'shared'
  assert.equal(inventoryProblems(gm).length, 1)
  const badName = fixture()
  badName.machines.Mac1 = badName.machines.mac1
  assert.equal(inventoryProblems(badName).length, 1)
})

test('R5 a non-list default with a narrowing machine returns problems and does not throw', () => {
  for (const [k, narrow] of [['allowRepos', ['acme/web']], ['allowAgents', ['claude']]]) {
    const inv = fixture()
    inv.defaults[k] = 42
    inv.machines.mac1[k] = narrow
    let p
    assert.doesNotThrow(() => { p = inventoryProblems(inv) })
    assert.equal(p.length, 1)
    assert.match(p[0], new RegExp(`^fleet\\.defaults\\.${k} must be a list`))
  }
})
