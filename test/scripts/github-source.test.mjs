import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (rel) => readFileSync(resolve(ROOT, rel), 'utf8')

test('github source adapter covers all required TEMPLATE operations without Projects dependency', () => {
  const doc = read('skills/brigade/sources/github.md')
  for (const heading of [
    '## Op 1 — List my tickets',
    '## Op 2 — Read a ticket',
    '## Op 3 — Update status',
    '## Op 4 — Post a comment',
    '## Claim / Unclaim',
    '## Optional — Create a ticket',
  ]) {
    assert.ok(doc.includes(heading), `missing heading: ${heading}`)
  }
  assert.match(doc, /issues and labels only/i)
  assert.match(doc, /gh issue list/)
  assert.match(doc, /gh issue view/)
  assert.match(doc, /gh issue edit/)
  assert.match(doc, /gh issue comment/)
  assert.match(doc, /gh issue close/)
  assert.doesNotMatch(doc, /\bgh project\b/, 'adapter must not invoke gh project')
})

test('github source is wired into templates, skill index, onboarding, and docs', () => {
  assert.match(read('skills/brigade/templates/config.md'), /\bgithub\b/)
  assert.match(read('skills/brigade/SKILL.md'), /`github`/)
  assert.match(read('skills/onboard/SKILL.md'), /\bgithub\b/)
  assert.match(read('docs/sources.md'), /sources\/github\.md/)
})
