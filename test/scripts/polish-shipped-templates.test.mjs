// Every shipped file that carries a `doc:` frontmatter is something a user may copy into a dish
// or point a station at, so brigade-validate has to accept it as shipped. The one exception is a
// fill-in form whose placeholders are meant to fail until the Planner fills them: those are listed
// below with the problem they must fail on, so a new template that does not validate is caught
// instead of being skipped. Run with `node --test test/scripts/polish-shipped-templates.test.mjs`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

// Fill-in forms: shipped with placeholders like <station-id> that must not validate until they are
// replaced, so nobody locks an unfilled bar into a plan. The value is the problem it fails on.
const FILL_IN_FORMS = {
  'skills/brigade/templates/quality-bar.md': 'invalid quality bar station',
}

// Shipped files whose frontmatter names a doc type, under skills/ and config/.
function shippedDocFiles() {
  const found = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(abs)
      else if (entry.name.endsWith('.md') && hasDocFrontmatter(abs)) found.push(path.relative(ROOT, abs))
    }
  }
  walk(path.join(ROOT, 'skills'))
  walk(path.join(ROOT, 'config'))
  return found.sort()
}

function hasDocFrontmatter(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  if (lines[0] !== '---') return false
  const end = lines.indexOf('---', 1)
  return end > 0 && lines.slice(1, end).some((line) => /^doc:\s*\S/.test(line))
}

// Runs the validator from the repo root with the session's station settings taken out, so the
// result does not depend on whoever runs the test.
function validate(files) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('BRIGADE_')) delete env[key]
  const r = spawnSync(process.execPath, [VALIDATE, '--json', ...files], { cwd: ROOT, env, encoding: 'utf8' })
  let out
  try {
    out = JSON.parse(r.stdout)
  } catch {
    assert.fail(`brigade-validate did not print JSON (exit ${r.status}): ${r.stdout}${r.stderr}`)
  }
  return { status: r.status, results: new Map(out.results.map((res) => [res.file, res])) }
}

const files = shippedDocFiles()

test('the shipped templates with a doc frontmatter are found', () => {
  assert.ok(files.includes('skills/brigade/templates/media-bar.md'), `media-bar.md not found among ${files.join(', ')}`)
  for (const form of Object.keys(FILL_IN_FORMS)) assert.ok(files.includes(form), `fill-in form ${form} is no longer shipped`)
})

test('every shipped doc file validates clean, apart from the fill-in forms', () => {
  const clean = files.filter((f) => !(f in FILL_IN_FORMS))
  const { status, results } = validate(clean)
  const bad = clean
    .map((f) => ({ f, res: results.get(f) }))
    .filter(({ res }) => !res || res.problems.length > 0 || res.warnings.length > 0)
    .map(({ f, res }) => `${f}: ${res ? [...res.problems, ...res.warnings].join('; ') : 'no result'}`)
  assert.deepEqual(bad, [])
  assert.equal(status, 0)
})

test("the media station's review.bar is a shipped template that validates", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config-media.json'), 'utf8'))
  const bar = path.relative(ROOT, path.resolve(ROOT, 'config', config.review.bar))
  assert.equal(bar, 'skills/brigade/templates/media-bar.md')
  const { status, results } = validate([bar])
  const res = results.get(bar)
  assert.equal(res.doc, 'quality_bar')
  assert.deepEqual([...res.problems, ...res.warnings], [])
  assert.equal(status, 0)
})

test('each fill-in form fails only on its placeholders until it is filled', () => {
  for (const [form, problem] of Object.entries(FILL_IN_FORMS)) {
    const { status, results } = validate([form])
    const res = results.get(form)
    assert.equal(status, 1, `${form} validated although it still holds placeholders`)
    assert.ok(res.problems.some((p) => p.includes(problem)), `${form} failed for another reason: ${res.problems.join('; ')}`)
  }
})
