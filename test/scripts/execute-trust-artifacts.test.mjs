// Tests for how the execute workflow trusts the report and verdict files its agents write.
// Each test runs the generated workflows/brigade-execute.js with an agent() stub, the same way
// execute-artifact-checks.test.mjs does, and reads the prompts the agents are given.
//   T1  a relative dishDir gives absolute report and verdict paths in every prompt, and the
//       returned ledger keeps the relative form
//   T2  an absolute dishDir passes through unchanged
//   T3  the probe and land prompts name the item-worktree copy and copy a valid one instead of
//       rebuilding, the logs say so, and a dish outside the repo gets no such step
//   T4  the land prompt adds a rebuilt report to reconstructed: in the same edit as status: done
//   T5  the probe's recovery command really copies only a valid worktree copy, and only when
//       the dish file is missing
//   T6  the land prompt's keep command moves an invalid report to the next free .invalid name
//   T7  the land prompt's report recovery also replaces an invalid dish report with a valid
//       worktree copy, keeping the invalid one as .replaced, and never touches a valid report
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

const REPO = '/path/to/repo'
const REL_DISH = '.brigade/dishes/dish'
const ABS_DISH = `${REPO}/${REL_DISH}`
const WORKTREE = `${REPO}/.brigade/worktrees/d--a`
const BRANCH = 'wip/d/a'

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })
const tempDir = (prefix) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  scratch.push(dir)
  return dir
}

const VERDICT_DOC = [
  '---', 'doc: verdict', 'schema: 1', 'dish: dish', 'item: a', 'role: inspector', 'model: m',
  'created: 2026-01-01T00:00:00Z', 'verdict: PASS', 'attempt_reviewed: 1', 'reran_gate: true',
  'findings: []', 'trivial_only: false', '---', '', '## Verdict', 'PASS', '', '## Findings', 'None.', '',
  '## Evidence check', 'Reran the gate.', '',
].join('\n')
const pass = (extra = {}) => ({ verdict: 'PASS', verdictPath: 'v', trivialOnly: false, findings: [], ...extra })
const hit = { exists: true, valid: true, detail: 'ok' }

// Runs the workflow for one item. `script` maps a label prefix to answers handed out in order;
// the last answer repeats. `args` overrides the run's args. Every agent call and log line is kept.
async function run(script = {}, args = {}) {
  const calls = []
  const logs = []
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  const answer = (prefix, fallback) => {
    const q = queues[prefix]
    if (!q || !q.length) return fallback
    return q.length > 1 ? q.shift() : q[0]
  }
  const agent = async (prompt, opts) => {
    const label = opts.label
    calls.push({ label, prompt })
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) return answer('steward-land:', { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] })
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: BRANCH, reportPath: 'r', filesChanged: ['x.js'], summary: 's' }
    if (label.startsWith('inspect:')) return answer('inspect:', pass())
    if (label.startsWith('probe:')) return answer('probe:', hit)
    if (label.startsWith('steward') || label.startsWith('commit:') || label.startsWith('transcribe:')) return { ok: true, detail: 'ok' }
    throw new Error(`unexpected agent call ${label}`)
  }
  const full = {
    dishDir: REL_DISH, repoRoot: REPO, now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['true'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
    ...args,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(full, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  const prompt = (re) => (calls.find((c) => re.test(c.label)) || {}).prompt
  return { ledger, item: ledger.items[0], calls, logs, prompt }
}

const flat = (s) => s.replace(/\s+/g, ' ')
// What is left of a prompt once every absolute dish path (in the dish or in the item worktree's
// copy of it) is taken out. Any dish path still in it was handed over relative.
const relativeLeft = (prompt) => prompt
  .replace(/\/path\/to\/repo(\/\.brigade\/worktrees\/d--a)?\/\.brigade\/dishes\/dish\//g, '')
  .includes(`${REL_DISH}/`)

test('T1: a relative dishDir gives absolute paths in the prompts and stays relative in the ledger', async () => {
  const { ledger, item, prompt } = await run({
    'steward-land:': [{ ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [`${ABS_DISH}/reports/a-cook.md`] }],
  })
  assert.equal(item.status, 'done')
  for (const re of [/^cook:/, /^inspect:/, /^probe:/, /^steward-land:/]) {
    const text = prompt(re)
    assert.ok(text, `no ${re} call`)
    assert.equal(relativeLeft(text), false, `${re} prompt still carries a relative dish path`)
  }
  assert.ok(prompt(/^cook:/).includes(`Write your cook report to: ${ABS_DISH}/reports/a-cook.md`))
  assert.ok(prompt(/^inspect:/).includes(`Cook's report: ${ABS_DISH}/reports/a-cook.md`))
  assert.ok(prompt(/^inspect:/).includes(`Write your verdict to: ${ABS_DISH}/reports/a-verdict.md`))
  assert.ok(prompt(/^probe:/).includes(`--json '${ABS_DISH}/reports/a-verdict.md'`))
  const land = prompt(/^steward-land:/)
  assert.ok(land.includes(`head -3 ${ABS_DISH}/reports/a-verdict.md and head -3 ${ABS_DISH}/reports/a-cook.md`))
  assert.ok(land.includes(`${ABS_DISH}/PLAN.md`))
  // The ledger gives back the form the caller passed.
  assert.equal(item.reportPath, `${REL_DISH}/reports/a-cook.md`)
  assert.equal(item.verdictPath, `${REL_DISH}/reports/a-verdict.md`)
  assert.deepEqual(item.reconstructed, [`${REL_DISH}/reports/a-cook.md`])
  for (const event of ledger.events.filter((e) => e.artifactPath)) {
    assert.ok(event.artifactPath.startsWith(`${REL_DISH}/`), JSON.stringify(event))
  }
})

test('T2: an absolute dishDir passes through unchanged', async () => {
  for (const dishDir of [ABS_DISH, '/path/to/elsewhere/dish']) {
    const { item, prompt } = await run({}, { dishDir })
    assert.equal(item.status, 'done', dishDir)
    assert.equal(item.reportPath, `${dishDir}/reports/a-cook.md`)
    assert.equal(item.verdictPath, `${dishDir}/reports/a-verdict.md`)
    assert.ok(prompt(/^cook:/).includes(`Write your cook report to: ${dishDir}/reports/a-cook.md`))
    assert.ok(prompt(/^probe:/).includes(`--json '${dishDir}/reports/a-verdict.md'`))
    assert.ok(prompt(/^steward-land:/).includes(`5. Update this item's status line in ${dishDir}/PLAN.md`))
  }
})

test('T3: the probe and land prompts copy a valid item-worktree copy instead of rebuilding', async () => {
  const verdictCopy = `${WORKTREE}/${REL_DISH}/reports/a-verdict.md`
  const reportCopy = `${WORKTREE}/${REL_DISH}/reports/a-cook.md`
  const { item, logs, prompt } = await run({
    'probe:': [{ ...hit, detail: `recovered: ${verdictCopy}` }],
    'steward-land:': [{ ok: true, detail: `kept: ${ABS_DISH}/reports/a-cook.md.replaced\nrecovered: ${reportCopy}\nlanded`, landedRange: 'a..b', reconstructed: [] }],
  })
  assert.equal(item.status, 'done')
  assert.deepEqual(item.reconstructed, [])

  const probe = prompt(/^probe:/)
  assert.ok(probe.includes(`[ -f '${verdictCopy}' ]`), 'the probe does not name the worktree copy')
  assert.ok(probe.includes(`[ ! -e '${ABS_DISH}/reports/a-verdict.md' ]`), 'the probe copies over an existing verdict')
  assert.ok(probe.includes("grep -q '^ok .*(verdict)$'"), 'the probe copies without the validator ok line')
  assert.ok(probe.includes('set -o noclobber'))
  assert.match(flat(probe), /never create, edit, move or delete any file/)
  assert.ok(probe.indexOf(`[ -f '${verdictCopy}' ]`) < probe.indexOf('awk '), 'the copy must run before the file is read')

  const land = prompt(/^steward-land:/)
  const copyAt = land.indexOf(`[ -f '${reportCopy}' ]`)
  assert.ok(copyAt >= 0, 'the land prompt does not name the worktree copy')
  assert.ok(land.includes("grep -q '^ok .*(report)$'"))
  assert.match(flat(land), /instead of rebuilding it/)
  assert.ok(copyAt < land.indexOf('REPORT RECONSTRUCTION:'), 'the copy must come before any rebuild')

  assert.ok(logs.some((l) => l.includes(`recovered a's verdict from the item worktree: ${verdictCopy}`)), logs.join('\n'))
  assert.ok(logs.some((l) => l.includes(`recovered a's report from the item worktree: ${reportCopy}`)), logs.join('\n'))
  assert.ok(logs.some((l) => l.includes(`the invalid report it replaced is kept as ${ABS_DISH}/reports/a-cook.md.replaced`)), logs.join('\n'))

  // A dish outside the repo has no copy in the worktree, so neither prompt looks for one.
  const outside = await run({}, { dishDir: '/path/to/elsewhere/dish' })
  assert.ok(!outside.prompt(/^probe:/).includes('worktree'), 'probe looks in the worktree for a dish outside the repo')
  assert.ok(!outside.prompt(/^steward-land:/).includes('/.brigade/dishes/'), 'land looks in the worktree for a dish outside the repo')
})

test('T4: the land prompt lists a rebuilt report under reconstructed: in the status edit', async () => {
  const { prompt } = await run()
  const land = prompt(/^steward-land:/)
  const step5 = flat(land.slice(land.indexOf('5. Update this item'), land.indexOf('6. Clean up')))
  assert.ok(step5.length > 0, 'no step 5 in the land prompt')
  assert.match(step5, /status: done/)
  assert.match(step5, /If you wrote the report reconstruction in step 1b, the same edit adds reports\/a-cook\.md to this item's reconstructed: list/)
  assert.match(step5, /occurs exactly once/)
})

// Pulls the one-line shell command that starts with `start` out of a prompt.
const commandFrom = (prompt, start) => {
  const line = prompt.split('\n').map((l) => l.trim()).find((l) => l.startsWith(start))
  assert.ok(line, `no command starting ${start}`)
  return line
}

test('T5: the probe recovery copies only a valid worktree copy, and only when the dish file is missing', async () => {
  const repo = tempDir('execute-trust-artifacts-')
  const worktree = `${repo}/.brigade/worktrees/d--a`
  const dish = `${repo}/${REL_DISH}`
  const target = `${dish}/reports/a-verdict.md`
  const copy = `${worktree}/${REL_DISH}/reports/a-verdict.md`
  fs.mkdirSync(path.dirname(copy), { recursive: true })
  const { prompt } = await run({}, { repoRoot: repo, validator: VALIDATE })
  const command = commandFrom(prompt(/^probe:/), `if [ ! -e '${target}' ]`)
  const sh = () => spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', cwd: repo })

  // An invalid copy is left where it is.
  fs.writeFileSync(copy, VERDICT_DOC.replace('reran_gate: true\n', ''))
  let r = sh()
  assert.match(r.stdout, /no worktree copy used/, r.stdout + r.stderr)
  assert.equal(fs.existsSync(target), false)

  // A valid copy is copied over when the dish has no verdict.
  fs.writeFileSync(copy, VERDICT_DOC)
  r = sh()
  assert.equal(r.stdout.trim(), `recovered: ${copy}`, r.stdout + r.stderr)
  assert.equal(fs.readFileSync(target, 'utf8'), VERDICT_DOC)

  // A verdict already in the dish is never written over.
  fs.writeFileSync(target, 'theirs\n')
  r = sh()
  assert.match(r.stdout, /no worktree copy used/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'theirs\n')
})

test('T6: an invalid report moves to the next free .invalid name before a rebuild', async () => {
  const repo = tempDir('execute-trust-artifacts-')
  const report = `${repo}/${REL_DISH}/reports/a-cook.md`
  fs.mkdirSync(path.dirname(report), { recursive: true })
  const { prompt } = await run({}, { repoRoot: repo })
  const command = commandFrom(prompt(/^steward-land:/), `if [ -e '${report}' ]; then k=`)
  const sh = () => spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', cwd: repo })
  for (const [n, name] of [[1, 'a-cook.md.invalid'], [2, 'a-cook.md.invalid-2'], [3, 'a-cook.md.invalid-3']]) {
    fs.writeFileSync(report, `bad ${n}\n`)
    const r = sh()
    assert.equal(r.stdout.trim(), `kept: ${path.dirname(report)}/${name}`, r.stdout + r.stderr)
    assert.equal(fs.readFileSync(`${path.dirname(report)}/${name}`, 'utf8'), `bad ${n}\n`)
    assert.equal(fs.existsSync(report), false)
  }
  // With no report there, it moves nothing.
  assert.equal(sh().stdout.trim(), '')
})

// A cook report that brigade-validate accepts, for item a in a dish named dish.
const REPORT_DOC = (summary = 'Made the widget.') => [
  '---', 'doc: report', 'schema: 1', 'dish: dish', 'item: a', 'role: cook', 'model: m',
  'created: 2026-01-01T00:00:00Z', 'status: done', 'attempt: 1', 'branch: wip/d/a',
  'files_changed: []', 'commands: []', '---', '## Summary', summary, '', '## Evidence', 'ok 1 - widget', '# pass 1', '',
  '## Decisions', 'None.', '', '## Out of scope', 'Nothing.', '',
].join('\n')

test('T7: the land recovery replaces an invalid dish report with a valid worktree copy', async () => {
  const repo = tempDir('execute-trust-artifacts-')
  const worktree = `${repo}/.brigade/worktrees/d--a`
  const report = `${repo}/${REL_DISH}/reports/a-cook.md`
  const copy = `${worktree}/${REL_DISH}/reports/a-cook.md`
  fs.mkdirSync(path.dirname(copy), { recursive: true })
  fs.mkdirSync(path.dirname(report), { recursive: true })
  const { prompt } = await run({}, { repoRoot: repo, validator: VALIDATE })
  const land = prompt(/^steward-land:/)
  assert.match(flat(land), /Report missing or invalid: first look for the cook's own report/)
  const command = commandFrom(land, `if [ -e '${report}' ] && `)
  const sh = () => spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', cwd: repo })
  const validates = (file) => spawnSync(process.execPath, [VALIDATE, file], { encoding: 'utf8' }).stdout

  // The copy is checked before anything moves: an invalid copy leaves the dish report alone.
  fs.writeFileSync(copy, 'not a report\n')
  fs.writeFileSync(report, 'bad 1\n')
  let r = sh()
  assert.match(r.stdout, /no worktree copy used/, r.stdout + r.stderr)
  assert.equal(fs.readFileSync(report, 'utf8'), 'bad 1\n')
  assert.equal(fs.existsSync(`${report}.replaced`), false)

  // An invalid dish report moves aside and the valid copy takes its place, with no rebuild.
  fs.writeFileSync(copy, REPORT_DOC())
  r = sh()
  assert.match(r.stdout, new RegExp(`kept: ${report}\\.replaced\n`), r.stdout + r.stderr)
  assert.match(r.stdout, new RegExp(`recovered: ${copy}$`, 'm'))
  assert.equal(fs.readFileSync(report, 'utf8'), REPORT_DOC())
  assert.equal(fs.readFileSync(`${report}.replaced`, 'utf8'), 'bad 1\n')
  // The recovered report is the cook's own, so it must not read as a rebuild to the validator.
  assert.match(validates(report), /^ok .*\(report\)$/m, validates(report))

  // A second invalid report takes the next free name.
  fs.writeFileSync(report, 'bad 2\n')
  r = sh()
  assert.match(r.stdout, new RegExp(`kept: ${report}\\.replaced-2\n`), r.stdout + r.stderr)
  assert.equal(fs.readFileSync(`${report}.replaced-2`, 'utf8'), 'bad 2\n')

  // A missing dish report is copied in with nothing to keep.
  fs.rmSync(report)
  r = sh()
  assert.equal(r.stdout.trim(), `recovered: ${copy}`, r.stdout + r.stderr)

  // A dish report that already validates is never replaced.
  fs.writeFileSync(report, REPORT_DOC('The cook wrote this one in the dish.'))
  r = sh()
  assert.match(r.stdout, /no worktree copy used/)
  assert.equal(fs.readFileSync(report, 'utf8'), REPORT_DOC('The cook wrote this one in the dish.'))
  assert.equal(fs.existsSync(`${report}.replaced-3`), false)
})
