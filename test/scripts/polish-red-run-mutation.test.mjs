// Tests that the red-run rule the validator applies to cook reports is written down where a
// cook and a planner will read it, and that following the written example satisfies it:
//   B1  SCHEMAS.md's report section states the mutation: line rule and the warning it draws
//   B2  the packet template's falsification steps and both cook agents ask for the line
//   B3  a red-run Evidence carrying the documented example line validates with an ok line and
//       no warning, and the same Evidence without it warns, which the execute workflow treats
//       as an invalid report
// Run with `node --test test/scripts/polish-red-run-mutation.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

// SCHEMAS.md's `report` section, from its heading to the next ### heading.
function reportSection() {
  const md = read('skills', 'brigade', 'SCHEMAS.md')
  const start = md.indexOf('### `report`')
  assert.ok(start >= 0, 'SCHEMAS.md has no report section')
  const end = md.indexOf('\n### ', start + 1)
  return md.slice(start, end < 0 ? undefined : end)
}

function report(evidence) {
  return `---
doc: report
schema: 1
dish: local-1
item: widget
role: cook
model: claude-sonnet-5
created: 2026-07-04T03:10:00Z
status: done
attempt: 1
branch: wip/local-1/widget
files_changed: []
commands: []
---
## Summary
Fixed the widget.

## Evidence
${evidence}

## Decisions
None.

## Out of scope
Nothing.
`
}

function run(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-red-run-'))
  scratch.push(dir)
  const file = path.join(dir, 'widget-cook.md')
  fs.writeFileSync(file, text)
  const r = spawnSync(process.execPath, [VALIDATE, file], { encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

test('B1: the report schema states the mutation: line rule', () => {
  const section = reportSection()
  assert.match(section, /\*\*Red runs\.\*\*/)
  assert.match(section, /a line starting `mutation:`/)
  assert.match(section, /counts any warning as an invalid report/)
})

test('B2: the packet template and both cook agents ask for the mutation: line', () => {
  const template = read('skills', 'brigade', 'templates', 'work-packet.md')
  assert.match(template, /paste the red run under a `mutation:` line/)
  assert.match(template, /red run of its test under a\s+`mutation:` line/)
  for (const agent of ['brigade-cook.md', 'brigade-cook-heavy.md']) {
    assert.match(read('agents', agent), /line starting `mutation:`/, agent)
  }
})

test('B3: the documented example satisfies the validator, and leaving it out warns', () => {
  const example = reportSection().match(/`(mutation: [^`]+)`/)
  assert.ok(example, 'the report schema shows no mutation: example')
  const red = 'Red before the fix, with the bug put back:\n```\nnot ok 1 - widget\n```'
  const good = run(report(`${red}\n${example[1]}\nGreen after restoring it:\nok 1 - widget`))
  assert.equal(good.code, 0, good.out)
  assert.match(good.out, /^ok\s+\S*widget-cook\.md \(report\)$/m, good.out)
  const bad = run(report(`${red}\nGreen after restoring it:\nok 1 - widget`))
  assert.equal(bad.code, 0, bad.out)
  assert.match(bad.out, /^warn .*report claims a red run but names no mutation: line$/m, bad.out)
  assert.doesNotMatch(bad.out, /^ok/m, bad.out)
})
