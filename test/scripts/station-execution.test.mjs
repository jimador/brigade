// A station kind may say where each operation runs (execution) and a station resource may bind
// to a worker resource (workerResource). These tests build throwaway repos with a lab station
// and check what doctor makes of them. Each guarantee clause is named in its test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CONFIG = path.join(root, 'scripts', 'brigade-config')
const PROXY = 'brigade:brigade-proxy'

// A fresh git repo whose team station file lab holds the given fields. The default kind is a
// plain cook kind; kind and station override it.
function labRepo(t, { kind = {}, station = {}, base = {} } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-station-exec-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  spawnSync('git', ['init', '-q'], { cwd: dir })
  const body = { kinds: [{ id: 'experiment', agent: 'brigade:lab-cook', ...kind }], ...station }
  fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify({ station: 'lab', ...base }, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, 'brigade.config-lab.json'), JSON.stringify(body, null, 2) + '\n')
  return dir
}

function doctor(dir) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('BRIGADE_') || key === 'CLAUDE_PROJECT_DIR' || key === 'CODEX_PROJECT_DIR') delete env[key]
  }
  Object.assign(env, { BRIGADE_PROJECT_DIR: dir, HOME: path.join(dir, 'home'), BRIGADE_HOME: path.join(dir, 'home', '.brigade') })
  const r = spawnSync(process.execPath, [CONFIG, 'doctor', '--json'], { cwd: dir, env, encoding: 'utf8' })
  let problems
  try {
    problems = JSON.parse(r.stdout).problems.map((p) => p.problem)
  } catch {
    return { status: r.status, text: r.stdout + r.stderr, problems: [] }
  }
  return { status: r.status, text: problems.join('\n'), problems }
}

test('E1 / OR12: a station file cannot pin a machine, and the problem names the kind', (t) => {
  const r = doctor(labRepo(t, { kind: { execution: { cook: { placement: 'fleet:mac1' } } } }))
  assert.notEqual(r.status, 0)
  assert.match(r.text, /kinds\[experiment\]\.execution\.cook\.placement .*fleet:mac1/)
})

test('E2: a bad requires reports the fleet module problem under the kind and operation', (t) => {
  const r = doctor(labRepo(t, { kind: { execution: { verify: { requires: { executionOS: ['plan9'], bogus: 1 } } } } }))
  assert.notEqual(r.status, 0)
  assert.match(r.text, /kinds\[experiment\]\.execution\.verify\.requires\.executionOS must be a non-empty list/)
  assert.match(r.text, /kinds\[experiment\]\.execution\.verify\.requires\.bogus is not a known field/)
})

test('E3 / OR15: placement fleet with an agentSpec is a problem, prefer-fleet is not', (t) => {
  const spec = { description: 'Runs one lab experiment.', prompt: 'agents/lab-cook.md' }
  const make = (placement) => {
    const dir = labRepo(t, { kind: { agentSpec: spec, execution: { cook: { placement } } } })
    fs.mkdirSync(path.join(dir, 'agents'))
    fs.writeFileSync(path.join(dir, 'agents', 'lab-cook.md'), 'You run one lab experiment.\n')
    return doctor(dir)
  }
  const bad = make('fleet')
  assert.match(bad.text, /kinds\[experiment\]\.execution\.cook\.placement is fleet, but a kind with an agentSpec/)
  const ok = make('prefer-fleet')
  assert.equal(ok.status, 0, ok.text)
})

test('E4 / OR18: workerResource on a budget resource is a problem', (t) => {
  const r = doctor(labRepo(t, { station: { resources: [{ name: 'spend', kind: 'budget', limit: 5, workerResource: { resource: 'gpu' } }] } }))
  assert.match(r.text, /resources\[spend\]\.workerResource is not allowed on a budget/)
})

test('E5 / OR18: host-mutex on a capacity resource is a problem, and a gpu on a mutex too', (t) => {
  const r = doctor(labRepo(t, { station: { resources: [
    { name: 'slots', kind: 'capacity', limit: 2, workerResource: { resource: 'host-mutex' } },
    { name: 'card', kind: 'mutex', workerResource: { resource: 'gpu' } },
  ] } }))
  assert.match(r.text, /resources\[slots\]\.workerResource\.resource host-mutex binds only a mutex/)
  assert.match(r.text, /resources\[card\]\.workerResource\.resource gpu binds only a capacity/)
  const good = doctor(labRepo(t, { station: { resources: [
    { name: 'lock', kind: 'mutex', workerResource: { resource: 'host-mutex' } },
    { name: 'vram', kind: 'capacity', limit: 24, workerResource: { resource: 'vram', factor: 1.5 } },
  ] } }))
  assert.equal(good.status, 0, good.text)
})

test('E6 / OR14: a resource named gpu with no workerResource validates and is never inferred', (t) => {
  const r = doctor(labRepo(t, { station: { resources: [{ name: 'gpu', kind: 'capacity', limit: 1 }] } }))
  assert.equal(r.status, 0, r.text)
})

test('OR1: execution is closed, so inspect and proxy are unknown fields', (t) => {
  const r = doctor(labRepo(t, { kind: { execution: { inspect: {}, proxy: {} } } }))
  assert.match(r.text, /kinds\[experiment\]\.execution\.inspect is not a known field/)
  assert.match(r.text, /kinds\[experiment\]\.execution\.proxy is not a known field/)
})

test('job needs a proxy kind and cook refuses one; a station proxy needs models.proxy', (t) => {
  const job = { job: { placement: 'prefer-fleet' } }
  assert.match(doctor(labRepo(t, { kind: { execution: job } })).text, /execution\.job needs a proxy agent/)
  assert.equal(doctor(labRepo(t, { kind: { agent: PROXY, execution: job } })).status, 0)
  assert.match(doctor(labRepo(t, { kind: { agent: PROXY, execution: { cook: { placement: 'local' } } } })).text, /execution\.cook is not allowed on a proxy kind/)
  // A station's own proxy agent counts only once models.proxy names it.
  const own = { agent: 'brigade:lab-proxy', execution: job }
  assert.match(doctor(labRepo(t, { kind: own })).text, /execution\.job needs a proxy agent/)
  const named = doctor(labRepo(t, { kind: own, base: { models: { proxy: 'brigade:lab-proxy' } } }))
  assert.doesNotMatch(named.text, /execution\.job/)
})

test('R10: a customized models.proxy still leaves the shipped proxy names as job runners', (t) => {
  const job = { job: { placement: 'prefer-fleet' } }
  const r = doctor(labRepo(t, { kind: { agent: PROXY, execution: job }, base: { models: { proxy: 'brigade:lab-proxy' } } }))
  assert.doesNotMatch(r.text, /execution\.job/)
  assert.equal(r.status, 0)
})

test('R10: doctor judges job or cook from the first rung, as execute does', (t) => {
  const job = { job: { placement: 'prefer-fleet' } }
  // A plain kind starts on agent, so a proxy only in heavyAgent does not make it a job kind.
  const plain = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', heavyAgent: PROXY, execution: job } }))
  assert.match(plain.text, /execution\.job needs a proxy agent/)
  // A heavy kind starts on heavyAgent, so a proxy there makes it a job kind.
  const heavy = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', heavyAgent: PROXY, heavy: true, execution: job } }))
  assert.doesNotMatch(heavy.text, /execution\.job/)
  // A cook block on a plain kind whose only proxy is the heavy rung is fine.
  const cook = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', heavyAgent: PROXY, execution: { cook: { placement: 'local' } } } }))
  assert.doesNotMatch(cook.text, /execution\.cook is not allowed/)
})

test('R15: a kind whose ladder starts on a proxy takes a job block and refuses a cook block', (t) => {
  const job = { job: { placement: 'local' } }
  const ok = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', ladder: [PROXY, 'brigade:lab-cook'], execution: job } }))
  assert.equal(ok.status, 0, ok.text)
  const cook = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', ladder: [PROXY], execution: { cook: { placement: 'local' } } } }))
  assert.match(cook.text, /execution\.cook is not allowed on a proxy kind/)
})

test('R15: a heavy kind with a proxy agent and no heavyAgent starts on the heavy cook, not the proxy', (t) => {
  const job = { job: { placement: 'local' } }
  const r = doctor(labRepo(t, { kind: { agent: PROXY, heavy: true, execution: job } }))
  assert.match(r.text, /execution\.job needs a proxy agent/)
  const withProxy = doctor(labRepo(t, { kind: { agent: 'brigade:lab-cook', heavy: true, heavyAgent: PROXY, execution: job } }))
  assert.equal(withProxy.status, 0, withProxy.text)
})
