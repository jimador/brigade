// Tests for the review workflow taking a set of stored outputs as its subject instead of a git
// range. Each test runs the generated workflow with an agent() stub that answers by label, the
// way research-review-transcription.test.mjs does. One test per guarantee:
//   O1  a folder outside the dish folder and the store root is refused before any agent runs
//   O2  a steward that finds the real path outside both roots stops the review, no reviewer runs
//   O3  no resolve git step, no worktree cleanup, and no prompt anywhere runs git
//   O4  station review.lenses become the dimensions; without them the eight are used
//   O5  git-range reviews keep the eight dimensions even when the station has lenses
//   O6  outputsRead metadata marks media "not read: metadata only" and says not to open it;
//       full or unset does not
//   O7  the report records input { kind: outputs, ref } and range: none
// Run with node --test test/scripts/*.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const REVIEW = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-review.js'), 'utf8').replace('export const meta', 'const meta')

// Fills every required key from its schema, so phases a test does not care about still get a
// well-formed answer.
function fill(schema) {
  const out = {}
  const props = (schema && schema.properties) || {}
  for (const key of (schema && schema.required) || []) {
    const p = props[key] || {}
    if (p.enum) out[key] = p.enum[0]
    else if (p.type === 'array') out[key] = []
    else if (p.type === 'boolean') out[key] = true
    else if (p.type === 'integer' || p.type === 'number') out[key] = 1
    else if (p.type === 'object') out[key] = {}
    else out[key] = 'stub'
  }
  return out
}

async function run(args, answers = {}) {
  const calls = []
  const logs = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt })
    for (const [prefix, fn] of Object.entries(answers)) {
      if (opts.label.startsWith(prefix)) return fn(prompt, opts)
    }
    return fill(opts.schema)
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', REVIEW)
  const result = await fn(args, () => {}, (m) => logs.push(String(m)), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { result, calls, logs, labels: calls.map((c) => c.label) }
}

const REPO = '/path/to/repo'
const DISH = '/path/to/repo/.brigade/dishes/acme-1'
const FOLDER = DISH + '/renders'
const STORE_LOOKUP = '"' + '$' + '{CLAUDE_PLUGIN_ROOT}/scripts/brigade-store" get <id>'
const base = (input, extra = {}) => ({
  repoRoot: REPO, now: '2026-01-01T00:00:00Z', tier: 'three-star', mainLine: 'main', reviewSlug: 'rv',
  input, dishDir: DISH, boardConfigured: false, overrides: {}, promptOverrides: {}, ...extra,
})
const listing = () => ({
  ok: true, detail: 'listed', realFolder: FOLDER, realDishDir: DISH, realStoreRoot: REPO + '/.brigade/store',
  files: [{ path: FOLDER + '/clip.mp4', id: '' }, { path: FOLDER + '/manifest.json', id: '' }, { path: FOLDER + '/metrics.csv', id: '' }],
})
const outputsInput = { kind: 'outputs', folder: FOLDER }
const STATION_LENSES = [
  { id: 'continuity', title: 'Continuity', lens: 'Does each shot match the one before it?' },
  { id: 'loudness', title: 'Loudness', lens: 'Does the audio stay inside the target loudness?' },
]
const withStation = (review) => ({ config: { review } })
const reviewPrompts = (calls) => calls.filter((c) => c.label.startsWith('review:') || c.label.startsWith('verify:'))
const reportDoc = (calls) => calls.find((c) => c.label === 'report-write').prompt.split('\nBEGIN UNTRUSTED\n')[1].split('\nEND UNTRUSTED')[0]
const blocking = () => ({ findings: [{ id: 'F1', severity: 'blocking', location: 'clip.mp4@00:03.2', summary: 'a dropped frame', dimension: 'continuity', fix: 'no frame may drop', verify: 'step through it' }] })

test('O1: a folder outside the dish folder and the store root is refused before any agent runs', async () => {
  for (const folder of ['/path/to/elsewhere', DISH + '/../../../../etc', DISH + '-other/x', '../outside']) {
    const { result, labels } = await run(base({ kind: 'outputs', folder }))
    assert.deepEqual(labels, [], folder)
    assert.match(result.error, /^refused: .* is outside the dish folder and the store root$/, folder)
    assert.equal(result.reportPath, null)
  }
  // The store root counts as an allowed root, by default under the repo.
  const inStore = await run(base({ kind: 'outputs', folder: REPO + '/.brigade/store/obj' }), { 'steward-outputs': listing })
  assert.equal(inStore.labels[0], 'steward-outputs')
  const noSubject = await run(base({ kind: 'outputs' }))
  assert.deepEqual(noSubject.labels, [])
  assert.match(noSubject.result.error, /at least one of ids or folder/)
  const badId = await run(base({ kind: 'outputs', ids: ['ok-1', 'x; rm -rf /'] }))
  assert.deepEqual(badId.labels, [])
  assert.match(badId.result.error, /not a stored object id/)
})

test('O2: a real path outside both roots stops the review with no reviewer dispatched', async () => {
  const refusal = 'refused: ' + FOLDER + ' is outside the dish folder and the store root'
  // The steward refuses on its own.
  const said = await run(base(outputsInput), { 'steward-outputs': () => ({ ok: false, error: refusal }) })
  assert.deepEqual(said.labels, ['steward-outputs'])
  assert.equal(said.result.error, refusal)
  // The steward missed a symlink escape: the workflow checks the real path itself.
  const missed = await run(base(outputsInput), { 'steward-outputs': () => ({ ...listing(), realFolder: '/path/to/secret' }) })
  assert.deepEqual(missed.labels, ['steward-outputs'])
  assert.equal(missed.result.error, refusal)
  const prompt = said.calls[0].prompt
  assert.ok(prompt.includes("(cd '" + FOLDER + "' && pwd -P)"), prompt)
  assert.ok(prompt.includes(refusal), 'the steward is given the exact refusal message')
})

test('O3: an outputs review runs no git: no resolve step, no cleanup, no git in any prompt', async () => {
  const { calls, labels, result } = await run(base(outputsInput), { 'steward-outputs': listing, 'review:': blocking })
  assert.ok(!labels.includes('steward-resolve'))
  assert.ok(!labels.includes('steward-cleanup'))
  assert.ok(labels.some((l) => l.startsWith('verify:')), 'the verify pass ran, so its prompt is checked too')
  for (const c of calls) assert.doesNotMatch(c.prompt, /\bgit\s/, c.label)
  assert.ok(reviewPrompts(calls).length > 0)
  assert.equal(result.reportPath, REPO + '/.brigade/reviews/rv/report.md')
})

test('O4: station lenses become the dimensions, and the eight are used without them', async () => {
  const station = await run(base(outputsInput, { overrides: withStation({ lenses: STATION_LENSES }) }), { 'steward-outputs': listing })
  const stationLabels = station.labels.filter((l) => l.startsWith('review:'))
  assert.deepEqual(stationLabels.sort(), ['review:continuity', 'review:loudness'])
  const lensPrompt = station.calls.find((c) => c.label === 'review:continuity').prompt
  assert.ok(lensPrompt.includes('### Continuity (dimension id: "continuity")\n\nDoes each shot match the one before it?'))

  const plain = await run(base(outputsInput), { 'steward-outputs': listing })
  const eight = ['architecture', 'correctness', 'duplication', 'maintainability', 'product', 'reuse', 'security', 'tests']
  assert.deepEqual(plain.labels.filter((l) => l.startsWith('review:')).map((l) => l.slice(7)).sort(), eight)
})

test('O5: a branch review keeps the eight dimensions even when the station has lenses', async () => {
  const resolve = () => ({ ok: true, base: 'a', head: 'b', range: 'a..b', worktreePath: '/path/to/wt', prTitle: '', prBody: '' })
  const { labels } = await run(base({ kind: 'branch', ref: 'feat/x' }, { overrides: withStation({ lenses: STATION_LENSES }) }), { 'steward-resolve': resolve })
  assert.equal(labels[0], 'steward-resolve')
  assert.ok(labels.includes('steward-cleanup'))
  const dims = labels.filter((l) => l.startsWith('review:')).map((l) => l.slice(7))
  assert.equal(dims.length, 8)
  assert.ok(!dims.includes('continuity'))
})

test('O6: metadata reading marks media files and forbids opening them; full or unset does not', async () => {
  const meta = await run(base(outputsInput, { overrides: withStation({ outputsRead: 'metadata' }) }), { 'steward-outputs': listing, 'review:': blocking })
  for (const c of reviewPrompts(meta.calls)) {
    assert.ok(c.prompt.includes(FOLDER + '/clip.mp4 (not read: metadata only)'), c.label)
    assert.ok(c.prompt.includes(FOLDER + '/manifest.json\n'), c.label + ': text files carry no note')
    assert.match(c.prompt, /Do not open media files/, c.label)
    assert.match(c.prompt, /never open, read, play, decode/, c.label)
  }
  for (const overrides of [{}, withStation({ outputsRead: 'full' })]) {
    const full = await run(base(outputsInput, { overrides }), { 'steward-outputs': listing, 'review:': blocking })
    const prompts = reviewPrompts(full.calls)
    assert.ok(prompts.length > 0)
    for (const c of prompts) {
      assert.ok(c.prompt.includes(FOLDER + '/clip.mp4\n'), c.label)
      assert.doesNotMatch(c.prompt, /metadata only|Do not open media/, c.label)
    }
  }
})

test('O7: the report records the outputs input and range: none', async () => {
  const folderRun = await run(base(outputsInput), { 'steward-outputs': listing, 'review:': blocking, 'verify:': () => ({ refuted: false, note: 'holds' }) })
  const doc = reportDoc(folderRun.calls)
  assert.match(doc, /^input: \{ kind: outputs, ref: "\/path\/to\/repo\/\.brigade\/dishes\/acme-1\/renders" \}$/m)
  assert.match(doc, /^range: none$/m)
  assert.match(doc, /location: "clip\.mp4@00:03\.2".*files: \[clip\.mp4\]/)

  const idsRun = await run(base({ kind: 'outputs', ids: ['obj-1', 'obj-2'] }), {
    'steward-outputs': () => ({ ok: true, detail: 'store missing', realStoreRoot: REPO + '/.brigade/store', files: [{ path: '', id: 'obj-1' }, { path: '', id: 'obj-2' }] }),
  })
  assert.match(reportDoc(idsRun.calls), /^input: \{ kind: outputs, ref: "obj-1, obj-2" \}$/m)
  const steward = idsRun.calls[0].prompt
  assert.ok(steward.includes(STORE_LOOKUP), steward)
  const review = idsRun.calls.find((c) => c.label.startsWith('review:')).prompt
  assert.ok(review.includes('- stored object obj-1: no stored path was found'))
})
