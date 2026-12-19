// Brigade's side of agentq protocol 2 submits: request ids, base refs, the request.json body,
// the check that a worker can take an operation, and reading what `agentq submit` printed.
// Pure ESM on the Node standard library. Building the tar, the bundle and the SSH call is left
// to the caller.
//
// The request is the one thing that leaves the controller, so buildRequest copies only the
// fields named below, in a fixed order, and returns no request at all when anything is wrong.
// A push target, a PR setting or a credential has no field here, so it cannot ride along.

import { createHash } from 'node:crypto'
import { OPERATIONS } from './fleet.mjs'

export const PROTOCOL = 2
// The worker refuses a tar holding any other entry, and needs all three for every operation.
export const PAYLOAD_FILES = ['request.json', 'prompt.md', 'base.bundle']
// Same pattern the worker checks; an id that fails it is refused at admission.
export const REQUEST_ID = /^[A-Za-z0-9._:/-]{1,200}$/

const BASE_REF_PREFIX = 'refs/brigade/base/'
const AGENTS = ['claude', 'codex']
const SHA1_HEX = /^[0-9a-f]{40}$/
const SHA256_HEX = /^[0-9a-f]{64}$/

// Every key a request may carry, in the order request.json writes them. The worker treats the
// same request id with different bytes as a conflict, so the order must never depend on input.
const REQUEST_FIELDS = ['requestId', 'operation', 'agent', 'account', 'model', 'baseRef', 'baseCommit',
  'repo', 'title', 'timeoutMinutes', 'resources', 'sizeEstimate', 'recipe', 'gate']
const RESOURCE_FIELDS = ['slots', 'cpu', 'ramGiB', 'diskGiB', 'gpu']
const GPU_FIELDS = ['count', 'minFreeVramMiB']
const SIZE_FIELDS = ['outputsGiB', 'scratchGiB']
const RECIPE_FIELDS = ['path', 'sha256', 'content']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const isWhole = (v, min) => Number.isInteger(v) && v >= min
const has = (o, k) => o[k] !== undefined && o[k] !== null

// One path segment of an id or ref: something there, and no slash that would shift the parts.
function part(name, value) {
  const s = typeof value === 'number' ? String(value) : value
  if (!isStr(s) || s.includes('/')) throw new Error(`${name} must be a non-empty string without "/"`)
  return s
}

function rungOf(rung) {
  if (!isWhole(rung, 1)) throw new Error('rung must be a whole number from 1')
  return rung
}

// The id agentq keys idempotency on. The same inputs always give the same id, so a retried
// submit after a dropped connection comes back as a repeat instead of a second job.
export function requestIdFor({ dish, item, operation, rung, stamp } = {}) {
  if (!OPERATIONS.includes(operation)) throw new Error(`operation must be one of ${OPERATIONS.join(', ')}`)
  const id = `${part('dish', dish)}/${part('item', item)}/${operation}/a${rungOf(rung)}/${part('stamp', stamp)}`
  if (!REQUEST_ID.test(id)) throw new Error(`request id ${JSON.stringify(id.slice(0, 40))}... must be 1-200 characters of [A-Za-z0-9._:/-]`)
  return id
}

// The ref the base bundle carries for one attempt at one item.
export function baseRefFor({ delivery, item, rung } = {}) {
  return `${BASE_REF_PREFIX}${part('delivery', delivery)}/${part('item', item)}/a${rungOf(rung)}`
}

// Copies the named keys of an object in a fixed order, reporting any other key as a problem.
function pick(value, fields, where, problems, check) {
  if (!isObj(value)) {
    problems.push(`${where} must be an object`)
    return undefined
  }
  for (const k of Object.keys(value)) {
    if (!fields.includes(k)) problems.push(`unknown ${where} field ${k}`)
  }
  const out = {}
  for (const k of fields) {
    if (!has(value, k)) continue
    const v = check(k, value[k])
    if (v !== undefined) out[k] = v
  }
  return out
}

function numberField(where, problems, { whole = false, min = 0 } = {}) {
  return (k, v) => {
    const ok = whole ? isWhole(v, min) : isNum(v) && v >= min
    if (!ok) {
      problems.push(`${where}.${k} must be ${whole ? 'a whole number' : 'a number'} of at least ${min}`)
      return undefined
    }
    return v
  }
}

function buildResources(value, problems) {
  return pick(value, RESOURCE_FIELDS, 'resources', problems, (k, v) => {
    if (k === 'gpu') {
      return pick(v, GPU_FIELDS, 'resources.gpu', problems, (gk, gv) =>
        numberField('resources.gpu', problems, { whole: gk === 'count', min: gk === 'count' ? 1 : 0 })(gk, gv))
    }
    return numberField('resources', problems, { whole: k === 'slots', min: k === 'slots' ? 1 : 0 })(k, v)
  })
}

function buildSize(value, problems) {
  const out = pick(value, SIZE_FIELDS, 'sizeEstimate', problems, numberField('sizeEstimate', problems))
  if (out) for (const k of SIZE_FIELDS) if (!has(value, k)) problems.push(`sizeEstimate.${k} is required`)
  return out
}

// The recipe's sha256 is the hash of the recipe text's UTF-8 bytes, written as lowercase hex.
// It is never the hash of a JSON encoding and never base64.
function buildRecipe(value, problems) {
  const out = pick(value, RECIPE_FIELDS, 'recipe', problems, (k, v) => {
    if (k === 'path' && !isStr(v)) return void problems.push('recipe.path must be a non-empty string')
    if (k === 'sha256' && !(typeof v === 'string' && SHA256_HEX.test(v))) {
      return void problems.push('recipe.sha256 must be 64 lowercase hex characters')
    }
    if (k === 'content' && typeof v !== 'string') return void problems.push('recipe.content must be a string')
    return v
  })
  if (!out) return out
  if (!has(value, 'path')) problems.push('recipe.path is required')
  if (!has(value, 'sha256')) problems.push('recipe.sha256 is required')
  if (out.content !== undefined && out.sha256 !== undefined) {
    const actual = createHash('sha256').update(Buffer.from(out.content, 'utf8')).digest('hex')
    if (actual !== out.sha256) problems.push(`recipe.content hashes to ${actual}, not recipe.sha256 ${out.sha256}`)
  }
  return out
}

// Turns a caller's input into the request.json object. Returns { request, problems }; request
// is null whenever problems is not empty, so a bad request cannot be sent by mistake.
export function buildRequest(input) {
  const problems = []
  if (!isObj(input)) return { request: null, problems: ['request input must be an object'] }
  for (const k of Object.keys(input)) {
    if (!REQUEST_FIELDS.includes(k)) problems.push(`unknown request field ${k}`)
  }
  const operation = has(input, 'operation') ? input.operation : 'cook'
  if (!OPERATIONS.includes(operation)) {
    // Which fields are needed depends on the operation, so stop before guessing at them.
    problems.push(`operation must be one of ${OPERATIONS.join(', ')}`)
    return { request: null, problems }
  }

  const out = {}
  const str = (k) => {
    if (!has(input, k)) return
    if (isStr(input[k])) out[k] = input[k]
    else problems.push(`${k} must be a non-empty string`)
  }

  if (!has(input, 'requestId')) problems.push('requestId is required')
  else if (typeof input.requestId === 'string' && REQUEST_ID.test(input.requestId)) out.requestId = input.requestId
  else problems.push('requestId must be 1-200 characters of [A-Za-z0-9._:/-]')
  out.operation = operation

  if (operation === 'cook') {
    if (AGENTS.includes(input.agent)) out.agent = input.agent
    else problems.push(`cook needs agent ${AGENTS.join(' or ')}`)
    str('account')
  } else {
    if (has(input, 'agent')) problems.push(`${operation} carries no agent`)
    if (has(input, 'account')) problems.push(`${operation} carries no account`)
  }
  str('model')

  if (typeof input.baseRef === 'string' && input.baseRef.startsWith(BASE_REF_PREFIX) &&
      input.baseRef.length > BASE_REF_PREFIX.length && !/\s/.test(input.baseRef)) out.baseRef = input.baseRef
  else problems.push(`baseRef must start with ${BASE_REF_PREFIX}`)
  if (typeof input.baseCommit === 'string' && SHA1_HEX.test(input.baseCommit)) out.baseCommit = input.baseCommit
  else problems.push('baseCommit must be 40 lowercase hex characters')

  str('repo')
  str('title')
  if (has(input, 'timeoutMinutes')) {
    if (isWhole(input.timeoutMinutes, 1)) out.timeoutMinutes = input.timeoutMinutes
    else problems.push('timeoutMinutes must be a whole number of at least 1')
  }
  if (has(input, 'resources')) out.resources = buildResources(input.resources, problems)

  if (has(input, 'sizeEstimate')) out.sizeEstimate = buildSize(input.sizeEstimate, problems)
  else if (operation === 'job') problems.push('job needs sizeEstimate')

  if (operation === 'job') {
    if (has(input, 'recipe')) out.recipe = buildRecipe(input.recipe, problems)
    else problems.push('job needs recipe')
  } else if (has(input, 'recipe')) problems.push(`${operation} carries no recipe`)

  if (operation === 'verify') {
    if (Array.isArray(input.gate) && input.gate.length > 0 && input.gate.every(isStr)) out.gate = [...input.gate]
    else problems.push('verify needs gate, a non-empty list of strings')
  } else if (has(input, 'gate')) problems.push(`${operation} carries no gate`)

  if (problems.length) return { request: null, problems }
  // Rebuild in REQUEST_FIELDS order and drop anything empty, so the bytes depend only on content.
  const request = {}
  for (const k of REQUEST_FIELDS) if (out[k] !== undefined) request[k] = out[k]
  return { request, problems }
}

// Whether a worker's probe facts say it can take this operation. Returns a list of problems.
export function capabilityProblems(facts, operation = 'cook') {
  if (!isObj(facts) || facts.protocol !== PROTOCOL) return [`worker does not speak protocol ${PROTOCOL}`]
  if (!OPERATIONS.includes(operation)) return [`unknown operation ${operation}`]
  // A worker that predates the operations list only cooks.
  const ops = Array.isArray(facts.operations) ? facts.operations : ['cook']
  return ops.includes(operation) ? [] : [`worker does not advertise ${operation}`]
}

// Reads what `agentq submit --json` printed and its exit code. Anything that is not one of the
// three known replies becomes `error`, with the raw text in detail for the operator.
export function parseSubmit(stdout, exitCode) {
  const raw = typeof stdout === 'string' ? stdout : String(stdout ?? '')
  const result = { state: 'error', jobId: null, requestId: null, position: null, reason: null, detail: raw }
  let body
  try {
    body = JSON.parse(raw)
  } catch {
    return result
  }
  if (!isObj(body)) return result
  const rid = typeof body.requestId === 'string' ? body.requestId : null
  const adm = isObj(body.admission) ? body.admission : {}
  if (exitCode === 3 && adm.state === 'refused' && isStr(adm.reason)) {
    return { state: 'refused', jobId: null, requestId: rid, position: null, reason: adm.reason,
      detail: typeof adm.detail === 'string' ? adm.detail : null }
  }
  if (exitCode === 0 && isStr(body.id)) {
    if (body.repeat === true) {
      return { state: 'repeat', jobId: body.id, requestId: rid, position: null, reason: null, detail: null }
    }
    if (adm.state === 'queued') {
      return { state: 'queued', jobId: body.id, requestId: rid, position: isWhole(adm.position, 1) ? adm.position : null,
        reason: null, detail: null }
    }
  }
  return result
}
