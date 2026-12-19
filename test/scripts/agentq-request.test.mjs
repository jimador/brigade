// Tests for scripts/lib/agentq-request.mjs: request ids, base refs, request.json bodies, the
// worker capability check and reading agentq's submit replies.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { OPERATIONS } from '../../scripts/lib/fleet.mjs'
import {
  PROTOCOL, PAYLOAD_FILES, REQUEST_ID, requestIdFor, baseRefFor, buildRequest, capabilityProblems, parseSubmit,
} from '../../scripts/lib/agentq-request.mjs'

const fixtureText = (name) => readFileSync(
  fileURLToPath(new URL(`../fixtures/agentq/${name}`, import.meta.url)), 'utf8')
const capabilities = () => {
  const facts = JSON.parse(fixtureText('capabilities.json'))
  delete facts._note
  return facts
}

const BASE = 'refs/brigade/base/acme-delivery/parser/a1'
const COMMIT = 'a'.repeat(40)
const RECIPE_TEXT = 'Render the report.\nCaf\u00e9 \u2713\n'
const RECIPE_SHA = createHash('sha256').update(Buffer.from(RECIPE_TEXT, 'utf8')).digest('hex')

const cookInput = (extra = {}) => ({ requestId: 'acme/parser/cook/a1/2026-12-19T15:51:36Z', agent: 'claude',
  baseRef: BASE, baseCommit: COMMIT, ...extra })
const jobInput = (extra = {}) => ({ requestId: 'acme/render/job/a1/2026-12-19T15:51:36Z', operation: 'job',
  baseRef: BASE, baseCommit: COMMIT, recipe: { path: 'recipes/render.md', sha256: RECIPE_SHA, content: RECIPE_TEXT },
  sizeEstimate: { outputsGiB: 1, scratchGiB: 4 }, ...extra })
const verifyInput = (extra = {}) => ({ requestId: 'acme/parser/verify/a1/2026-12-19T15:51:36Z', operation: 'verify',
  baseRef: BASE, baseCommit: COMMIT, gate: ['./test/gate.sh'], ...extra })

const ALLOWED = ['requestId', 'operation', 'agent', 'account', 'model', 'baseRef', 'baseCommit', 'repo', 'title',
  'timeoutMinutes', 'resources', 'sizeEstimate', 'recipe', 'gate']

test('constants match the worker', () => {
  assert.equal(PROTOCOL, 2)
  assert.deepEqual(PAYLOAD_FILES, ['request.json', 'prompt.md', 'base.bundle'])
  assert.equal(REQUEST_ID.source, '^[A-Za-z0-9._:/-]{1,200}$')
})

test('E1 requestIdFor is stable for the same inputs and throws on a 201-character id', () => {
  const args = { dish: 'acme', item: 'parser', operation: 'cook', rung: 2, stamp: '2026-12-19T15:51:36Z' }
  assert.equal(requestIdFor(args), 'acme/parser/cook/a2/2026-12-19T15:51:36Z')
  assert.equal(requestIdFor({ ...args }), requestIdFor(args))
  // Fixed parts are "/parser/cook/a2/" plus the 20-character stamp, 36 characters in all.
  const fits = { ...args, dish: 'd'.repeat(164) }
  assert.equal(requestIdFor(fits).length, 200)
  assert.throws(() => requestIdFor({ ...args, dish: 'd'.repeat(165) }), /1-200 characters/)
  assert.throws(() => requestIdFor({ ...args, stamp: 'has space' }), /1-200 characters/)
  assert.throws(() => requestIdFor({ ...args, item: 'a/b' }), /item/)
  assert.throws(() => requestIdFor({ ...args, dish: undefined }), /dish/)
  assert.throws(() => requestIdFor({ ...args, rung: 0 }), /rung/)
  assert.throws(() => requestIdFor({ ...args, operation: 'deploy' }), /operation/)
})

test('baseRefFor builds the per-attempt base ref', () => {
  assert.equal(baseRefFor({ delivery: 'acme-delivery', item: 'parser', rung: 1 }), BASE)
  assert.throws(() => baseRefFor({ delivery: '', item: 'parser', rung: 1 }), /delivery/)
})

test('E2 parseSubmit reads each captured submit fixture to the right state', () => {
  assert.deepEqual(parseSubmit(fixtureText('submit-queued.json'), 0), { state: 'queued', jobId: '20261219-095816-3298',
    requestId: 'req/1', position: 1, reason: null, detail: null })
  assert.deepEqual(parseSubmit(fixtureText('submit-refused.json'), 3), { state: 'refused', jobId: null,
    requestId: 'req/2', position: null, reason: 'account', detail: "no claude account named 'nobody' on mac1" })
  assert.equal(parseSubmit(fixtureText('submit-repeat.json'), 0).state, 'repeat')
  // The right JSON with the wrong exit code, or text that is not JSON, is an error carrying the raw text.
  for (const [text, code] of [[fixtureText('submit-refused.json'), 0], [fixtureText('submit-queued.json'), 3],
    ['ssh: connect to host mac1 port 22: Connection refused\n', 255], ['', 0], ['[]', 0]]) {
    const r = parseSubmit(text, code)
    assert.equal(r.state, 'error')
    assert.equal(r.detail, text)
  }
})

test('OR21 the repeat fixture parses to repeat with the first job id', () => {
  const first = parseSubmit(fixtureText('submit-queued.json'), 0)
  const again = parseSubmit(fixtureText('submit-repeat.json'), 0)
  assert.equal(again.state, 'repeat')
  assert.equal(again.jobId, first.jobId)
  assert.equal(again.requestId, 'req/1')
})

test('E3 OR17 a job whose recipe content does not hash to sha256 has a problem', () => {
  assert.deepEqual(buildRequest(jobInput()).problems, [])
  const bad = buildRequest(jobInput({ recipe: { path: 'recipes/render.md', sha256: RECIPE_SHA, content: RECIPE_TEXT + 'x' } }))
  assert.equal(bad.request, null)
  assert.ok(bad.problems.some((p) => p.startsWith('recipe.content hashes to')), bad.problems.join('; '))
  // The hash of the JSON-encoded text and the base64 digest are both wrong domains.
  const jsonSha = createHash('sha256').update(JSON.stringify(RECIPE_TEXT)).digest('hex')
  assert.ok(buildRequest(jobInput({ recipe: { path: 'r.md', sha256: jsonSha, content: RECIPE_TEXT } })).problems.length > 0)
  const b64 = createHash('sha256').update(Buffer.from(RECIPE_TEXT, 'utf8')).digest('base64')
  assert.ok(buildRequest(jobInput({ recipe: { path: 'r.md', sha256: b64, content: RECIPE_TEXT } })).problems.length > 0)
  // Without content the sha256 rides as given; the worker checks it against the file.
  assert.deepEqual(buildRequest(jobInput({ recipe: { path: 'r.md', sha256: RECIPE_SHA } })).problems, [])
})

test('I1 OR4 buildRequest never returns a key outside the allow-list', () => {
  const extras = { push: true, pr: { draft: false }, token: 'x', credentials: { key: 'y' }, env: { ANTHROPIC_API_KEY: 'z' } }
  for (const [k, v] of Object.entries(extras)) {
    const r = buildRequest(cookInput({ [k]: v }))
    assert.equal(r.request, null)
    assert.deepEqual(r.problems, [`unknown request field ${k}`])
  }
  // Nested objects are allow-listed too, so nothing can hide inside resources or recipe.
  assert.deepEqual(buildRequest(cookInput({ resources: { cpu: 2, token: 'x' } })).problems, ['unknown resources field token'])
  assert.deepEqual(buildRequest(cookInput({ resources: { gpu: { count: 1, key: 'x' } } })).problems, ['unknown resources.gpu field key'])
  assert.deepEqual(buildRequest(jobInput({ recipe: { path: 'r.md', sha256: RECIPE_SHA, push: true } })).problems, ['unknown recipe field push'])
  assert.deepEqual(buildRequest(jobInput({ sizeEstimate: { outputsGiB: 1, scratchGiB: 1, url: 'x' } })).problems, ['unknown sizeEstimate field url'])
  // A full request of each kind carries only allowed keys, at every level.
  const full = [
    cookInput({ account: 'default', model: 'opus', repo: 'acme/app', title: 'Parse', timeoutMinutes: 30,
      resources: { slots: 1, cpu: 2, ramGiB: 4, diskGiB: 10, gpu: { count: 1, minFreeVramMiB: 8000 } } }),
    jobInput(), verifyInput(),
  ]
  for (const input of full) {
    const { request, problems } = buildRequest(input)
    assert.deepEqual(problems, [])
    for (const k of Object.keys(request)) assert.ok(ALLOWED.includes(k), `unexpected key ${k}`)
    if (request.resources) for (const k of Object.keys(request.resources)) assert.ok(['slots', 'cpu', 'ramGiB', 'diskGiB', 'gpu'].includes(k))
    if (request.recipe) for (const k of Object.keys(request.recipe)) assert.ok(['path', 'sha256', 'content'].includes(k))
  }
})

test('OR4 a non-hex or short base commit and a foreign base ref are refused', () => {
  for (const baseCommit of ['A'.repeat(40), 'g'.repeat(40), 'a'.repeat(39), 'a'.repeat(64), 'HEAD', 42]) {
    const r = buildRequest(cookInput({ baseCommit }))
    assert.equal(r.request, null)
    assert.deepEqual(r.problems, ['baseCommit must be 40 lowercase hex characters'])
  }
  for (const baseRef of ['refs/heads/main', 'refs/brigade/base/', 'main', undefined]) {
    assert.deepEqual(buildRequest(cookInput({ baseRef })).problems, ['baseRef must start with refs/brigade/base/'])
  }
})

test('OR16 operation is always written, and a cook-only advert refuses a job', () => {
  const cook = buildRequest(cookInput())
  assert.equal(cook.request.operation, 'cook')
  assert.equal(buildRequest(jobInput()).request.operation, 'job')
  assert.equal(buildRequest(verifyInput()).request.operation, 'verify')
  assert.deepEqual(buildRequest(cookInput({ operation: 'deploy' })).problems, ['operation must be one of cook, job, verify'])
  const cookOnly = { protocol: 2 }
  assert.deepEqual(capabilityProblems(cookOnly, 'cook'), [])
  assert.deepEqual(capabilityProblems(cookOnly, 'job'), ['worker does not advertise job'])
  assert.deepEqual(capabilityProblems({ protocol: 2, operations: ['cook'] }, 'job'), ['worker does not advertise job'])
  for (const op of OPERATIONS) assert.deepEqual(capabilityProblems(capabilities(), op), [])
})

test('OR3 a protocol 1 advert is refused for every operation', () => {
  for (const op of OPERATIONS) {
    assert.deepEqual(capabilityProblems({ ...capabilities(), protocol: 1 }, op), ['worker does not speak protocol 2'])
    assert.deepEqual(capabilityProblems({ operations: OPERATIONS }, op), ['worker does not speak protocol 2'])
    assert.deepEqual(capabilityProblems(null, op), ['worker does not speak protocol 2'])
    assert.deepEqual(capabilityProblems({ protocol: '2', operations: OPERATIONS }, op), ['worker does not speak protocol 2'])
  }
})

test('OR19 a job without sizeEstimate is refused', () => {
  const input = jobInput()
  delete input.sizeEstimate
  const r = buildRequest(input)
  assert.equal(r.request, null)
  assert.deepEqual(r.problems, ['job needs sizeEstimate'])
  assert.deepEqual(buildRequest(jobInput({ sizeEstimate: { outputsGiB: 1 } })).problems, ['sizeEstimate.scratchGiB is required'])
})

test('per-operation fields: cook needs an agent, job and verify carry none, verify needs a gate', () => {
  assert.deepEqual(buildRequest(cookInput({ agent: undefined })).problems, ['cook needs agent claude or codex'])
  assert.deepEqual(buildRequest(cookInput({ agent: 'gemini' })).problems, ['cook needs agent claude or codex'])
  assert.deepEqual(buildRequest(jobInput({ agent: 'claude', account: 'default' })).problems,
    ['job carries no agent', 'job carries no account'])
  assert.deepEqual(buildRequest(verifyInput({ agent: 'codex' })).problems, ['verify carries no agent'])
  assert.deepEqual(buildRequest(verifyInput({ gate: [] })).problems, ['verify needs gate, a non-empty list of strings'])
  assert.deepEqual(buildRequest(verifyInput({ gate: ['ok', 3] })).problems, ['verify needs gate, a non-empty list of strings'])
  const noRecipe = jobInput()
  delete noRecipe.recipe
  assert.deepEqual(buildRequest(noRecipe).problems, ['job needs recipe'])
  assert.deepEqual(buildRequest(cookInput({ gate: ['x'] })).problems, ['cook carries no gate'])
})

test('the same input in any key order gives the same request.json bytes', () => {
  const input = cookInput({ account: 'default', title: 'Parse', resources: { cpu: 2, slots: 1 } })
  const reversed = Object.fromEntries(Object.entries(input).reverse())
  reversed.resources = { slots: 1, cpu: 2 }
  assert.equal(JSON.stringify(buildRequest(reversed).request), JSON.stringify(buildRequest(input).request))
  assert.deepEqual(Object.keys(buildRequest(input).request),
    ['requestId', 'operation', 'agent', 'account', 'baseRef', 'baseCommit', 'title', 'resources'])
})
