// Tests for the operator rulings rule in brigade-validate (DECOMPOSE P12). Each design ruling the
// operator makes during a dish goes into `## Dish` under `### Operator rulings` as a
// `- [ ] OR<k>. <ruling>` line, and every id must be owned by some packet's acceptance criteria,
// so a ruling always has a test that fails when it is broken.
//
//   E1  a `- ` line there without an `OR<k>.` id is a problem.
//   E2  a repeated id is a problem.
//   E3  an id no packet's `### Acceptance criteria` mentions is a problem, or a warning at
//       `level: contracts`.
//   I1  owned rulings pass, and a plan without the subsection gets no ruling message.
//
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

function plan({ dish = '', widget = 'Change src/widget.js.\n', level = null } = {}) {
  return `---
doc: plan
schema: 1
dish: local-1
role: planner
model: opus
created: 2026-07-04T03:10:00Z
ticket: "1"
source: local
${level ? `level: ${level}\n` : ''}items:
  - { slug: widget, status: todo, depends_on: [] }
---
## Dish
Make the widget.
${dish}
## Waves
1. widget

## Packet: widget
${widget}`
}

function run(text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-or-'))
  const planPath = path.join(dir, 'PLAN.md')
  fs.writeFileSync(planPath, text)
  const r = spawnSync(process.execPath, [VALIDATE, planPath], { encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr }
}

const rulings = (...lines) => `\n### Operator rulings\n${lines.join('\n')}\n`
const accepts = (...lines) => `Change src/widget.js.\n\n### Acceptance criteria\n${lines.join('\n')}\n`

test('E1: a ruling line without an OR<k>. id is a problem', () => {
  const r = run(plan({ dish: rulings('- [ ] archived records are never re-sent') }))
  assert.equal(r.code, 1, r.out)
  assert.ok(r.out.includes('operator ruling line "- [ ] archived records are never re-sent" has no OR<k>. id'), r.out)
})

test('E2: a repeated ruling id is a problem', () => {
  const r = run(plan({ dish: rulings('- [ ] OR1. a', '- [ ] OR1. b'), widget: accepts('- [ ] OR1 holds.') }))
  assert.equal(r.code, 1, r.out)
  assert.ok(r.out.includes('duplicate operator ruling id: OR1'), r.out)
})

const UNOWNED = `operator ruling OR2 is in no packet's "### Acceptance criteria"`

test('E3: a ruling no packet owns fails at implementation and warns at contracts', () => {
  const dish = rulings('- [ ] OR1. a', '- [ ] OR2. archived records are never re-sent')
  const impl = run(plan({ dish, widget: accepts('- [ ] OR1 holds.') }))
  assert.equal(impl.code, 1, impl.out)
  assert.ok(impl.out.includes(UNOWNED), impl.out)
  const contracts = run(plan({ dish, widget: accepts('- [ ] OR1 holds.'), level: 'contracts' }))
  assert.ok(contracts.out.includes(UNOWNED), contracts.out)
  assert.ok(!/^(FAIL|fail)\b.*OR2/m.test(contracts.out), contracts.out)
})

test('I1: owned rulings pass, and a plan without the subsection says nothing about rulings', () => {
  const owned = run(plan({
    dish: rulings('- [ ] OR1. archived records are never re-sent'),
    widget: accepts('- [ ] OR1: test `resend skips archived records` fails when one is sent.'),
  }))
  assert.equal(owned.code, 0, owned.out)
  assert.doesNotMatch(owned.out, /operator ruling/)
  const none = run(plan())
  assert.doesNotMatch(none.out, /operator ruling/)
})
