// Tests for scripts/lib/agentq-result.mjs: job status and admission, the wait and ack replies,
// the manifest check, and the first three checks before a worker's result is trusted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  RESULT_FILES, TERMINAL, WAIT_EXIT, COOK_OUTCOMES, RUN_OUTCOMES, parseStatus, admissionOf, parseWait, parseAck,
  manifestProblems, checkResult,
} from '../../scripts/lib/agentq-result.mjs'

const fixtureText = (name) => readFileSync(
  fileURLToPath(new URL(`../fixtures/agentq/${name}`, import.meta.url)), 'utf8')
// Contract-authored fixtures carry a _note saying so; it is not part of the manifest.
const fixture = (name) => {
  const body = JSON.parse(fixtureText(name))
  delete body._note
  return body
}

const CAPTURED_MANIFESTS = ['manifest-changes.json', 'manifest-no_changes.json', 'manifest-blocked.json',
  'manifest-failed.json']
const BASE_COMMIT = 'dc17e7ac7394e1796370edc35ffc28d87452cfc7'
const PATCH_SHA = '22fe6000f50d18af71647481ea0ef4fff8c67d4fccf45e7be4828bc7205ef93b'
const OTHER_SHA1 = 'b'.repeat(40)
const OTHER_SHA256 = 'c'.repeat(64)

// The controller's side: what it recorded at launch and its own hash of the fetched patch.
const launch = (extra = {}) => ({ requestId: 'req/1', baseCommit: BASE_COMMIT, ...extra })
const changes = (extra = {}) => ({ ...fixture('manifest-changes.json'), ...extra })
const completed = (outputs) => ({ ...fixture('manifest-completed.json'), outputs })
const output = (extra = {}) => ({ path: 'out/metrics.json', bytes: 41, sha256: 'a'.repeat(64), file: 'metrics.json', ...extra })

test('constants match the worker', () => {
  assert.deepEqual(RESULT_FILES, ['manifest.json', 'changes.patch', 'report.md', 'verify.log', 'agent.log'])
  assert.deepEqual(TERMINAL, ['done', 'failed', 'cancelled'])
  assert.deepEqual(WAIT_EXIT, { done: 0, notDone: 1, timeout: 2 })
  assert.deepEqual(COOK_OUTCOMES, ['changes', 'no_changes', 'blocked', 'failed'])
  assert.deepEqual(RUN_OUTCOMES, ['completed', 'failed'])
})

test('E1 checkResult reports only the first failure, in order protocol, request-id, base, patch-hash', () => {
  const allWrong = changes({ protocol: 1, requestId: 'req/other', base: { commit: OTHER_SHA1 }, patchSha256: OTHER_SHA256 })
  const steps = [
    [allWrong, 'protocol'],
    [{ ...allWrong, protocol: 2 }, 'request-id'],
    [{ ...allWrong, protocol: 2, requestId: 'req/1' }, 'base'],
    [{ ...allWrong, protocol: 2, requestId: 'req/1', base: { commit: BASE_COMMIT } }, 'patch-hash'],
  ]
  for (const [manifest, failure] of steps) {
    assert.deepEqual(checkResult({ manifest, launch: launch(), patchSha256: PATCH_SHA }), { ok: false, failure })
  }
  assert.deepEqual(checkResult({ manifest: changes(), launch: launch(), patchSha256: PATCH_SHA }), { ok: true, failure: null })
})

test('E2 every captured manifest passes for cook', () => {
  for (const name of CAPTURED_MANIFESTS) assert.deepEqual(manifestProblems(fixture(name), 'cook'), [], name)
  // cook is the default operation, as on the request side.
  assert.deepEqual(manifestProblems(fixture('manifest-changes.json')), [])
})

test('E3 a failed manifest without resultTree passes, even with no base.tree or startedAt', () => {
  const failed = fixture('manifest-failed.json')
  assert.equal(failed.resultTree, undefined)
  delete failed.base.tree
  delete failed.startedAt
  assert.deepEqual(manifestProblems(failed, 'cook'), [])
  assert.deepEqual(manifestProblems(failed, 'job'), [])
  assert.match(manifestProblems({ ...failed, reason: '' }, 'cook').join('\n'), /failed needs reason/)
})

test('E4 admissionOf gives queued before the job starts and admitted once it is running', () => {
  assert.equal(admissionOf(fixture('status-queued.json')), 'queued')
  assert.equal(admissionOf(fixture('status-running.json')), 'admitted')
  for (const status of TERMINAL) assert.equal(admissionOf({ ...fixture('status-running.json'), status }), 'finished')
  // A terminal job with no `started` never ran; R6 below covers it.
  assert.equal(admissionOf({ status: 'done' }), 'never-started')
})

test('R6 admissionOf gives never-started for a job that ended before it started', () => {
  // Cancelled or failed while still queued: the worker never ran it, so its hold must not be drawn.
  for (const status of TERMINAL) {
    assert.equal(admissionOf({ ...fixture('status-queued.json'), status }), 'never-started', status)
    assert.equal(admissionOf({ ...fixture('status-queued.json'), status, started: '  ' }), 'never-started', status)
  }
  assert.equal(parseStatus({ ...fixture('status-queued.json'), status: 'cancelled' }).admission, 'never-started')
  // Finished means it started first.
  assert.equal(admissionOf({ ...fixture('status-running.json'), status: 'done' }), 'finished')
  assert.equal(parseStatus({ ...fixture('status-running.json'), status: 'failed' }).admission, 'finished')
})

test('E5 OR16 a completed outcome is a problem for a cook manifest', () => {
  const problems = manifestProblems(fixture('manifest-completed.json'), 'cook')
  assert.match(problems.join('\n'), /cook outcome must be one of changes, no_changes, blocked, failed/)
})

test('OR16 completed records a run for job and verify, and cook outcomes are refused there', () => {
  for (const op of ['job', 'verify']) {
    assert.deepEqual(manifestProblems(fixture('manifest-completed.json'), op), [], op)
    assert.match(manifestProblems(changes(), op).join('\n'), new RegExp(`${op} outcome must be one of completed, failed`))
    const noExit = fixture('manifest-completed.json')
    delete noExit.exitCode
    assert.match(manifestProblems(noExit, op).join('\n'), /completed needs exitCode/)
    assert.match(manifestProblems({ ...noExit, exitCode: 0, outputs: undefined }, op).join('\n'), /completed needs outputs/)
  }
  assert.deepEqual(manifestProblems(changes(), 'deploy'), ['unknown operation deploy'])
})

test('OR19 a retained output passes and a retained output with file is a problem', () => {
  assert.deepEqual(manifestProblems(fixture('manifest-completed-retained.json'), 'job'), [])
  const [kept] = fixture('manifest-completed-retained.json').outputs
  assert.match(manifestProblems(completed([{ ...kept, file: 'ckpt.bin' }]), 'job').join('\n'),
    /cannot have both file and retained/)
  assert.match(manifestProblems(completed([{ ...kept, retained: false }]), 'job').join('\n'), /retained must be true/)
  const { file, ...neither } = output()
  assert.match(manifestProblems(completed([neither]), 'job').join('\n'), /needs file or retained/)
})

test('OR6 checks 1 to 3: protocol and request id, base commit, patch hash', () => {
  const ok = { manifest: changes(), launch: launch(), patchSha256: PATCH_SHA }
  assert.equal(checkResult(ok).ok, true)
  assert.equal(checkResult({ ...ok, manifest: changes({ protocol: 1 }) }).failure, 'protocol')
  assert.equal(checkResult({ ...ok, launch: launch({ requestId: 'req/2' }) }).failure, 'request-id')
  assert.equal(checkResult({ ...ok, launch: launch({ baseCommit: OTHER_SHA1 }) }).failure, 'base')
  assert.equal(checkResult({ ...ok, patchSha256: OTHER_SHA256 }).failure, 'patch-hash')
  // The patch hash only applies to changes: the other outcomes carry no patch.
  for (const name of ['manifest-no_changes.json', 'manifest-blocked.json', 'manifest-failed.json']) {
    const m = fixture(name)
    assert.deepEqual(checkResult({ manifest: m, launch: launch({ requestId: m.requestId }) }), { ok: true, failure: null }, name)
  }
  assert.equal(checkResult({ manifest: 'not a manifest', launch: launch() }).failure, 'protocol')
})

// Trust table: one test per worker-written value.

for (const bad of ['../x', '/etc/passwd', 'a/../../b', 'a\\b']) {
  test(`trust: outputs[].path ${JSON.stringify(bad)} is refused`, () => {
    assert.match(manifestProblems(completed([output({ path: bad })]), 'job').join('\n'), /outputs\[0\]\.path must/)
  })
}

test('trust: outputs[].path that stays inside is accepted, and file is held to the same rule', () => {
  assert.deepEqual(manifestProblems(completed([output({ path: 'out/a..b/c.json' })]), 'job'), [])
  assert.match(manifestProblems(completed([output({ path: '' })]), 'job').join('\n'), /path must be a non-empty string/)
  assert.match(manifestProblems(completed([output({ path: 'a\0b' })]), 'job').join('\n'), /NUL/)
  assert.match(manifestProblems(completed([output({ file: '../../.ssh/config' })]), 'job').join('\n'), /outputs\[0\]\.file must/)
})

test('trust: outputs[].bytes must be a whole number of at least 0', () => {
  assert.deepEqual(manifestProblems(completed([output({ bytes: 0 })]), 'job'), [])
  for (const bytes of [-1, 1.5, '41', null, 2 ** 53, Infinity]) {
    assert.match(manifestProblems(completed([output({ bytes })]), 'job').join('\n'), /bytes must be a whole number/, String(bytes))
  }
})

test('trust: outputs[].sha256 must be 64 lowercase hex characters', () => {
  for (const sha256 of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), undefined]) {
    assert.match(manifestProblems(completed([output({ sha256 })]), 'job').join('\n'), /sha256 must be 64 lowercase hex/)
  }
  assert.match(manifestProblems(completed([output({ extra: 1 })]), 'job').join('\n'), /unknown outputs\[0\] field extra/)
})

test('trust: requestId is compared with the launch record, never with itself', () => {
  // A manifest cannot vouch for itself: with no launch value, nothing matches.
  assert.equal(checkResult({ manifest: changes(), launch: {}, patchSha256: PATCH_SHA }).failure, 'request-id')
  const m = changes()
  delete m.requestId
  assert.equal(checkResult({ manifest: m, launch: {}, patchSha256: PATCH_SHA }).failure, 'request-id')
  assert.equal(checkResult({ manifest: changes({ requestId: 'req/1 ' }), launch: launch(), patchSha256: PATCH_SHA }).failure, 'request-id')
})

test('trust: base.commit is compared with the launch record, never with itself', () => {
  const m = changes()
  delete m.base
  assert.equal(checkResult({ manifest: m, launch: { requestId: 'req/1' }, patchSha256: PATCH_SHA }).failure, 'base')
  assert.equal(checkResult({ manifest: changes(), launch: launch({ baseCommit: BASE_COMMIT.toUpperCase() }),
    patchSha256: PATCH_SHA }).failure, 'base')
  assert.equal(checkResult({ manifest: changes({ base: { commit: BASE_COMMIT.slice(0, 12) } }), launch: launch({ baseCommit: BASE_COMMIT.slice(0, 12) }),
    patchSha256: PATCH_SHA }).failure, 'base')
})

test('trust: patchSha256 is compared with the controller hash of the fetched patch', () => {
  assert.equal(checkResult({ manifest: changes(), launch: launch() }).failure, 'patch-hash')
  const m = changes()
  delete m.patchSha256
  assert.equal(checkResult({ manifest: m, launch: launch() }).failure, 'patch-hash')
  assert.equal(checkResult({ manifest: changes(), launch: launch(), patchSha256: PATCH_SHA.toUpperCase() }).failure, 'patch-hash')
})

test('trust: manifest.account is the account used, so nothing is compared with it', () => {
  const m = changes({ account: 'someone-else' })
  assert.deepEqual(manifestProblems(m, 'cook'), [])
  assert.deepEqual(checkResult({ manifest: m, launch: launch({ account: 'default' }), patchSha256: PATCH_SHA }),
    { ok: true, failure: null })
})

test('manifestProblems holds each cook outcome to its own fields', () => {
  assert.match(manifestProblems(changes({ patchSha256: null }), 'cook').join('\n'), /changes needs patchSha256/)
  assert.match(manifestProblems(changes({ resultTree: 'abc' }), 'cook').join('\n'), /changes needs resultTree/)
  for (const name of ['manifest-no_changes.json', 'manifest-blocked.json']) {
    const m = fixture(name)
    assert.match(manifestProblems({ ...m, patchSha256: PATCH_SHA }, 'cook').join('\n'), /needs patchSha256 null/)
  }
  assert.match(manifestProblems(changes({ protocol: 1 }), 'cook').join('\n'), /protocol must be 2/)
  assert.match(manifestProblems(changes({ jobId: '' }), 'cook').join('\n'), /jobId must be/)
  assert.match(manifestProblems(changes({ requestId: 7 }), 'cook').join('\n'), /requestId must be/)
  assert.match(manifestProblems(changes({ base: { commit: BASE_COMMIT.toUpperCase() } }), 'cook').join('\n'), /base\.commit/)
  assert.deepEqual(manifestProblems(null, 'cook'), ['manifest must be an object'])
})

test('parseStatus reads the captured status replies', () => {
  assert.deepEqual(parseStatus(fixtureText('status-queued.json')),
    { jobId: '20261219-095816-3298', status: 'queued', admission: 'queued', acked: false })
  assert.deepEqual(parseStatus(fixture('status-running.json')),
    { jobId: '20261219-095816-3298', status: 'running', admission: 'admitted', acked: false })
  assert.equal(parseStatus({ ...fixture('status-running.json'), status: 'done', acked: true }).acked, true)
  assert.equal(parseStatus({ ...fixture('status-queued.json'), acked: 'yes' }).acked, false)
  assert.deepEqual(parseStatus('ssh: connect to host mac1 port 22: Connection refused\n'),
    { jobId: null, status: null, admission: null, acked: false })
})

test('parseWait needs the done status and exit 0 together, and the timeout flag with exit 2', () => {
  const text = fixtureText('wait-done.json')
  assert.deepEqual(parseWait(text, 0),
    { jobId: '20261219-095816-3298', status: 'done', outcome: 'changes', done: true, timeout: false })
  assert.equal(parseWait(text, 1).done, false)
  const failed = JSON.stringify({ id: 'j1', status: 'failed', outcome: 'failed', pr_url: null, branch: null, error: 'x' })
  assert.equal(parseWait(failed, 0).done, false)
  assert.deepEqual(parseWait(JSON.stringify({ id: 'j1', status: 'running', timeout: true }), 2),
    { jobId: 'j1', status: 'running', outcome: null, done: false, timeout: true })
  assert.equal(parseWait(JSON.stringify({ id: 'j1', status: 'running', timeout: true }), 1).timeout, false)
  assert.deepEqual(parseWait('', 255), { jobId: null, status: null, outcome: null, done: false, timeout: false })
})

test('parseAck reads the captured ack and refuses anything short of acked true', () => {
  assert.deepEqual(parseAck(fixtureText('ack.json')), { jobId: '20261219-095816-3298', acked: true })
  assert.deepEqual(parseAck(JSON.stringify({ id: 'j1', acked: 'true' })), { jobId: 'j1', acked: false })
  assert.deepEqual(parseAck(JSON.stringify({ acked: true })), { jobId: null, acked: false })
  assert.deepEqual(parseAck('not json'), { jobId: null, acked: false })
})
