// Tests for the artifacts list a cook report may carry: the stored outputs of its item, each
// one { id, name, sha256, class }. A report that lists stored artifacts may leave out branch;
// every entry must look like a row the artifact store wrote.
// Each test writes a throwaway report and runs the real validator on it.
// Run with: node --test test/scripts/validate-report-artifacts.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CLASSES } from '../../scripts/lib/store.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')

const ID = '0123456789abcdef'
const SHA = 'a'.repeat(64)

// A throwaway git repo with its own home folder, so nothing from the real machine leaks in.
function fixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'validate-artifacts-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(repo)
  fs.mkdirSync(home)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  return { repo, home }
}

function env(fx) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR']) delete e[k]
  return e
}

function run(text) {
  const fx = fixture()
  const file = path.join(fx.repo, 'report.md')
  fs.writeFileSync(file, text)
  const r = spawnSync(process.execPath, [VALIDATE, file], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  return { code: r.status, out: r.stdout + r.stderr }
}

// A cook report. extra lines go in the frontmatter; branch is left out when branch is null.
function report({ branch = 'wip/local-1/widget', filesChanged = '[]', extra = [] } = {}) {
  const lines = [
    '---',
    'doc: report',
    'schema: 1',
    'dish: local-1',
    'item: widget',
    'role: cook',
    'model: claude-sonnet-5',
    'created: 2026-07-04T03:10:00Z',
    'status: done',
    'attempt: 1',
  ]
  if (branch !== null) lines.push('branch: ' + branch)
  if (filesChanged !== null) lines.push('files_changed: ' + filesChanged)
  lines.push('commands: []', ...extra, '---', '## Summary', 'Wrote the widget notes.', '', '## Evidence', 'stored 1 artifact', '')
  return lines.join('\n')
}

const flow = (entries) => ['artifacts: [' + entries.map((e) => '{ ' + Object.entries(e).map(([k, v]) => k + ': ' + v).join(', ') + ' }').join(', ') + ']']
const good = { id: ID, name: 'docs/widget.md', sha256: SHA, class: 'final' }

test('a report with stored artifacts and no branch passes', () => {
  const r = run(report({ branch: null, extra: flow([good]) }))
  assert.equal(r.code, 0, r.out)
})

test('block form artifacts are read the same as the flow form', () => {
  const extra = ['artifacts:', '  - id: ' + ID, '    name: "docs/widget.md"', '    sha256: ' + SHA, '    class: evidence']
  const r = run(report({ branch: null, extra }))
  assert.equal(r.code, 0, r.out)
})

test('a report with artifacts and a branch still passes', () => {
  const r = run(report({ extra: flow([good]) }))
  assert.equal(r.code, 0, r.out)
})

test('a report without artifacts and without branch still fails on branch', () => {
  const r = run(report({ branch: null }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /missing report key: branch/)
})

test('an empty artifacts list does not excuse a missing branch', () => {
  const r = run(report({ branch: null, extra: ['artifacts: []'] }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /missing report key: branch/)
})

test('files_changed stays required even with artifacts', () => {
  const r = run(report({ branch: null, filesChanged: null, extra: flow([good]) }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /missing report key: files_changed/)
  assert.doesNotMatch(r.out, /missing report key: branch/)
})

test('a malformed sha256 is rejected', () => {
  for (const sha of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64)]) {
    const r = run(report({ branch: null, extra: flow([{ ...good, sha256: sha }]) }))
    assert.equal(r.code, 1, r.out)
    assert.match(r.out, /report artifacts\[0\]: invalid sha256/)
  }
})

test('an unknown class is rejected and the message lists the store classes', () => {
  const r = run(report({ branch: null, extra: flow([{ ...good, class: 'scratch' }]) }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /report artifacts\[0\]: unknown class: scratch/)
  assert.ok(r.out.includes(CLASSES.join('|')), r.out)
})

test('every store class is accepted', () => {
  for (const cls of CLASSES) {
    const r = run(report({ branch: null, extra: flow([{ ...good, class: cls }]) }))
    assert.equal(r.code, 0, cls + ': ' + r.out)
  }
})

test('a bad id and missing fields are reported', () => {
  const r = run(report({ branch: null, extra: flow([{ id: 'ABC', sha256: SHA, class: 'final' }]) }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /report artifacts\[0\]: invalid id: ABC/)
  assert.match(r.out, /report artifacts\[0\]: missing name/)
})

test('a parse error in the artifacts key is reported', () => {
  const r = run(report({ branch: null, extra: ['artifacts: not-a-list'] }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /report artifacts: artifacts must be a list/)
})

test('a copy of the validator without lib/store.mjs still checks plain reports and fails reports with artifacts', () => {
  const fx = fixture()
  const bin = path.join(fx.repo, 'bin')
  fs.mkdirSync(path.join(bin, 'lib'), { recursive: true })
  fs.copyFileSync(VALIDATE, path.join(bin, 'brigade-validate'))
  for (const lib of ['plan.mjs', 'schemas.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', lib), path.join(bin, 'lib', lib))
  const check = (text) => {
    const file = path.join(fx.repo, 'report.md')
    fs.writeFileSync(file, text)
    const r = spawnSync(process.execPath, [path.join(bin, 'brigade-validate'), file], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
    return { code: r.status, out: r.stdout + r.stderr }
  }
  const plain = check(report())
  assert.equal(plain.code, 0, plain.out)
  const stored = check(report({ branch: null, extra: flow([good]) }))
  assert.equal(stored.code, 1, stored.out)
  assert.match(stored.out, /lib\/store\.mjs did not load/)
})

test('the second entry is checked too', () => {
  const r = run(report({ branch: null, extra: flow([good, { ...good, id: 'fedcba9876543210', class: 'nope' }]) }))
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /report artifacts\[1\]: unknown class: nope/)
  assert.doesNotMatch(r.out, /artifacts\[0\]/)
})
