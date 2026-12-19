// The one shape every remote run shares on the controller: the launch record written to the
// run folder, the states a run moves through, which budget hold command each move needs, the
// resources a request asks for, and how a checked cook manifest becomes a cook result. Remote
// cook, job and verify and the busser all code against this file. Pure ESM on the Node standard
// library. Reading and writing launch.json, SSH and running the hold commands are left to the
// caller.
//
// launch.json is written once, before the submit, and afterwards only its runState changes,
// plus jobId the first time the worker names the job. Whether a submit happened is read from
// its stored requestId and runState, never guessed, and a retried launch reuses the stored
// requestId so the worker sees the same job again instead of a second one (OR21).

import path from 'node:path'
import { REQUEST_ID } from './agentq-request.mjs'
import { OPERATIONS, MACHINE_NAME } from './fleet.mjs'

export const RUN_STATES = ['launching', 'submitted', 'admitted', 'finished', 'imported',
  'refused', 'failed', 'unknown']

// States a run never leaves.
const TERMINAL_STATES = ['imported', 'refused', 'failed']

// Every move the table allows: state -> event -> next state. Anything missing here throws.
// Lost contact is allowed from every state that is not terminal and leads to unknown, which
// comes back to admitted or finished, or to failed only when the worker shows the job ended
// without ever starting: a run we cannot see is never treated as dead.
// `never-started` is what admissionOf reads for a job cancelled or failed while queued.
const MOVES = {
  launching: { submitted: 'submitted', failed: 'failed', lost: 'unknown' },
  submitted: { admitted: 'admitted', refused: 'refused', failed: 'failed', lost: 'unknown', 'never-started': 'failed' },
  admitted: { finished: 'finished', failed: 'failed', lost: 'unknown' },
  finished: { imported: 'imported', lost: 'unknown' },
  unknown: { admitted: 'admitted', finished: 'finished', lost: 'unknown', 'never-started': 'failed' },
  imported: {},
  refused: {},
  failed: {},
}

// The fields launch.json may carry, in the order it is written. No other key is allowed.
const LAUNCH_FIELDS = ['requestId', 'operation', 'host', 'jobId', 'baseRef', 'baseCommit', 'payloadSha256',
  'rung', 'holds', 'runDir', 'launchedAt', 'runState']
// States in which the worker has taken the job, so the record must name its job id.
const JOB_ID_STATES = ['admitted', 'finished', 'imported']

const BASE_REF_PREFIX = 'refs/brigade/base/'
const SHA1_HEX = /^[0-9a-f]{40}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
// Same pattern brigade-coord checks for a resource name.
const LEASE_NAME = /^[a-z0-9][a-z0-9._-]*$/
const ISO_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isPos = (v) => isNum(v) && v > 0

// Checks a launch record. Returns a list of problems, empty when the record is usable.
export function launchRecordProblems(record) {
  if (!isObj(record)) return ['launch record must be an object']
  const r = record
  const problems = []
  for (const k of Object.keys(r)) if (!LAUNCH_FIELDS.includes(k)) problems.push(`unknown launch field ${k}`)

  if (!(typeof r.requestId === 'string' && REQUEST_ID.test(r.requestId))) {
    problems.push('requestId must be 1-200 characters of [A-Za-z0-9._:/-]')
  }
  if (!OPERATIONS.includes(r.operation)) problems.push(`operation must be one of ${OPERATIONS.join(', ')}`)
  if (!(typeof r.host === 'string' && MACHINE_NAME.test(r.host))) problems.push('host must name a fleet machine')
  if (!(typeof r.baseRef === 'string' && r.baseRef.startsWith(BASE_REF_PREFIX) &&
      r.baseRef.length > BASE_REF_PREFIX.length && !/\s/.test(r.baseRef))) {
    problems.push(`baseRef must start with ${BASE_REF_PREFIX}`)
  }
  if (!(typeof r.baseCommit === 'string' && SHA1_HEX.test(r.baseCommit))) {
    problems.push('baseCommit must be 40 lowercase hex characters')
  }
  if (!(typeof r.payloadSha256 === 'string' && SHA256_HEX.test(r.payloadSha256))) {
    problems.push('payloadSha256 must be 64 lowercase hex characters')
  }
  if (!(Number.isInteger(r.rung) && r.rung >= 1)) problems.push('rung must be a whole number from 1')
  else if (r.operation === 'cook' && r.rung !== 1) problems.push('a remote cook runs only on rung 1 (OR7)')

  if (!Array.isArray(r.holds)) problems.push('holds must be a list')
  else {
    const seen = new Set()
    r.holds.forEach((hold, i) => {
      const where = `holds[${i}]`
      if (!isObj(hold)) return void problems.push(`${where} must be an object`)
      for (const k of Object.keys(hold)) if (!['lease', 'amount'].includes(k)) problems.push(`unknown ${where} field ${k}`)
      if (!(typeof hold.lease === 'string' && LEASE_NAME.test(hold.lease))) {
        problems.push(`${where}.lease must be a resource name matching [a-z0-9][a-z0-9._-]*`)
      } else if (seen.has(hold.lease)) problems.push(`${where}.lease ${hold.lease} is listed twice`)
      else seen.add(hold.lease)
      if (!isPos(hold.amount)) problems.push(`${where}.amount must be a positive number`)
    })
  }

  // brigade-coord resolves --run-dir against its own working folder, so a relative path could
  // name a different hold at finalize or release time than it did at reserve time.
  if (!(isStr(r.runDir) && path.isAbsolute(r.runDir))) problems.push('runDir must be an absolute path')
  if (!(typeof r.launchedAt === 'string' && ISO_STAMP.test(r.launchedAt) && !Number.isNaN(Date.parse(r.launchedAt)))) {
    problems.push('launchedAt must be an ISO 8601 time')
  }

  if (!RUN_STATES.includes(r.runState)) problems.push(`runState must be one of ${RUN_STATES.join(', ')}`)
  // Nothing has been sent while launching, so there is no job id yet. Once the worker has taken
  // the job it has one. A refused, failed or lost run may or may not have been given one.
  if (r.jobId !== null && !isStr(r.jobId)) problems.push('jobId must be null or a non-empty string')
  else if (r.runState === 'launching' && r.jobId !== null) problems.push('jobId must be null while launching')
  else if (JOB_ID_STATES.includes(r.runState) && r.jobId === null) problems.push(`jobId is required once ${r.runState}`)
  return problems
}

// Whether an item may run remotely at all. Only the first rung of an item that is not heavy
// goes to the fleet; rework and heavy rungs stay local (OR7).
export function remoteEligible({ rung, heavy } = {}) {
  return rung === 1 && !heavy
}

// The state a run moves to on an event. Throws on an unknown state or event and on any move
// the table does not allow, so a caller can never write a state the run could not reach.
export function nextRunState(state, event) {
  if (!RUN_STATES.includes(state)) throw new Error(`unknown run state ${JSON.stringify(state)}`)
  const next = MOVES[state][event]
  if (next === undefined) {
    const why = TERMINAL_STATES.includes(state) ? `${state} is terminal` : `${state} has no ${JSON.stringify(event)} move`
    throw new Error(`run cannot move on ${JSON.stringify(event)}: ${why}`)
  }
  return next
}

// The budget hold command a move needs, or null. 'reserve' runs before the move (before the
// submit); 'finalize' and 'release' run after it. Throws when the move is not in the table.
//
// - launching -> submitted: reserve, so the money is set aside before the worker can accept.
// - anything -> admitted: finalize, because a budget is drawn when the worker admits (OR9).
// - unknown -> finished: finalize as well. A job that finished was admitted, and the admission
//   may have happened while we could not see it. res-finalize draws a hold once only, so this
//   is safe when the hold was already drawn before contact was lost.
// - submitted -> refused, submitted -> failed, unknown -> failed: release, since the worker
//   never ran it. unknown -> failed happens only on never-started.
// - anything -> unknown: nothing. Lost contact is never proof the run is dead.
// - launching -> failed: nothing, because the reserve is taken only on the way to submitted.
// - admitted -> failed: nothing. The run was admitted, so its budget stays spent.
export function holdActions(fromState, toState) {
  if (!RUN_STATES.includes(fromState)) throw new Error(`unknown run state ${JSON.stringify(fromState)}`)
  if (!RUN_STATES.includes(toState)) throw new Error(`unknown run state ${JSON.stringify(toState)}`)
  if (!Object.values(MOVES[fromState]).includes(toState)) {
    throw new Error(`run cannot move from ${fromState} to ${toState}`)
  }
  if (toState === 'unknown') return null
  if (fromState === 'launching' && toState === 'submitted') return 'reserve'
  if (toState === 'admitted') return 'finalize'
  if (fromState === 'unknown' && toState === 'finished') return 'finalize'
  if (fromState === 'submitted' && (toState === 'refused' || toState === 'failed')) return 'release'
  if (fromState === 'unknown' && toState === 'failed') return 'release'
  return null
}

// The hold command a resumed run still owes, or null. finalize and release run after the state
// is written, so a controller that dies in between leaves the hold reserved, and the next move
// may need no hold command at all. On resume, before any other move, a caller reads its hold's
// state from brigade-coord (`reserved`, `drawn`, or null when there is none) and runs what this
// names. It names a command only while the hold is still reserved, so a second resume runs nothing.
//
// - A hold that is drawn or gone owes nothing.
// - launching, submitted, unknown: nothing yet. The run may still be admitted or given back.
// - admitted, finished, imported: finalize, because the worker took the job.
// - refused: release, because the worker never ran it.
// - failed: finalize when the worker started the job and release when it did not. The state
//   alone cannot tell, so the caller passes `admitted`, read from the job's `started` field
//   (false when no submit went out). Without it this throws rather than guess.
export function pendingHoldAction(state, holdState, { admitted } = {}) {
  if (!RUN_STATES.includes(state)) throw new Error(`unknown run state ${JSON.stringify(state)}`)
  if (![null, undefined, 'reserved', 'drawn'].includes(holdState)) {
    throw new Error(`unknown hold state ${JSON.stringify(holdState)}`)
  }
  if (holdState !== 'reserved') return null
  if (['admitted', 'finished', 'imported'].includes(state)) return 'finalize'
  if (state === 'refused') return 'release'
  if (state === 'failed') {
    if (typeof admitted !== 'boolean') {
      throw new Error('a failed run with a reserved hold needs admitted: true or false to settle it')
    }
    return admitted ? 'finalize' : 'release'
  }
  return null
}

// The resources block of a request, from an item's requires and, for a job, its size estimate.
// A run always takes one slot. Disk is the scratch space plus the outputs the job expects to
// leave behind; the estimate's own scratchGiB wins over requires when both are given. A
// dimension nobody asked for is left out rather than sent as zero.
export function requestResources(requires, sizeEstimate) {
  const req = isObj(requires) ? requires : {}
  const out = { slots: 1 }
  if (isNum(req.cpu)) out.cpu = req.cpu
  if (isNum(req.ramGiB)) out.ramGiB = req.ramGiB
  if (isObj(sizeEstimate)) {
    const scratch = isNum(sizeEstimate.scratchGiB) ? sizeEstimate.scratchGiB : isNum(req.scratchGiB) ? req.scratchGiB : 0
    const outputs = isNum(sizeEstimate.outputsGiB) ? sizeEstimate.outputsGiB : 0
    if (scratch + outputs > 0) out.diskGiB = scratch + outputs
  } else if (isNum(req.scratchGiB)) out.diskGiB = req.scratchGiB
  if (isObj(req.gpu)) {
    const gpu = {}
    if (Number.isInteger(req.gpu.count)) gpu.count = req.gpu.count
    if (Number.isInteger(req.gpu.minFreeVramMiB)) gpu.minFreeVramMiB = req.gpu.minFreeVramMiB
    if (Object.keys(gpu).length) out.gpu = gpu
  }
  return out
}

// The file paths in `git apply --numstat -z` output (newline-separated output works too, for
// paths git did not need to quote). A rename lists its new path. Output with a NUL in it is
// split on NUL only, because with -z a path may itself hold a newline; splitting there as well
// would break the record, or let a crafted name pass as an extra one. A list is taken as
// already split, one record per entry.
function numstatPaths(numstat) {
  let records
  if (Array.isArray(numstat)) {
    if (!numstat.every((entry) => typeof entry === 'string')) return null
    records = numstat
  } else {
    const text = typeof numstat === 'string' ? numstat : ''
    records = text.split(text.includes('\0') ? '\0' : '\n')
  }
  const paths = []
  for (const line of records) {
    if (line.trim() === '') continue
    const fields = line.split('\t')
    if (fields.length < 3 || fields[2] === '') return null
    paths.push(fields.slice(2).join('\t'))
  }
  return paths
}

// Turns a checked cook manifest into the cook result execute expects, or null when it gives no
// cook result. `facts` are the controller's own readings: `numstat` from `git apply --numstat`
// on the fetched patch, and `summary` and `blockedReason` from the report's sections. Changed
// files always come from numstat, never from the report.
//
// `failed`, every job or verify outcome and anything unreadable give null; those end the attempt
// without a cook result. So does a manifest whose patch disagrees with its outcome: `changes`
// that touches no file, or `no_changes` or `blocked` that touches some.
export function cookResultFrom(manifest, facts) {
  if (!isObj(manifest)) return null
  const f = isObj(facts) ? facts : {}
  const outcome = manifest.outcome
  if (!['changes', 'no_changes', 'blocked'].includes(outcome)) return null
  const filesChanged = numstatPaths(f.numstat)
  if (filesChanged === null) return null
  if (outcome === 'changes' ? filesChanged.length === 0 : filesChanged.length > 0) return null
  const summary = typeof f.summary === 'string' ? f.summary.trim() : ''
  if (outcome === 'blocked') {
    const blockedReason = typeof f.blockedReason === 'string' ? f.blockedReason.trim() : ''
    return { status: 'blocked', filesChanged, summary, blockedReason }
  }
  return { status: 'done', filesChanged, summary, blockedReason: '' }
}

// The remote fields a PLAN.md item carries for a launched run, copied from its launch record.
export function planRemoteFields(record) {
  const r = isObj(record) ? record : {}
  return { host: r.host ?? null, job_id: r.jobId ?? null, request_id: r.requestId ?? null, operation: r.operation ?? null }
}
