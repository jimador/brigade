// Tests that a cook report the landing steward rebuilt stays on record as a rebuild:
//   C1  a report with a reconstructed_by: line that its done PLAN.md item does not list under
//       reconstructed: fails, while an item still in flight is not held to the list yet
//   C2  the same report passes once the item lists it, by full path, reports/<file> or file name
//   C3  a report with the cook's original kept beside it as .invalid but no reconstructed_by:
//       line fails twice: no marker, and not listed
//   C4  a kept original, a marker and a listing together pass
//   C5  an ordinary cook report in a dish with a plan is unaffected, and so is a plan that
//       carries reconstructed:, in flow or block style
//   C6  outside a dish only the marker is checked: a marked report passes, a kept original
//       with no marker fails
//   C7  SCHEMAS.md describes both keys and the validator's rule, so the pair stays together
// Run with `node --test test/scripts/polish-rebuilt-report.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

// A dish folder under a throwaway repo, with an optional PLAN.md whose one item may carry
// a reconstructed: value written exactly as given.
function dish({ plan = true, reconstructed = null, block = false, status = 'done' } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-rebuilt-'))
  scratch.push(repo)
  const dir = path.join(repo, '.brigade', 'dishes', 'local-1')
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  if (plan) {
    let item
    if (block) {
      item = `  - slug: widget\n    status: ${status}\n` + '    depends_on: []\n    files: [src/widget.js]\n' +
        (reconstructed === null ? '' : `    reconstructed:\n${reconstructed.map((r) => `      - ${r}`).join('\n')}\n`)
    } else {
      const extra = reconstructed === null ? '' : `, reconstructed: ${reconstructed}`
      item = `  - { slug: widget, status: ${status}, depends_on: [], heavy: false, contract: false, files: [src/widget.js]${extra} }\n`
    }
    fs.writeFileSync(path.join(dir, 'PLAN.md'), `---
doc: plan
schema: 1
dish: local-1
role: planner
model: claude-opus-5-5
created: 2026-07-04T03:10:00Z
ticket: local-1
source: local
items:
${item}---
## Packet: widget

Do the thing.
`)
  }
  return { repo, dir }
}

function report({ marked = false } = {}) {
  return `---
doc: report
schema: 1
dish: local-1
item: widget
role: cook
model: ${marked ? '"reconstruction: ledger"' : 'claude-sonnet-5'}
created: 2026-07-04T03:10:00Z
${marked ? 'reconstructed_by: steward\n' : ''}status: done
attempt: 1
branch: wip/local-1/widget
files_changed: []
commands: []
---
## Summary
Made the widget.

## Evidence
${marked ? 'Per-command evidence was not preserved.' : 'ok 1 - widget\n# pass 1'}

## Decisions
None.

## Out of scope
Nothing.
`
}

function validate(repo, file) {
  const r = spawnSync(process.execPath, [VALIDATE, file], {
    encoding: 'utf8',
    cwd: repo,
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
  })
  return { code: r.status, out: r.stdout + r.stderr }
}

function writeReport(dir, text, { invalid = false } = {}) {
  const file = path.join(dir, 'reports', 'widget-cook.md')
  fs.writeFileSync(file, text)
  if (invalid) fs.writeFileSync(`${file}.invalid`, 'the cook wrote this, it failed validation\n')
  return file
}

const NOT_LISTED = /report was rebuilt \(.*\) but PLAN\.md item widget does not list reports\/widget-cook\.md under reconstructed:/
const NO_MARKER = /kept beside this report as widget-cook\.md\.invalid, but the report has no reconstructed_by: line/

test('C1: a marked report the plan does not list fails', () => {
  const { repo, dir } = dish({ reconstructed: '[]' })
  const r = validate(repo, writeReport(dir, report({ marked: true })))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, NOT_LISTED)
  const none = dish()
  const r2 = validate(none.repo, writeReport(none.dir, report({ marked: true })))
  assert.equal(r2.code, 1, r2.out)
  assert.match(r2.out, NOT_LISTED)
  for (const status of ['dispatched', 'in_review']) {
    const live = dish({ status })
    const r3 = validate(live.repo, writeReport(live.dir, report({ marked: true })))
    assert.equal(r3.code, 0, `${status}\n${r3.out}`)
  }
})

test('C2: listing the report by full path, reports/<file> or file name makes it pass', () => {
  for (const entry of [
    '[.brigade/dishes/local-1/reports/widget-cook.md]',
    '[reports/widget-cook.md]',
    '["widget-cook.md"]',
    '[reports/widget-verdict.md, reports/widget-cook.md]',
  ]) {
    const { repo, dir } = dish({ reconstructed: entry })
    const r = validate(repo, writeReport(dir, report({ marked: true })))
    assert.equal(r.code, 0, `${entry}\n${r.out}`)
    assert.match(r.out, /^ok\s+\S*widget-cook\.md \(report\)$/m, r.out)
  }
})

test('C2 adversarial: a sibling report of the same name in another folder does not count', () => {
  const { repo, dir } = dish({ reconstructed: '[notes/widget-cook.md, reports/widget-cook.md.invalid]' })
  const r = validate(repo, writeReport(dir, report({ marked: true })))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, NOT_LISTED)
})

test('C3: a kept .invalid original with no marker and no listing fails on both counts', () => {
  const { repo, dir } = dish()
  const r = validate(repo, writeReport(dir, report(), { invalid: true }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, NO_MARKER)
  assert.match(r.out, NOT_LISTED)
})

test('C4: a kept original, a marker and a listing pass', () => {
  const { repo, dir } = dish({ reconstructed: '[reports/widget-cook.md]' })
  const r = validate(repo, writeReport(dir, report({ marked: true }), { invalid: true }))
  assert.equal(r.code, 0, r.out)
})

test('C5: an ordinary report is unaffected, and a plan with reconstructed: still validates', () => {
  const { repo, dir } = dish()
  assert.equal(validate(repo, writeReport(dir, report())).code, 0)
  const flow = dish({ reconstructed: '[reports/widget-cook.md]' })
  const plan = validate(flow.repo, path.join(flow.dir, 'PLAN.md'))
  assert.doesNotMatch(plan.out, /FAIL/, plan.out)
  const block = dish({ block: true, reconstructed: ['reports/widget-cook.md'] })
  const blockPlan = validate(block.repo, path.join(block.dir, 'PLAN.md'))
  assert.doesNotMatch(blockPlan.out, /FAIL/, blockPlan.out)
  const r = validate(block.repo, writeReport(block.dir, report({ marked: true })))
  assert.equal(r.code, 0, r.out)
})

test('C6: outside a dish only the marker is checked', () => {
  const { repo, dir } = dish({ plan: false })
  const marked = validate(repo, writeReport(dir, report({ marked: true })))
  assert.equal(marked.code, 0, marked.out)
  const loose = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-rebuilt-loose-'))
  scratch.push(loose)
  const file = path.join(loose, 'widget-cook.md')
  fs.writeFileSync(file, report())
  fs.writeFileSync(`${file}.invalid`, 'original\n')
  const r = validate(loose, file)
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, NO_MARKER)
  assert.doesNotMatch(r.out, NOT_LISTED)
})

test('C7: SCHEMAS.md describes the rebuilt-report rule next to the validator', () => {
  const md = fs.readFileSync(path.join(ROOT, 'skills', 'brigade', 'SCHEMAS.md'), 'utf8')
  assert.match(md, /^reconstructed_by: steward\s+#/m)
  assert.match(md, /\*\*Rebuilt reports\.\*\*/)
  assert.match(md, /^- `reconstructed` on an item/m)
  assert.match(md, /`brigade-validate`\s+fails a report that has a `\.invalid` original/)
  assert.match(md, /whose plan item is `done` but does not list it under `reconstructed:`/)
})
