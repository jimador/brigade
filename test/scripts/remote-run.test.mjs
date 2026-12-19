// Tests for scripts/lib/remote-run.mjs: the launch record, the run state table, which budget
// hold command each move needs, the request's resources and how a checked cook manifest becomes
// a cook result. The thin end-to-end tests point the real brigade-coord at a throwaway project
// and drive a hold through the moves the table names.
// Run with `node --test test/scripts/remote-run.test.mjs`.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  RUN_STATES, launchRecordProblems, remoteEligible, nextRunState, holdActions, pendingHoldAction, requestResources,
  cookResultFrom, planRemoteFields,
} from '../../scripts/lib/remote-run.mjs'
import { requestIdFor, baseRefFor, parseSubmit } from '../../scripts/lib/agentq-request.mjs'
import { admissionOf, COOK_OUTCOMES, RUN_OUTCOMES } from '../../scripts/lib/agentq-result.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const COORD = path.join(ROOT, 'scripts', 'brigade-coord')
const fixtureText = (name) => fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'agentq', name), 'utf8')
const fixture = (name) => {
  const body = JSON.parse(fixtureText(name))
  delete body._note
  return body
}

const EVENTS = ['submitted', 'admitted', 'refused', 'finished', 'imported', 'lost', 'failed', 'never-started']
// The table from the packet, written out by hand so the test does not read it back from the code.
const ALLOWED = {
  launching: { submitted: 'submitted', failed: 'failed', lost: 'unknown' },
  submitted: { admitted: 'admitted', refused: 'refused', failed: 'failed', lost: 'unknown', 'never-started': 'failed' },
  admitted: { finished: 'finished', failed: 'failed', lost: 'unknown' },
  finished: { imported: 'imported', lost: 'unknown' },
  unknown: { admitted: 'admitted', finished: 'finished', lost: 'unknown', 'never-started': 'failed' },
  imported: {},
  refused: {},
  failed: {},
}

const record = (extra = {}) => ({
  requestId: requestIdFor({ dish: 'demo', item: 'widget', operation: 'cook', rung: 1, stamp: '20261219T155136Z' }),
  operation: 'cook',
  host: 'mac1',
  jobId: '20261219-095816-3298',
  baseRef: baseRefFor({ delivery: 'demo', item: 'widget', rung: 1 }),
  baseCommit: 'dc17e7ac7394e1796370edc35ffc28d87452cfc7',
  payloadSha256: 'a'.repeat(64),
  rung: 1,
  holds: [{ lease: 'credits', amount: 4 }],
  runDir: '/path/to/repo/.brigade/dishes/demo/runs/widget-20261219T155136Z-a1',
  launchedAt: '2026-12-19T15:51:36Z',
  runState: 'admitted',
  ...extra,
})

test('RUN_STATES lists the eight states in order', () => {
  assert.deepEqual(RUN_STATES, ['launching', 'submitted', 'admitted', 'finished', 'imported', 'refused', 'failed',
    'unknown'])
})

test('every allowed move gives the state the table names', () => {
  for (const [state, moves] of Object.entries(ALLOWED)) {
    for (const [event, next] of Object.entries(moves)) assert.equal(nextRunState(state, event), next, `${state} ${event}`)
  }
})

test('E1: every forbidden move throws', () => {
  let forbidden = 0
  for (const state of RUN_STATES) {
    for (const event of EVENTS) {
      if (ALLOWED[state][event] !== undefined) continue
      forbidden += 1
      assert.throws(() => nextRunState(state, event), /cannot move/, `${state} ${event}`)
    }
    for (const to of RUN_STATES) {
      if (Object.values(ALLOWED[state]).includes(to)) continue
      assert.throws(() => holdActions(state, to), /cannot move/, `${state} -> ${to}`)
    }
  }
  assert.ok(forbidden > 30)
  // Terminal states have no way out at all, and unknown names are refused.
  for (const state of ['imported', 'refused', 'failed']) assert.throws(() => nextRunState(state, 'lost'), /terminal/)
  assert.throws(() => nextRunState('queued', 'admitted'), /unknown run state/)
  assert.throws(() => nextRunState('submitted', 'queued'), /cannot move/)
  assert.throws(() => nextRunState('submitted', 'finished'), /cannot move/)
})

test('E2 (OR21): lost never releases a hold; unknown is never dead', () => {
  for (const state of RUN_STATES) {
    if (ALLOWED[state].lost === undefined) continue
    assert.equal(nextRunState(state, 'lost'), 'unknown')
    assert.equal(holdActions(state, 'unknown'), null, `${state} -> unknown`)
  }
  assert.throws(() => nextRunState('unknown', 'failed'), /cannot move/)
  assert.throws(() => nextRunState('unknown', 'refused'), /cannot move/)
})

test('hold actions: reserve before submit, finalize on admission, release on refusal or early failure', () => {
  assert.equal(holdActions('launching', 'submitted'), 'reserve')
  assert.equal(holdActions('submitted', 'admitted'), 'finalize')
  assert.equal(holdActions('unknown', 'admitted'), 'finalize')
  assert.equal(holdActions('unknown', 'finished'), 'finalize')
  assert.equal(holdActions('submitted', 'refused'), 'release')
  assert.equal(holdActions('submitted', 'failed'), 'release')
  assert.equal(holdActions('unknown', 'failed'), 'release')
  assert.equal(holdActions('launching', 'failed'), null)
  assert.equal(holdActions('admitted', 'failed'), null)
  assert.equal(holdActions('admitted', 'finished'), null)
  assert.equal(holdActions('finished', 'imported'), null)
})

test('E3 (OR7): remoteEligible is false for rung 2 and for heavy items', () => {
  assert.equal(remoteEligible({ rung: 1, heavy: false }), true)
  assert.equal(remoteEligible({ rung: 1 }), true)
  assert.equal(remoteEligible({ rung: 2, heavy: false }), false)
  assert.equal(remoteEligible({ rung: 3, heavy: false }), false)
  assert.equal(remoteEligible({ rung: 1, heavy: true }), false)
  assert.equal(remoteEligible({ rung: '1', heavy: false }), false)
  assert.equal(remoteEligible(), false)
})

test('E4: failed and completed manifests give no cook result', () => {
  const facts = { numstat: '', summary: 'x', blockedReason: 'y' }
  assert.equal(cookResultFrom(fixture('manifest-failed.json'), facts), null)
  assert.equal(cookResultFrom(fixture('manifest-completed.json'), facts), null)
  assert.equal(cookResultFrom(fixture('manifest-completed-retained.json'), facts), null)
  for (const outcome of [...RUN_OUTCOMES, 'refused', undefined]) {
    assert.equal(cookResultFrom({ ...fixture('manifest-changes.json'), outcome }, { numstat: '1\t0\ta.txt' }), null)
  }
  assert.equal(cookResultFrom(null, facts), null)
})

test('cook outcomes map to done and blocked, with files from numstat only', () => {
  assert.deepEqual(COOK_OUTCOMES.filter((o) => o !== 'failed'), ['changes', 'no_changes', 'blocked'])
  const numstat = '1\t0\tsrc/a.js\0-\t-\timg/logo.png\0' + '0\t0\tnew name.txt\0'
  const changes = cookResultFrom(fixture('manifest-changes.json'), { numstat, summary: ' Added a. \n', filesChanged: ['lie'] })
  assert.deepEqual(changes, { status: 'done', filesChanged: ['src/a.js', 'img/logo.png', 'new name.txt'],
    summary: 'Added a.', blockedReason: '' })
  assert.deepEqual(cookResultFrom(fixture('manifest-no_changes.json'), { numstat: '', summary: 'Nothing to do.' }),
    { status: 'done', filesChanged: [], summary: 'Nothing to do.', blockedReason: '' })
  assert.deepEqual(cookResultFrom(fixture('manifest-blocked.json'), { summary: 's', blockedReason: 'needs a key' }),
    { status: 'blocked', filesChanged: [], summary: 's', blockedReason: 'needs a key' })
  // A patch that disagrees with the outcome is a failed check, not a result.
  assert.equal(cookResultFrom(fixture('manifest-changes.json'), { numstat: '' }), null)
  assert.equal(cookResultFrom(fixture('manifest-no_changes.json'), { numstat: '1\t0\ta.txt\n' }), null)
  assert.equal(cookResultFrom(fixture('manifest-changes.json'), { numstat: 'garbage' }), null)
})

test('R8: NUL-separated numstat keeps a newline inside a path and cannot be spoofed by one', () => {
  const changes = fixture('manifest-changes.json')
  const files = (numstat) => cookResultFrom(changes, { numstat })?.filesChanged ?? null
  assert.deepEqual(files('1\t0\ta\nb.txt\0'), ['a\nb.txt'])
  assert.deepEqual(files('1\t0\ta\nb.txt\0' + '2\t1\tsrc/c.js\0'), ['a\nb.txt', 'src/c.js'])
  // A crafted name that looks like a second record stays one path.
  const crafted = files('1\t0\tx\n1\t0\t.github/y\0')
  assert.deepEqual(crafted, ['x\n1\t0\t.github/y'])
  assert.ok(!crafted.includes('.github/y'))
  // Text with no NUL is split on newlines, and a list is taken as already split.
  assert.deepEqual(files('1\t0\ta.txt\n2\t0\tb.txt\n'), ['a.txt', 'b.txt'])
  assert.deepEqual(files(['1\t0\ta\nb.txt', '2\t1\tsrc/c.js']), ['a\nb.txt', 'src/c.js'])
  assert.equal(files(['1\t0\ta.txt', 7]), null)
})

test('L1: planRemoteFields equals the record\'s four fields', () => {
  const r = record()
  assert.deepEqual(planRemoteFields(r), { host: r.host, job_id: r.jobId, request_id: r.requestId, operation: r.operation })
  assert.deepEqual(planRemoteFields(record({ jobId: null, runState: 'launching' })),
    { host: 'mac1', job_id: null, request_id: r.requestId, operation: 'cook' })
})

test('launchRecordProblems accepts a good record and names each bad field', () => {
  assert.deepEqual(launchRecordProblems(record()), [])
  assert.deepEqual(launchRecordProblems(record({ runState: 'launching', jobId: null })), [])
  assert.deepEqual(launchRecordProblems(record({ runState: 'refused', jobId: null })), [])
  assert.deepEqual(launchRecordProblems(record({ operation: 'job', rung: 2 })), [])
  const has = (r, text) => assert.ok(launchRecordProblems(r).some((p) => p.includes(text)), `${text}: ${launchRecordProblems(r)}`)
  has('not an object', 'must be an object')
  has(record({ extra: 1 }), 'unknown launch field extra')
  has(record({ requestId: 'bad id' }), 'requestId')
  has(record({ operation: 'deploy' }), 'operation')
  has(record({ host: 'Mac1!' }), 'host')
  has(record({ baseRef: 'refs/heads/main' }), 'baseRef')
  has(record({ baseCommit: 'abc' }), 'baseCommit')
  has(record({ payloadSha256: 'A'.repeat(64) }), 'payloadSha256')
  has(record({ rung: 0 }), 'rung')
  has(record({ rung: 2 }), 'OR7')
  has(record({ holds: {} }), 'holds must be a list')
  has(record({ holds: [{ lease: 'credits', amount: 0 }] }), 'amount')
  has(record({ holds: [{ lease: 'Credits', amount: 1 }] }), 'lease')
  has(record({ holds: [{ lease: 'credits', amount: 1 }, { lease: 'credits', amount: 2 }] }), 'listed twice')
  has(record({ runDir: 'runs/widget' }), 'absolute')
  has(record({ launchedAt: 'yesterday' }), 'launchedAt')
  has(record({ runState: 'queued' }), 'runState')
  has(record({ runState: 'launching' }), 'null while launching')
  has(record({ jobId: null }), 'jobId is required once admitted')
  has(record({ jobId: '' }), 'jobId must be null')
})

test('OR21: a retried launch reuses the stored requestId; the record says whether a submit happened', () => {
  const stored = record({ runState: 'launching', jobId: null })
  const saved = JSON.parse(JSON.stringify(stored))
  // Before submit the record is launching, so the launch move is retried with the same id.
  assert.equal(saved.runState, 'launching')
  assert.equal(nextRunState(saved.runState, 'submitted'), 'submitted')
  const repeat = parseSubmit(fixtureText('submit-repeat.json'), 0)
  assert.equal(repeat.state, 'repeat')
  assert.equal(saved.requestId, stored.requestId)
  assert.deepEqual(launchRecordProblems({ ...saved, runState: 'submitted', jobId: repeat.jobId }), [])
})

test('requestResources takes one slot and adds outputs to scratch for disk', () => {
  assert.deepEqual(requestResources({}, undefined), { slots: 1 })
  assert.deepEqual(requestResources({ cpu: 4, ramGiB: 8, scratchGiB: 10, gpu: { backend: 'cuda', count: 1, minFreeVramMiB: 8000 } }),
    { slots: 1, cpu: 4, ramGiB: 8, diskGiB: 10, gpu: { count: 1, minFreeVramMiB: 8000 } })
  assert.deepEqual(requestResources({}, { scratchGiB: 10, outputsGiB: 40 }), { slots: 1, diskGiB: 50 })
  assert.deepEqual(requestResources({ scratchGiB: 5 }, { scratchGiB: 10, outputsGiB: 40 }), { slots: 1, diskGiB: 50 })
  assert.deepEqual(requestResources({ scratchGiB: 5 }, { outputsGiB: 40 }), { slots: 1, diskGiB: 45 })
})

// ---- Thin end-to-end: the real brigade-coord holds the budget through the moves (OR9). ----

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-remote-run-'))
  fs.mkdirSync(path.join(dir, '.brigade'))
  return dir
}

const envFor = (dir) => ({ ...process.env, BRIGADE_PROJECT_DIR: dir, CLAUDE_PROJECT_DIR: '', CODEX_PROJECT_DIR: '' })

function coord(dir, ...args) {
  const r = spawnSync(process.execPath, [COORD, ...args], { cwd: dir, encoding: 'utf8', env: envFor(dir) })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {}
  return { code: r.status, stderr: r.stderr, json }
}

// Runs the hold command a move needs for every hold in the record, the way a caller would.
function applyHold(dir, launch, action) {
  for (const hold of launch.holds) {
    const args = action === 'reserve'
      ? ['res-reserve', hold.lease, 'demo', '--kind', 'budget', '--amount', String(hold.amount), '--limit', '10',
          '--unit', 'usd', '--run-dir', launch.runDir]
      : [`res-${action}`, hold.lease, 'demo', '--run-dir', launch.runDir]
    const r = coord(dir, ...args)
    assert.equal(r.code, 0, `${action}: ${r.stderr}`)
  }
}

function move(dir, launch, event) {
  const to = nextRunState(launch.runState, event)
  const action = holdActions(launch.runState, to)
  if (action === 'reserve') applyHold(dir, launch, action)
  launch.runState = to
  if (action === 'finalize' || action === 'release') applyHold(dir, launch, action)
  return action
}

const budget = (dir) => coord(dir, 'res-status', 'credits', '--json').json.resources[0]

test('OR9 thin path: reserve, then the admitted move from status-running.json finalizes the hold', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  assert.deepEqual(launchRecordProblems(launch), [])

  assert.equal(move(dir, launch, 'submitted'), 'reserve')
  let b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining], [0, 4, 4, 6])

  // Lost contact in between changes nothing about the hold.
  assert.equal(move(dir, launch, 'lost'), null)
  b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used], [0, 4, 4])

  const event = admissionOf(fixture('status-running.json'))
  assert.equal(event, 'admitted')
  launch.jobId = fixture('status-running.json').id
  assert.equal(move(dir, launch, event), 'finalize')
  assert.equal(launch.runState, 'admitted')
  assert.deepEqual(launchRecordProblems(launch), [])
  b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining], [4, 0, 4, 6])
})

test('OR9 thin path: a refused submit releases the reserved hold', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  assert.equal(move(dir, launch, 'submitted'), 'reserve')
  let b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining], [0, 4, 4, 6])

  const reply = parseSubmit(fixtureText('submit-refused.json'), 3)
  assert.equal(reply.state, 'refused')
  assert.equal(move(dir, launch, reply.state), 'release')
  assert.equal(launch.runState, 'refused')
  b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining, b.holds.length], [0, 0, 0, 10, 0])
})

// Runs the move the way a careful caller does, then stops before the hold command, as if the
// controller died right after writing the new state.
function moveThenCrash(dir, launch, event) {
  const to = nextRunState(launch.runState, event)
  const action = holdActions(launch.runState, to)
  if (action === 'reserve') applyHold(dir, launch, action)
  launch.runState = to
  return action
}

const holdState = (dir) => budget(dir).holds[0]?.state ?? null

// What a resumed controller does: ask which hold command is still owed and run it.
function resume(dir, launch, options) {
  const action = pendingHoldAction(launch.runState, holdState(dir), options)
  if (action) applyHold(dir, launch, action)
  return action
}

test('R6: a job cancelled while queued releases its hold', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  assert.equal(move(dir, launch, 'submitted'), 'reserve')
  const event = admissionOf({ ...fixture('status-queued.json'), status: 'cancelled' })
  assert.equal(event, 'never-started')
  assert.equal(move(dir, launch, event), 'release')
  assert.equal(launch.runState, 'failed')
  const b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining, b.holds.length], [0, 0, 0, 10, 0])
})

test('R6: a job that failed while queued after lost contact releases its hold', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  move(dir, launch, 'submitted')
  assert.equal(move(dir, launch, 'lost'), null)
  const event = admissionOf({ ...fixture('status-queued.json'), status: 'failed' })
  assert.equal(move(dir, launch, event), 'release')
  assert.equal(launch.runState, 'failed')
  assert.deepEqual([budget(dir).drawn, budget(dir).used, budget(dir).remaining], [0, 0, 10])
})

test('R6: a job that finished after it started finalizes its hold', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  move(dir, launch, 'submitted')
  move(dir, launch, 'lost')
  const event = admissionOf({ ...fixture('status-running.json'), status: 'done' })
  assert.equal(event, 'finished')
  launch.jobId = fixture('status-running.json').id
  assert.equal(move(dir, launch, event), 'finalize')
  const b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.used, b.remaining], [4, 0, 4, 6])
})

test('R7: pendingHoldAction names the hold command a resumed run still owes', () => {
  // A hold that is drawn or gone owes nothing, whatever the state.
  for (const state of RUN_STATES) {
    for (const hold of ['drawn', null, undefined]) {
      assert.equal(pendingHoldAction(state, hold, { admitted: true }), null, `${state} ${hold}`)
      assert.equal(pendingHoldAction(state, hold), null, `${state} ${hold}`)
    }
  }
  // A reserved hold on a run that is still waiting, or still launching, stays as it is.
  for (const state of ['launching', 'submitted', 'unknown']) assert.equal(pendingHoldAction(state, 'reserved'), null, state)
  // The worker took the job, so the hold is drawn.
  for (const state of ['admitted', 'finished', 'imported']) assert.equal(pendingHoldAction(state, 'reserved'), 'finalize', state)
  // The worker never ran it, so the money comes back.
  assert.equal(pendingHoldAction('refused', 'reserved'), 'release')
  assert.equal(pendingHoldAction('failed', 'reserved', { admitted: false }), 'release')
  assert.equal(pendingHoldAction('failed', 'reserved', { admitted: true }), 'finalize')
  // A failed run alone does not say whether it was admitted, and guessing either way is wrong.
  assert.throws(() => pendingHoldAction('failed', 'reserved'), /admitted/)
  assert.throws(() => pendingHoldAction('failed', 'reserved', { admitted: 'yes' }), /admitted/)
  assert.throws(() => pendingHoldAction('queued', 'reserved'), /unknown run state/)
  assert.throws(() => pendingHoldAction('admitted', 'held'), /hold state/)
})

test('R7: a crash between writing admitted and res-finalize is settled on resume, once', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  move(dir, launch, 'submitted')
  launch.jobId = fixture('status-running.json').id
  assert.equal(moveThenCrash(dir, launch, 'admitted'), 'finalize')
  assert.deepEqual([budget(dir).drawn, budget(dir).reserved], [0, 4])
  // The next move needs no hold command, so without the resume rule the hold would stay reserved.
  assert.equal(holdActions('admitted', 'finished'), null)
  assert.equal(resume(dir, launch), 'finalize')
  assert.deepEqual([budget(dir).drawn, budget(dir).reserved, budget(dir).remaining], [4, 0, 6])
  assert.equal(resume(dir, launch), null)
  assert.equal(budget(dir).drawn, 4)
})

test('R7: a crash between writing refused and res-release is settled on resume', () => {
  const dir = project()
  const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
  move(dir, launch, 'submitted')
  assert.equal(moveThenCrash(dir, launch, 'refused'), 'release')
  assert.equal(budget(dir).reserved, 4)
  assert.equal(resume(dir, launch), 'release')
  const b = budget(dir)
  assert.deepEqual([b.drawn, b.reserved, b.remaining, b.holds.length], [0, 0, 10, 0])
  assert.equal(resume(dir, launch), null)
})

test('R7: a failed run with a reserved hold settles by whether the worker started it', () => {
  for (const [admitted, drawn] of [[false, 0], [true, 4]]) {
    const dir = project()
    const launch = record({ runState: 'launching', jobId: null, runDir: path.join(dir, 'runs', 'widget-a1') })
    move(dir, launch, 'submitted')
    launch.runState = 'failed'
    assert.equal(resume(dir, launch, { admitted }), admitted ? 'finalize' : 'release')
    assert.equal(budget(dir).drawn, drawn)
    assert.equal(budget(dir).reserved, 0)
  }
})
