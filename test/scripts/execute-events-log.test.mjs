// Tests for the event log execute writes to the dish's events.jsonl. The workflow has no file
// access, so one steward runs a command the workflow wrote; these tests take that command from
// the steward's prompt and run it for real. One test per guarantee:
//   L1  with eventLog: true, one steward appends every line, each with v 1 and the run stamp
//   L2  seq carries on from the last line already in the file, so a resumed dish never repeats one
//   L3  a { file } sink gets the same lines; a failing sink still leaves events.jsonl written and
//       the dish done, with one warning
//   L4  without eventLog, no steward is sent
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8')
  .replace('export const meta', 'const meta')

// Runs the generated execute workflow with an agent() stub. `answers` can override the stub's
// answer by label prefix; every call is recorded with its label, prompt and options.
async function run(extraArgs = {}, answers = {}) {
  const calls = []
  const logs = []
  const agent = async (prompt, opts) => {
    calls.push({ label: opts.label, prompt, opts })
    const label = opts.label
    for (const prefix of Object.keys(answers)) {
      if (label.startsWith(prefix)) {
        const a = answers[prefix]
        if (a instanceof Error) throw a
        return typeof a === 'function' ? a(prompt, opts) : a
      }
    }
    if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
    if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
    if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
    if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/path/to/dish/reports/a-verdict.md', trivialOnly: false, findings: [] }
    if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
    if (label.startsWith('busser:')) return { ok: true, detail: 'nothing to remove' }
    throw new Error(`unexpected agent call ${label}`)
  }
  const args = {
    dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
    deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 1, overrides: {}, promptOverrides: {},
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P' }],
    ...extraArgs,
  }
  const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
  const ledger = await fn(args, () => {}, (line) => logs.push(line), agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
  return { ledger, calls, logs, labels: calls.map((c) => c.label) }
}

const appendCommand = (prompt) => {
  const start = prompt.indexOf("node -e '")
  const end = prompt.indexOf('BRIGADE_EVENTS_EOF\n', prompt.indexOf("<<'BRIGADE_EVENTS_EOF'") + 30)
  return prompt.slice(start, end + 'BRIGADE_EVENTS_EOF'.length) + '\n'
}
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'events-log-')))
const readLines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))

async function runAndAppend(dir, extra = {}, answers = {}) {
  let output = null
  // The command names the dish's events.jsonl; point it at a temp folder to run it.
  const target = dir + '/dishes/dish/events.jsonl'
  const result = await run({ eventLog: true, ...extra }, {
    'events:append': (prompt) => {
      const command = appendCommand(prompt).replace("'/path/to/repo/.brigade/dishes/dish/events.jsonl'", () => "'" + target + "'")
      assert.ok(command.includes(target))
      output = execFileSync('bash', ['-c', command], { encoding: 'utf8' })
      return { ok: true, detail: output }
    },
    ...answers,
  })
  return { ...result, output }
}

test('L1: one steward appends every line with v 1', async () => {
  const dir = temp()
  const { labels, ledger, output } = await runAndAppend(dir)
  assert.equal(labels.filter((l) => l === 'events:append').length, 1)
  assert.equal(labels.at(-1), 'events:append')
  const lines = readLines(dir + '/dishes/dish/events.jsonl')
  assert.deepEqual(lines.map((l) => [l.seq, l.event]), [[1, 'dispatched'], [2, 'verdict'], [3, 'landed']])
  for (const line of lines) {
    assert.equal(line.v, 1)
    assert.equal(line.dish, 'dish')
    assert.equal(line.ts, '2026-01-01T00:00:00Z')
  }
  assert.deepEqual(ledger.events.map((e) => e.event), ['dispatched', 'verdict', 'landed'])
  assert.match(output, /appended 3 lines through seq 3/)
})

test('L2: a resumed dish carries seq on from the file', async () => {
  const dir = temp()
  await runAndAppend(dir)
  // The planner forgot eventSeq on the resume; the file still decides.
  await runAndAppend(dir)
  const lines = readLines(dir + '/dishes/dish/events.jsonl')
  assert.deepEqual(lines.map((l) => l.seq), [1, 2, 3, 4, 5, 6])
})

test('L3: a path sink gets the lines; a failing sink never fails the dish', async () => {
  const dir = temp()
  const sink = dir + '/sink/out.jsonl'
  fs.mkdirSync(path.dirname(sink))
  const ok = await runAndAppend(dir, { overrides: { config: { events: { sink: { file: sink } } } } })
  assert.match(ok.output, /sink ok/)
  assert.deepEqual(readLines(sink), readLines(dir + '/dishes/dish/events.jsonl'))
  const bad = temp()
  const failed = await runAndAppend(bad, { overrides: { config: { events: { sink: { command: ['false'] } } } } })
  assert.match(failed.output, /sink failed/)
  assert.equal(failed.ledger.items[0].status, 'done')
  assert.equal(readLines(bad + '/dishes/dish/events.jsonl').length, 3)
  assert.equal(failed.logs.filter((l) => l.includes('events.sink did not take the lines')).length, 1)
  // A steward that cannot run the command at all is a warning too, never a failed dish.
  const broken = await run({ eventLog: true }, { 'events:append': new Error('agent died') })
  assert.equal(broken.ledger.items[0].status, 'done')
  assert.ok(broken.logs.some((l) => l.includes('the event log was not written')))
})

test('L4: without eventLog no steward writes the log', async () => {
  const { labels } = await run()
  assert.ok(!labels.includes('events:append'))
})
