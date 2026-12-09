// Tests for the optional `## Harness problems` section of a report, a brief or a verdict. An
// unattended agent lists one line per thing that went wrong with its tools or environment; the
// validator caps the section so it stays a list the analyst can count.
//
//   E1  a `## Harness problems` section with more than 8 non-empty lines is a problem:
//       `<doc> "## Harness problems" has <n> non-empty lines; budget is 8`, for report, brief
//       and verdict.
//   I1  a report, brief or verdict without the section, or with 8 or fewer non-empty lines in it,
//       gets no new problem. Blank lines don't count, and counting stops at the next `## ` heading.
//   I2  only the exact heading counts: lines under a different heading that starts with the same
//       words are not checked.
//   E2  the section starts only at a line that is exactly `## Harness problems` once trailing
//       spaces are trimmed, and never inside a fenced code block. A longer heading or a heading
//       quoted in a fence is not the section. A fence closes only on a bare run of the same
//       character at least as long as the one that opened it, so a ``` line inside a ````
//       block, or a ~~~ line inside a ``` block, is just content.
//   E3  the attribution line a workflow adds when it writes a file out for an agent is not
//       counted, but it can't hide a ninth line either. Only the last line of the file gets that
//       pass: a line further up that starts with the same words is counted like any other.
//
// Each test writes a throwaway document and runs the real validator on it.
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

// A valid done report; `extra` is body text placed after the usual sections.
function report(extra = '') {
  return `---
doc: report
schema: 1
dish: local-1
item: widget
role: cook
model: haiku
created: 2026-07-04T03:10:00Z
status: done
attempt: 1
branch: wip/local-1/widget
files_changed: []
commands: []
---
## Summary
Made the widget.

## Evidence
ok 1 - widget
# pass 1

## Decisions
None.

## Out of scope
Nothing.
${extra}`
}

// A valid scout brief; `extra` is body text placed after the answer.
function brief(extra = '') {
  return `---
doc: brief
schema: 1
dish: local-1
item: 1-widget
role: scout
model: haiku
created: 2026-07-04T03:10:00Z
question: "Where is the widget?"
confidence: high
sources: [src/widget.ts:1-4]
urls: []
---
## Answer
The widget lives in src/widget.ts.
${extra}`
}

// A valid passing verdict; `extra` is body text placed after the usual sections.
function verdict(extra = '') {
  return `---
doc: verdict
schema: 1
dish: local-1
item: widget
role: inspector
model: haiku
created: 2026-07-04T03:10:00Z
verdict: PASS
attempt_reviewed: 1
reran_gate: true
findings: []
---
## Verdict
PASS: the widget works.

## Findings
None.

## Evidence check
The gate reran green.
${extra}`
}

// Each doc type with the file name the validator reads it under.
const DOCS = [
  { doc: 'report', make: report, name: 'widget-cook.md' },
  { doc: 'brief', make: brief, name: '1-widget.md' },
  { doc: 'verdict', make: verdict, name: 'widget-verdict.md' },
]

// A Harness problems section with `n` lines, one per tool or environment failure.
function harness(n, sep = '\n', heading = '## Harness problems') {
  const lines = Array.from({ length: n }, (_, i) => `- tool-${i + 1}: returned nothing; read the file by hand.`)
  return `\n${heading}\n${lines.join(sep)}\n`
}

function run(text, name = 'widget-cook.md') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-harness-'))
  const file = path.join(dir, name)
  fs.writeFileSync(file, text)
  const r = spawnSync(process.execPath, [VALIDATE, file], { encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

for (const { doc, make, name } of DOCS) {
  test(`E1 ${doc}: 9 non-empty Harness problems lines fail with the exact text`, () => {
    const r = run(make(harness(9)), name)
    assert.equal(r.code, 1, r.out)
    assert.ok(r.out.includes(`${doc} "## Harness problems" has 9 non-empty lines; budget is 8`), r.out)
  })

  test(`I1a ${doc}: exactly 8 non-empty lines with blank lines between them pass`, () => {
    const r = run(make(harness(8, '\n\n')), name)
    assert.equal(r.code, 0, r.out)
    assert.doesNotMatch(r.out, /Harness problems/)
  })

  test(`I1b ${doc}: a ${doc} without a Harness problems section passes`, () => {
    const r = run(make(), name)
    assert.equal(r.code, 0, r.out)
    assert.doesNotMatch(r.out, /Harness problems/)
  })
}

test('I1c: a Harness problems section followed by ## Blocked counts only the lines before it', () => {
  const blocked = '\n## Blocked\n' + Array.from({ length: 5 }, (_, i) => `Contradiction ${i + 1}.`).join('\n') + '\n'
  const r = run(report(harness(8) + blocked))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /Harness problems/)
})

test('I2: lines under a different heading that starts the same way are not counted', () => {
  const r = run(report(harness(9, '\n', '## Harness problem notes')))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /"## Harness problems" has/)
})

// The line a workflow appends, as the last line of the file, when it writes out an agent's
// return because the agent's own write was refused.
const ATTRIBUTION = "Transcribed verbatim by the workflow from the agent's return; the agent's own write was refused."

test('E3 a transcribed report with 8 harness lines passes', () => {
  const r = run(report(harness(8) + ATTRIBUTION + '\n'))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /Harness problems/)
})

test('E3 the attribution line does not hide a ninth line', () => {
  const r = run(report(harness(9) + ATTRIBUTION + '\n'))
  assert.equal(r.code, 1, r.out)
  assert.ok(r.out.includes('report "## Harness problems" has 9 non-empty lines; budget is 8'), r.out)
})

test('E2 a longer heading is not the section', () => {
  const r = run(report(harness(9, '\n', '## Harness problems in the source system')))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /"## Harness problems" has/)
})

test('E2 the heading inside a code fence is not the section', () => {
  // The fence sits in the evidence section, where a report may quote anything it likes.
  const fence = '```'
  const quoted = Array.from({ length: 9 }, (_, i) => `- quoted-${i + 1}: an example line.`).join('\n')
  const text = report().replace('# pass 1\n', `# pass 1\n${fence}\n## Harness problems\n${quoted}\n${fence}\n`)
  assert.ok(text.includes(`${fence}\n## Harness problems`), 'fixture lost its fence')
  const r = run(text)
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /Harness problems/)
})

// A report whose evidence quotes a fenced block that holds `inner` and then a nine-line
// Harness problems section, so the heading only counts if `inner` wrongly closes the fence.
function quotedHarness(open, inner, close) {
  const quoted = Array.from({ length: 9 }, (_, i) => `- quoted-${i + 1}: an example line.`).join('\n')
  const text = report().replace('# pass 1\n', `# pass 1\n${open}\n${inner}\n## Harness problems\n${quoted}\n${close}\n`)
  assert.ok(text.includes(`${inner}\n## Harness problems`), 'fixture lost its fence')
  return text
}

test('E2 a three-backtick line inside a four-backtick block does not close it', () => {
  const r = run(quotedHarness('````', '```', '````'))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /Harness problems/)
})

test('E2 a tilde line inside a backtick block does not close it', () => {
  const r = run(quotedHarness('```', '~~~', '```'))
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /Harness problems/)
})

test('E3 a ninth line that starts with the attribution phrase is counted', () => {
  const ninth = 'Transcribed verbatim by the workflow is how this tool failed'
  const r = run(report(harness(8) + ninth + '\n\n## Notes\nNothing else went wrong.\n'))
  assert.equal(r.code, 1, r.out)
  assert.ok(r.out.includes('report "## Harness problems" has 9 non-empty lines; budget is 8'), r.out)
})
