// Tests for the placement and remote fields a plan item may carry.
//
//   E1  a plan without the new keys parses deep-equal to before (no placement or remote keys).
//   E2  placement: fleet:mac1 validates (OR12: a plan item may pin a machine).
//   E3  placement: fleet:Bad is a problem that names the item.
//   E4  remote without a run_dir is a problem.
//   E5  a remote.host that contradicts the pin is a problem.
//   E6  planRemoteFields on a sample launch record validates as remote.
//
// Each test writes throwaway files and runs the real validator on them.
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parsePlan } from '../../scripts/lib/plan.mjs'
import { planRemoteFields } from '../../scripts/lib/remote-run.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-placement-'))
  scratch.push(dir)
  fs.mkdirSync(path.join(dir, '.brigade', 'dishes', 'sample', 'reports'), { recursive: true })
  return dir
}

function run(dir, file) {
  const env = { ...process.env, BRIGADE_PROJECT_DIR: dir, BRIGADE_HOME: dir }
  delete env.CLAUDE_PROJECT_DIR
  const r = spawnSync(process.execPath, [VALIDATE, file], { cwd: dir, env, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

function planText(itemExtra, status = 'todo') {
  return ['---', 'doc: plan', 'schema: 1', 'source: local', 'ticket: ACME-3', 'role: planner', 'model: opus',
    'created: 2026-12-01T00:00:00Z', 'items:',
    `  - { slug: train, status: ${status}, depends_on: [], heavy: false, files: [configs/small.json], attempts: []${itemExtra} }`,
    '---', '', '## Dish', 'Fixture.', '', '## Packet: train', 'Run the training job.', ''].join('\n')
}

function validate(itemExtra, status) {
  const dir = repo()
  const file = path.join(dir, '.brigade/dishes/sample/PLAN.md')
  fs.writeFileSync(file, planText(itemExtra, status))
  return run(dir, file)
}

const RUN_DIR = ', run_dir: .brigade/dishes/sample/runs/train-1'
const remoteText = (r) => `, remote: { host: ${r.host}, job_id: ${r.job_id}, request_id: ${r.request_id}, operation: ${r.operation} }`

test('E1: a plan without the new keys parses as before', () => {
  const item = parsePlan(planText('')).items[0]
  assert.deepEqual(Object.keys(item), ['slug', 'status', 'depends_on', 'files', 'heavy', 'contract', 'attempts'])
  assert.equal('placement' in item, false)
  assert.equal('remote' in item, false)
  const r = validate('')
  assert.equal(r.code, 0, r.out)
})

test('E2: placement fleet:mac1 validates (OR12)', () => {
  const r = validate(', placement: fleet:mac1')
  assert.equal(r.code, 0, r.out)
  assert.equal(parsePlan(planText(', placement: fleet:mac1')).items[0].placement, 'fleet:mac1')
  for (const mode of ['local', 'prefer-fleet', 'fleet']) assert.equal(validate(', placement: ' + mode).code, 0, mode)
})

test('E3: placement fleet:Bad is a problem naming the item', () => {
  const r = validate(', placement: fleet:Bad')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /item 'train' placement fleet:Bad does not name a machine/)
  assert.match(validate(', placement: sideways').out, /item 'train' placement sideways is not one of/)
})

test('E4: remote without a run_dir is a problem', () => {
  const remote = remoteText({ host: 'mac1', job_id: 'j1', request_id: 'req-1', operation: 'job' })
  const r = validate(remote, 'running')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /item 'train' has remote but no run_dir/)
  assert.equal(validate(remote + RUN_DIR, 'running').code, 0)
  assert.match(validate(remote + RUN_DIR, 'todo').out, /has remote but is not running/)
  assert.match(validate(', remote: { host: mac1 }' + RUN_DIR, 'running').out, /remote needs job_id/)
  assert.match(validate(remoteText({ host: 'mac1', job_id: 'j1', request_id: 'r', operation: 'dance' }) + RUN_DIR, 'running').out,
    /remote\.operation must be one of cook, job, verify/)
})

test('E5: a remote.host that contradicts the pin is a problem', () => {
  const remote = remoteText({ host: 'linux1', job_id: 'j1', request_id: 'req-1', operation: 'job' })
  const r = validate(', placement: fleet:mac1' + remote + RUN_DIR, 'running')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /remote\.host linux1 contradicts placement fleet:mac1/)
  assert.equal(validate(', placement: fleet:linux1' + remote + RUN_DIR, 'running').code, 0)
  assert.equal(validate(', placement: prefer-fleet' + remote + RUN_DIR, 'running').code, 0)
})

test('E6: planRemoteFields on a launch record validates as remote', () => {
  const fields = planRemoteFields({ host: 'gpu1', jobId: 'job-9', requestId: 'req-9', operation: 'verify' })
  assert.deepEqual(Object.keys(fields), ['host', 'job_id', 'request_id', 'operation'])
  const r = validate(remoteText(fields) + RUN_DIR, 'running')
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(parsePlan(planText(remoteText(fields) + RUN_DIR, 'running')).items[0].remote, fields)
})

test('R11: a remote.request_id that could not come from a launch is a problem', () => {
  const bad = remoteText({ host: 'mac1', job_id: 'j1', request_id: 'bad id', operation: 'job' })
  const r = validate(bad + RUN_DIR, 'running')
  assert.notEqual(r.code, 0)
  assert.match(r.out, /item 'train' remote\.request_id bad id is not a valid request id/)
  const good = remoteText({ host: 'mac1', job_id: 'j1', request_id: 'req-1.a:b/c', operation: 'job' })
  assert.equal(validate(good + RUN_DIR, 'running').code, 0)
})

test('R16: a remote.job_id that is blank or not a string is a problem', () => {
  const blank = remoteText({ host: 'mac1', job_id: '"   "', request_id: 'req-1', operation: 'job' })
  const r1 = validate(blank + RUN_DIR, 'running')
  assert.equal(r1.code, 1)
  assert.match(r1.out, /item 'train' remote\.job_id must be a non-blank string/)
  // the plan reader turns a bare 5 into the string "5" and a list into an empty value, so the list is
  // refused as missing and the number is a valid string id
  const num = remoteText({ host: 'mac1', job_id: '[5]', request_id: 'req-1', operation: 'job' })
  const r2 = validate(num + RUN_DIR, 'running')
  assert.equal(r2.code, 1)
  assert.match(r2.out, /item 'train' remote needs job_id/)
  assert.equal(validate(remoteText({ host: 'mac1', job_id: '5', request_id: 'req-1', operation: 'job' }) + RUN_DIR, 'running').code, 0)
  const good = remoteText({ host: 'mac1', job_id: 'j1', request_id: 'req-1', operation: 'job' })
  assert.equal(validate(good + RUN_DIR, 'running').code, 0)
})
