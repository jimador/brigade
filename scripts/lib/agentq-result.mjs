// Brigade's side of agentq protocol 2 results: the result folder's file names, reading job
// status, `wait` and `ack` replies, checking a result's manifest.json, and the first three checks
// before a result is trusted. Pure ESM on the Node standard library. Fetching the folder,
// hashing the patch, rebuilding the tree and the secret scan are left to the caller.
//
// Everything a worker writes is untrusted. A value the controller must agree with (request id,
// base commit, patch hash) is compared with the controller's own record, never taken from the
// manifest and checked against itself.

import { PROTOCOL } from './agentq-request.mjs'
import { OPERATIONS } from './fleet.mjs'

// What one finished job leaves in its result folder. changes.patch is there only for `changes`.
export const RESULT_FILES = ['manifest.json', 'changes.patch', 'report.md', 'verify.log', 'agent.log']
// Job statuses the worker never leaves.
export const TERMINAL = ['done', 'failed', 'cancelled']
// `agentq wait` exits 0 only when the job is done, 1 for any other status and 2 on timeout.
export const WAIT_EXIT = { done: 0, notDone: 1, timeout: 2 }
export const COOK_OUTCOMES = ['changes', 'no_changes', 'blocked', 'failed']
// A job or a verify records that it ran, never whether the work is any good.
export const RUN_OUTCOMES = ['completed', 'failed']

const SHA1_HEX = /^[0-9a-f]{40}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
const OUTPUT_FIELDS = ['path', 'bytes', 'sha256', 'file', 'retained']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

// Accepts a reply as text or as an already parsed object. Returns null when it is neither.
function readBody(input) {
  if (isObj(input)) return input
  if (typeof input !== 'string') return null
  try {
    const body = JSON.parse(input)
    return isObj(body) ? body : null
  } catch {
    return null
  }
}

// Where a job stands in the worker's queue, from its job.json. agentq sets `started` when the
// job begins running, so a job without it is still waiting for a slot. A job that ended without
// ever starting, say cancelled or failed while queued, is `never-started`: the worker never ran
// it, so its budget hold is given back instead of drawn.
export function admissionOf(job) {
  const j = isObj(job) ? job : {}
  const started = isStr(j.started)
  if (TERMINAL.includes(j.status)) return started ? 'finished' : 'never-started'
  if (started) return 'admitted'
  return 'queued'
}

// Reads `agentq status ID --json`. Anything unreadable gives nulls, never a guessed status.
export function parseStatus(json) {
  const body = readBody(json)
  if (!body) return { jobId: null, status: null, admission: null, acked: false }
  return {
    jobId: isStr(body.id) ? body.id : null,
    status: isStr(body.status) ? body.status : null,
    admission: admissionOf(body),
    acked: body.acked === true,
  }
}

// Reads what `agentq wait ID --json` printed and its exit code. `done` needs both the done
// status and exit 0, and `timeout` needs both the timeout flag and exit 2, so a reply that
// disagrees with its own exit code is never taken as finished.
export function parseWait(stdout, exitCode) {
  const body = readBody(stdout)
  if (!body) return { jobId: null, status: null, outcome: null, done: false, timeout: false }
  const status = isStr(body.status) ? body.status : null
  return {
    jobId: isStr(body.id) ? body.id : null,
    status,
    outcome: isStr(body.outcome) ? body.outcome : null,
    done: exitCode === WAIT_EXIT.done && status === 'done',
    timeout: exitCode === WAIT_EXIT.timeout && body.timeout === true,
  }
}

// Reads `agentq ack ID`. Only a literal `"acked": true` with a job id counts.
export function parseAck(stdout) {
  const body = readBody(stdout)
  const jobId = body && isStr(body.id) ? body.id : null
  return { jobId, acked: jobId !== null && body.acked === true }
}

// Whether a path the worker reported stays inside the folder it names. Refuses an absolute
// path, a backslash (a Windows separator that would slip past the segment check), a `..`
// segment anywhere, and a NUL byte, which some tools treat as the end of the string.
function unsafePath(p) {
  if (typeof p !== 'string' || p === '') return 'must be a non-empty string'
  if (p.startsWith('/')) return 'must be relative, not start with /'
  if (p.includes('\\')) return 'must not contain a backslash'
  if (p.includes('\0')) return 'must not contain a NUL byte'
  if (p.split('/').includes('..')) return 'must not contain a .. segment'
  return null
}

// One entry of a completed run's outputs: either a file fetched with the result
// ({ path, bytes, sha256, file }) or one left on the worker ({ path, bytes, sha256, retained: true }).
function outputProblems(entry, where) {
  if (!isObj(entry)) return [`${where} must be an object`]
  const problems = []
  for (const k of Object.keys(entry)) if (!OUTPUT_FIELDS.includes(k)) problems.push(`unknown ${where} field ${k}`)
  const pathProblem = unsafePath(entry.path)
  if (pathProblem) problems.push(`${where}.path ${pathProblem}`)
  // Safe integers only: a byte count past 2^53 cannot be told apart from its neighbours.
  if (!(Number.isSafeInteger(entry.bytes) && entry.bytes >= 0)) problems.push(`${where}.bytes must be a whole number of at least 0`)
  if (!(typeof entry.sha256 === 'string' && SHA256_HEX.test(entry.sha256))) {
    problems.push(`${where}.sha256 must be 64 lowercase hex characters`)
  }
  const hasFile = has(entry, 'file')
  const hasRetained = has(entry, 'retained')
  if (hasFile && hasRetained) problems.push(`${where} cannot have both file and retained`)
  else if (hasRetained && entry.retained !== true) problems.push(`${where}.retained must be true when present`)
  else if (hasFile) {
    const fileProblem = unsafePath(entry.file)
    if (fileProblem) problems.push(`${where}.file ${fileProblem}`)
  } else if (!hasRetained) problems.push(`${where} needs file or retained: true`)
  return problems
}

// Checks the shape of a result's manifest.json for one operation. Returns a list of problems,
// empty when the manifest is well formed. It says nothing about whether the values match what
// was sent; checkResult does that.
export function manifestProblems(manifest, operation = 'cook') {
  if (!OPERATIONS.includes(operation)) return [`unknown operation ${operation}`]
  if (!isObj(manifest)) return ['manifest must be an object']
  const problems = []
  if (manifest.protocol !== PROTOCOL) problems.push(`protocol must be ${PROTOCOL}`)
  if (!isStr(manifest.requestId)) problems.push('requestId must be a non-empty string')
  if (!isStr(manifest.jobId)) problems.push('jobId must be a non-empty string')
  if (!(isObj(manifest.base) && typeof manifest.base.commit === 'string' && SHA1_HEX.test(manifest.base.commit))) {
    problems.push('base.commit must be 40 lowercase hex characters')
  }

  const allowed = operation === 'cook' ? COOK_OUTCOMES : RUN_OUTCOMES
  const outcome = manifest.outcome
  if (!allowed.includes(outcome)) {
    problems.push(`${operation} outcome must be one of ${allowed.join(', ')}, not ${JSON.stringify(outcome)}`)
    return problems
  }

  if (outcome === 'changes') {
    if (!(typeof manifest.patchSha256 === 'string' && SHA256_HEX.test(manifest.patchSha256))) {
      problems.push('changes needs patchSha256, 64 lowercase hex characters')
    }
    if (!(typeof manifest.resultTree === 'string' && SHA1_HEX.test(manifest.resultTree))) {
      problems.push('changes needs resultTree, 40 lowercase hex characters')
    }
  } else if (outcome === 'no_changes' || outcome === 'blocked') {
    if (manifest.patchSha256 !== null) problems.push(`${outcome} needs patchSha256 null`)
  } else if (outcome === 'failed') {
    // A run that failed may have stopped before it had a tree or a start time, so only the reason counts.
    if (!isStr(manifest.reason)) problems.push('failed needs reason, a non-empty string')
  } else if (outcome === 'completed') {
    if (!Number.isInteger(manifest.exitCode)) problems.push('completed needs exitCode, a whole number')
    if (!Array.isArray(manifest.outputs)) problems.push('completed needs outputs, a list')
    else manifest.outputs.forEach((entry, i) => problems.push(...outputProblems(entry, `outputs[${i}]`)))
  }
  return problems
}

// The first three checks before a result is trusted, in order: protocol, request id, base
// commit, and for `changes` the patch hash. `launch` is the controller's launch record and
// `patchSha256` the controller's own hash of the fetched patch. Stops at the first failure.
//
// Each expected value must itself be well formed: comparing a missing launch value with a
// missing manifest value would otherwise pass.
export function checkResult({ manifest, launch, patchSha256 } = {}) {
  const fail = (failure) => ({ ok: false, failure })
  const m = isObj(manifest) ? manifest : null
  const l = isObj(launch) ? launch : {}
  if (!m || m.protocol !== PROTOCOL) return fail('protocol')
  if (!isStr(l.requestId) || m.requestId !== l.requestId) return fail('request-id')
  const baseCommit = isObj(m.base) ? m.base.commit : undefined
  if (!(typeof l.baseCommit === 'string' && SHA1_HEX.test(l.baseCommit)) || baseCommit !== l.baseCommit) return fail('base')
  if (m.outcome === 'changes') {
    if (!(typeof patchSha256 === 'string' && SHA256_HEX.test(patchSha256)) || m.patchSha256 !== patchSha256) {
      return fail('patch-hash')
    }
  }
  return { ok: true, failure: null }
}
