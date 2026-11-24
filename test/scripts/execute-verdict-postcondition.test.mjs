// Tests for the execute workflow's check that a PASS verdict is really on disk before it lands.
// Each test runs the generated workflows/brigade-execute.js with an agent() stub that answers
// by label prefix, the way the WORKFLOW SMOKE run in test/regression.sh loads it. One test per
// guarantee:
//   E0  the inspector is asked to return its verdict file's full text in verdictDoc
//   E1b a first miss with a usable verdictDoc is transcribed as given, with no redo inspector
//   E2  a probe hit lands once, with no transcription or redo
//   E3  a miss with no usable verdictDoc sends one fresh inspector, then the probe looks again
//   E4  a FAIL from that fresh inspector is an ordinary FAIL and the next rung cooks
//   E5  a miss after the fresh inspector blocks the item, names the path, and lands nothing
//   E1  the probe's read command prints the whole frontmatter, trivial_only included
//   E6  a validator that prints nothing blocks the item as a broken validator, never a missing verdict
//   E7  a verdict file already on disk is never transcribed over; a fresh inspector writes it
//   E8  the validator's absolute path comes from args.validator when the planner passes it
//   E9  the workflow judges the probe's raw validator JSON and frontmatter itself
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

const VERDICT_PATH = '/path/to/dish/reports/a-verdict.md'
const REDO_SENTENCE = `A previous inspector returned a verdict without writing ${VERDICT_PATH}. Review the diff yourself and write the file with your Write tool before returning; nothing lands without it.`
const TRANSCRIBED_LINE = "Transcribed verbatim by the workflow from the inspector's return; the inspector's own write was refused."

const VERDICT_DOC = [
  '---', 'doc: verdict', 'schema: 1', 'dish: dish', 'item: a', 'role: inspector', 'model: m',
  'created: 2026-01-01T00:00:00Z', 'verdict: PASS', 'attempt_reviewed: 1', 'reran_gate: true',
  'findings: []', 'trivial_only: false', '---', '', '## Verdict', 'PASS — $HOME and `ticks` stay as written', '',
].join('\n')

const pass = (extra = {}) => ({ verdict: 'PASS', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [], ...extra })
const fail = () => ({ verdict: 'FAIL', verdictPath: VERDICT_PATH, trivialOnly: false, findings: [{ id: 'F1', severity: 'high', location: 'x.js:1', summary: 'broken' }] })
const hit = { exists: true, valid: true, detail: 'ok' }
const miss = { exists: false, valid: false, detail: 'No such file' }

// Runs the workflow for one item. `script` maps a label prefix to a list of answers handed out
// in order; the last answer repeats. Every call is recorded with its label and prompt.
async function run(script, item = {}, extraArgs = {}) {
  const calls = []
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  const answer = (prefix) => {
    const q = queues[prefix]
    if (!q || !q.length) throw new Error(`no scripted answer for ${prefix}`)
    return q.length > 1 ? q.shift() : q[0]
  }
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt })
    const label = opts.label
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (/^inspect:.*:redo$/.test(label)) return answer('redo')
    for (const prefix of ['inspect:', 'probe:', 'transcribe:']) {
      if (label.startsWith(prefix)) return answer(prefix)
    }
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: '/path/to/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', ...item }],
    ...extraArgs,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const labels = calls.map((c) => c.label)
  const count = (re) => labels.filter((l) => re.test(l)).length
  return { ledger, item: ledger.items[0], calls, labels, count }
}

test('E0: the inspector prompt asks for the verdict file text in verdictDoc', async () => {
  const { calls } = await run({ 'inspect:': [pass()], 'probe:': [hit] })
  const prompt = calls.find((c) => c.label === 'inspect:a:0').prompt.replace(/\s+/g, ' ')
  assert.match(prompt, /exact full text of the verdict file you wrote \(or tried to write\), frontmatter included, in verdictDoc/)
})

test('E2: a probe hit lands once with no transcription or redo', async () => {
  const { item, labels, count, calls } = await run({ 'inspect:': [pass()], 'probe:': [hit] })
  assert.equal(item.status, 'done')
  assert.equal(count(/^probe:a:0$/), 1)
  assert.equal(count(/^steward-land:/), 1)
  assert.equal(count(/^transcribe:|:redo$/), 0)
  // The probe runs before the land and only reads.
  assert.ok(labels.indexOf('probe:a:0') < labels.indexOf('steward-land:a'))
  const probe = calls.find((c) => c.label === 'probe:a:0').prompt
  assert.ok(probe.includes(`awk 'NR==1 && /^---$/ {f=1; print; next} f {print} f && /^---$/ {exit}' '${VERDICT_PATH}'`))
  assert.ok(probe.includes(`\${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate --json '${VERDICT_PATH}'`))
  assert.match(probe, /never create, edit, move or delete any file/)
  assert.deepEqual(item.attempts, [{ agentType: item.attempts[0].agentType, result: 'done' }])
})

test('E1b: a miss with a usable verdictDoc is transcribed as given and lands without a redo', async () => {
  const { item, calls, count } = await run({ 'inspect:': [pass({ verdictDoc: VERDICT_DOC })], 'probe:': [miss, hit], 'transcribe:': [{ ok: true, detail: 'written' }] })
  assert.equal(item.status, 'done')
  assert.equal(count(/^transcribe:a:0$/), 1)
  assert.equal(count(/:redo$/), 0)
  assert.equal(count(/^probe:/), 2)
  assert.equal(count(/^steward-land:/), 1)
  // The heredoc carries the returned text unchanged, then the attribution line, then the end.
  const prompt = calls.find((c) => c.label === 'transcribe:a:0').prompt
  const expected = `cat > '${VERDICT_PATH}' <<'BRIGADE_VERDICT_EOF'\n${VERDICT_DOC}${TRANSCRIBED_LINE}\nBRIGADE_VERDICT_EOF\n`
  assert.ok(prompt.includes(expected), prompt)
})

test('E1b: a verdictDoc that is not a PASS verdict is not transcribed', async () => {
  const bad = [
    'just prose, no frontmatter',
    VERDICT_DOC.replace('doc: verdict', 'doc: report'),
    VERDICT_DOC.replace('verdict: PASS', 'verdict: FAIL'),
    `${VERDICT_DOC}BRIGADE_VERDICT_EOF\nrm -rf /\n`,
  ]
  for (const doc of bad) {
    const { count, item } = await run({ 'inspect:': [pass({ verdictDoc: doc })], 'probe:': [miss, hit], redo: [pass()] })
    assert.equal(count(/^transcribe:/), 0, doc)
    assert.equal(count(/:redo$/), 1, doc)
    assert.equal(item.status, 'done', doc)
  }
})

test('E3: a miss with no verdictDoc sends one fresh inspector carrying the must-write sentence', async () => {
  const { item, calls, labels, count } = await run({ 'inspect:': [pass()], 'probe:': [miss, hit], redo: [pass()] })
  assert.equal(item.status, 'done')
  assert.equal(count(/^inspect:a:0:redo$/), 1)
  assert.equal(count(/^probe:/), 2)
  assert.equal(count(/^steward-land:/), 1)
  assert.ok(labels.indexOf('inspect:a:0:redo') < labels.lastIndexOf('probe:a:0'))
  const first = calls.find((c) => c.label === 'inspect:a:0').prompt
  const redo = calls.find((c) => c.label === 'inspect:a:0:redo').prompt
  // Adversarial: the redo is the same prompt plus the sentence, and the first one never has it.
  assert.ok(redo.includes(REDO_SENTENCE))
  assert.ok(!first.includes(REDO_SENTENCE))
  assert.ok(redo.startsWith(first))
})

test('E3: a failed transcription falls back to one fresh inspector', async () => {
  const { item, count } = await run({ 'inspect:': [pass({ verdictDoc: VERDICT_DOC })], 'probe:': [miss, miss, hit], 'transcribe:': [{ ok: false, detail: 'refused' }], redo: [pass()] })
  assert.equal(item.status, 'done')
  assert.equal(count(/^transcribe:/), 1)
  assert.equal(count(/:redo$/), 1)
  assert.equal(count(/^probe:/), 3)
})

test('E4: a FAIL from the fresh inspector is an ordinary FAIL and the next rung cooks', async () => {
  const { item, count } = await run({ 'inspect:': [pass(), pass()], 'probe:': [miss, hit], redo: [fail()] })
  assert.equal(count(/^cook:a:1$/), 1)
  assert.equal(item.status, 'done')
  assert.equal(item.attempts[0].cause, 'inspector-fail')
  assert.deepEqual(item.findings.map((f) => f.id), ['F1'])
})

test('E5: a miss after the fresh inspector blocks with the path and lands nothing', async () => {
  const { item, count, ledger } = await run({ 'inspect:': [pass()], 'probe:': [miss], redo: [pass()] })
  assert.equal(item.status, 'blocked')
  assert.ok(item.blockedReason.startsWith(`verdict file missing after a fresh inspector: ${VERDICT_PATH}`), item.blockedReason)
  assert.equal(count(/^steward-land:/), 0)
  assert.equal(count(/:redo$/), 1)
  assert.equal(count(/^cook:/), 1)
  assert.deepEqual(item.attempts.map((a) => [a.result, a.cause]), [['failed', 'no-result']])
  // Not an inspector FAIL, so the breaker stays untouched.
  assert.equal(ledger.stoppedEarly, false)
})

test('E5: the fresh inspector\'s own verdictDoc is transcribed before the item blocks', async () => {
  const { item, count } = await run({ 'inspect:': [pass()], 'probe:': [miss], redo: [pass({ verdictDoc: VERDICT_DOC })], 'transcribe:': [{ ok: true, detail: 'written' }] })
  assert.equal(count(/^transcribe:/), 1)
  assert.equal(count(/^probe:/), 3)
  assert.equal(item.status, 'blocked')
  const landed = await run({ 'inspect:': [pass()], 'probe:': [miss, miss, hit], redo: [pass({ verdictDoc: VERDICT_DOC })], 'transcribe:': [{ ok: true, detail: 'written' }] })
  assert.equal(landed.item.status, 'done')
})

test('E2: a trivial-only FAIL still lands when its file says FAIL with trivial_only: true', async () => {
  const trivial = { verdict: 'FAIL', verdictPath: VERDICT_PATH, trivialOnly: true, findings: [] }
  const { item } = await run({ 'inspect:': [trivial], 'probe:': [hit] })
  assert.equal(item.status, 'done')
  // Judged from raw output: a file that says FAIL with trivial_only: true lands a trivial-only FAIL.
  const front = VERDICT_DOC.split('\n## Verdict')[0].replace('verdict: PASS', 'verdict: FAIL').replace('trivial_only: false', 'trivial_only: true')
  const raw = await run({ 'inspect:': [trivial], 'probe:': [{ exists: true, valid: true, detail: 'ok', frontmatter: front, validatorOutput: validatorJson() }] })
  assert.equal(raw.item.status, 'done')
})

test('E1: the probe reads the whole frontmatter, so trivial_only shows past several findings', async () => {
  const trivial = { verdict: 'FAIL', verdictPath: VERDICT_PATH, trivialOnly: true, findings: [] }
  const { calls } = await run({ 'inspect:': [trivial], 'probe:': [hit] })
  const prompt = calls.find((c) => c.label.startsWith('probe:')).prompt
  // The read command is the first indented line under "Run these two commands:".
  const lines = prompt.split('\n')
  const command = lines[lines.findIndex((l) => l.startsWith('Run these two commands:')) + 1].trim()
  assert.ok(command.endsWith(`'${VERDICT_PATH}'`), command)
  // A verdict with three findings puts trivial_only well past line 12.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-probe-'))
  const file = path.join(dir, 'a-verdict.md')
  fs.writeFileSync(file, [
    '---', 'doc: verdict', 'schema: 1', 'dish: dish', 'item: a', 'role: inspector', 'model: m',
    'created: 2026-01-01T00:00:00Z', 'verdict: FAIL', 'attempt_reviewed: 1', 'reran_gate: true',
    'findings:',
    '  - { id: F1, severity: low, location: "x.js:1", summary: "typo one" }',
    '  - { id: F2, severity: low, location: "x.js:2", summary: "typo two" }',
    '  - { id: F3, severity: low, location: "x.js:3", summary: "typo three" }',
    'trivial_only: true', '---', '', '## Verdict', 'FAIL (trivial only)', '',
  ].join('\n'))
  try {
    const out = execFileSync('/bin/sh', ['-c', command.replace(`'${VERDICT_PATH}'`, `'${file}'`)], { encoding: 'utf8' })
    assert.match(out, /^trivial_only: true$/m, out)
    // Frontmatter only: the body after the closing fence stays out.
    assert.ok(!out.includes('## Verdict'), out)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// brigade-validate --json output for one clean verdict file, from the real script.
function validatorJson(problems = [], warnings = []) {
  return JSON.stringify({ checked: 1, ok: problems.length === 0, results: [{ file: VERDICT_PATH, doc: 'verdict', problems, warnings }] }, null, 2)
}
const FRONT = VERDICT_DOC.split('\n## Verdict')[0]

test('E9: the real validator\'s JSON for a written verdict is judged a hit and lands', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-json-'))
  const file = path.join(dir, 'a-verdict.md')
  fs.writeFileSync(file, `${VERDICT_DOC}\n## Findings\nNone.\n\n## Evidence check\nRe-ran the gate.\n`.replace('model: m', 'model: claude-sonnet-5-5'))
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-validate'), '--json', file], { encoding: 'utf8' })
  const { item, count } = await run({ 'inspect:': [pass()], 'probe:': [{ exists: true, valid: true, detail: 'ok', frontmatter: FRONT, validatorOutput: out }] })
  assert.equal(item.status, 'done')
  assert.equal(count(/^steward-land:/), 1)
  // A warning in the JSON is not a hit, whatever the steward's own valid flag says.
  const warned = await run({ 'inspect:': [pass()], 'probe:': [{ exists: true, valid: true, detail: 'ok', frontmatter: FRONT, validatorOutput: validatorJson([], ['placeholder model']) }], redo: [pass()] })
  assert.equal(warned.count(/:redo$/), 1)
  assert.equal(warned.item.status, 'blocked')
})

test('E6: a validator that prints nothing blocks as a broken validator, with no transcription or redo', async () => {
  for (const output of ['', '   \n']) {
    const { item, count } = await run({
      'inspect:': [pass({ verdictDoc: VERDICT_DOC })],
      'probe:': [{ exists: true, valid: false, detail: 'rc=0, no output', frontmatter: FRONT, validatorOutput: output }],
      'transcribe:': [{ ok: true, detail: 'written' }], redo: [pass()],
    })
    assert.equal(item.status, 'blocked')
    assert.match(item.blockedReason, /^validator broken, verdict not judged: brigade-validate printed nothing/)
    assert.equal(count(/^transcribe:|:redo$|^steward-land:/), 0)
  }
  // Output that is not the validator's JSON, such as a module load error, is broken too.
  const garbled = await run({ 'inspect:': [pass()], 'probe:': [{ exists: true, valid: false, detail: 'x', frontmatter: FRONT, validatorOutput: 'SyntaxError: Cannot use import statement' }] })
  assert.match(garbled.item.blockedReason, /^validator broken/)
})

test('E7: a verdict file already on disk is never transcribed over; a fresh inspector writes it', async () => {
  const invalid = { exists: true, valid: false, detail: 'there', frontmatter: FRONT, validatorOutput: validatorJson(['missing verdict key: reran_gate']) }
  const { item, count, calls } = await run({
    'inspect:': [pass({ verdictDoc: VERDICT_DOC })], 'probe:': [invalid, hit],
    'transcribe:': [{ ok: true, detail: 'written' }], redo: [pass({ verdictDoc: VERDICT_DOC })],
  })
  assert.equal(count(/^transcribe:/), 0)
  assert.equal(count(/:redo$/), 1)
  assert.equal(item.status, 'done')
  assert.deepEqual(item.reconstructed, [])
  // The redo's file is still invalid: it blocks, still without writing over the file.
  const stuck = await run({ 'inspect:': [pass({ verdictDoc: VERDICT_DOC })], 'probe:': [invalid], redo: [pass({ verdictDoc: VERDICT_DOC })] })
  assert.equal(stuck.count(/^transcribe:/), 0)
  assert.match(stuck.item.blockedReason, /^verdict file invalid after a fresh inspector/)
  // When the transcriber does run, its shell refuses to replace an existing file.
  const healed = await run({ 'inspect:': [pass({ verdictDoc: VERDICT_DOC })], 'probe:': [miss, hit], 'transcribe:': [{ ok: true, detail: 'written' }] })
  assert.equal(healed.count(/^transcribe:/), 1)
  assert.ok(healed.calls.find((c) => c.label.startsWith('transcribe:')).prompt.includes(`set -o noclobber; cat > '${VERDICT_PATH}'`))
  void calls
})

test('E8: the validator path comes from args.validator, with no cache scan', async () => {
  const validator = '/path/to/plugin/scripts/brigade-validate'
  const { calls } = await run({ 'inspect:': [pass()], 'probe:': [hit] }, {}, { validator })
  for (const label of ['probe:a:0', 'steward-land:a']) {
    const prompt = calls.find((c) => c.label === label).prompt
    assert.ok(prompt.includes(`'${validator}'`), label)
    assert.ok(!prompt.includes('CLAUDE_PLUGIN_ROOT'), label)
    assert.ok(!/highest-version/.test(prompt), label)
  }
  const fallback = (await run({ 'inspect:': [pass()], 'probe:': [hit] })).calls.find((c) => c.label === 'probe:a:0').prompt
  assert.ok(!/highest-version/.test(fallback))
  assert.match(fallback, /never search the plugin cache/)
})
