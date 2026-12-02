// Tests for brigade-scope --report, which checks the artifacts a cook report says it stored
// against the item's declared outputs in the plan. Each test builds a throwaway git repo with a
// dish folder holding a PLAN.md and a report, then runs the real script against it.
// Run with: node --test test/scripts/scope-artifacts.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCOPE = path.join(ROOT, 'scripts', 'brigade-scope')

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// A repo with one commit and a dish folder at .brigade/dishes/<dish>/ with a reports/ folder.
function makeRepo(dish = 'render') {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scope-artifacts-')))
  const repo = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(repo)
  fs.mkdirSync(home)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'alex@example.com')
  git(repo, 'config', 'user.name', 'alex')
  git(repo, 'config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(repo, 'README.md'), 'acme\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  const dishDir = path.join(repo, '.brigade', 'dishes', dish)
  fs.mkdirSync(path.join(dishDir, 'reports'), { recursive: true })
  return { base, repo, home, dishDir }
}

function env(fx) {
  const e = { ...process.env, HOME: fx.home, BRIGADE_HOME: path.join(fx.home, '.brigade'), BRIGADE_PROJECT_DIR: fx.repo }
  for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'BRIGADE_USER_STORE_ROOT', 'BRIGADE_USER_DISK_BUDGET_GB', 'CLAUDE_PROJECT_DIR']) delete e[k]
  return e
}

function run(fx, args) {
  const r = spawnSync(process.execPath, [SCOPE, ...args], { cwd: fx.repo, encoding: 'utf8', env: env(fx) })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

// Items are { slug, outputs } where outputs is the literal flow text written after "outputs: ".
function writePlan(fx, items, file = path.join(fx.dishDir, 'PLAN.md')) {
  const lines = ['---', 'doc: plan', 'schema: 1', 'dish: render', 'delivery_branch: main', 'items:']
  for (const it of items) {
    lines.push('  - slug: ' + it.slug, '    status: ready', '    files: [src/' + it.slug + '.js]')
    if (it.outputs !== undefined) lines.push('    outputs: ' + it.outputs)
  }
  lines.push('---', '', '# Plan', '')
  fs.writeFileSync(file, lines.join('\n'))
  return file
}

// Artifacts are [id, name] pairs written as a block list of flow maps.
function writeReport(fx, { item = 'clip', artifacts = [], name = 'clip-cook.md', frontmatter = true } = {}) {
  const lines = []
  if (frontmatter) {
    lines.push('---', 'doc: report', 'dish: render', 'item: ' + item)
    if (artifacts.length === 0) lines.push('artifacts: []')
    else {
      lines.push('artifacts:')
      for (const [id, n] of artifacts) lines.push('  - { id: ' + id + ', name: ' + n + ', class: final }')
    }
    lines.push('---')
  }
  lines.push('', '# Report', '', 'done', '')
  const file = path.join(fx.dishDir, 'reports', name)
  fs.writeFileSync(file, lines.join('\n'))
  return file
}

const ID1 = '0123456789abcdef'
const ID2 = 'fedcba9876543210'
const ID3 = 'aaaaaaaaaaaaaaaa'

test('an exact output and a folder output both cover their artifacts', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip', outputs: '[out/a.mp4, out/frames/]' }])
  const report = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4'], [ID2, 'out/frames/0001.png']] })
  const r = run(fx, ['--report', report, '--item', 'clip'])
  assert.equal(r.code, 0, r.err)
  assert.equal(r.out.trim(), 'artifacts OK: 2 stored artifacts within clip')
})

test('an artifact outside the outputs is flagged with exit 1', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip', outputs: '[out/a.mp4, out/frames/]' }])
  const report = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4'], [ID3, 'out/b.mp4'], [ID2, './out/frames/x.png']] })
  const r = run(fx, ['--report', report, '--item', 'clip'])
  assert.equal(r.code, 1, r.err)
  assert.equal(r.out.trim(), 'artifact outside outputs: out/b.mp4 (' + ID3 + ')')
})

test('--json prints the whole verdict', () => {
  const fx = makeRepo()
  const plan = writePlan(fx, [{ slug: 'clip', outputs: '[out/a.mp4]' }])
  const report = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4'], [ID3, 'out/frames']] })
  const r = run(fx, ['--json', '--report', report, '--item', 'clip'])
  assert.equal(r.code, 1, r.err)
  const j = JSON.parse(r.out)
  assert.equal(j.item, 'clip')
  assert.equal(j.report, report)
  assert.equal(j.plan, plan)
  assert.deepEqual(j.outputs, ['out/a.mp4'])
  assert.equal(j.artifacts.length, 2)
  assert.deepEqual(j.outsideOutputs, [{ id: ID3, name: 'out/frames' }])
  assert.equal(j.ok, false)
})

test('an explicit plan path wins over the dish default', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip', outputs: '[out/a.mp4]' }])
  const other = writePlan(fx, [{ slug: 'clip', outputs: '[out/]' }], path.join(fx.base, 'OTHER.md'))
  const report = writeReport(fx, { artifacts: [[ID1, 'out/z.mp4']] })
  assert.equal(run(fx, ['--report', report, '--item', 'clip']).code, 1)
  assert.equal(run(fx, ['--report', report, '--item', 'clip', other]).code, 0)
})

test('a block list of outputs reads the same as a flow list', () => {
  const fx = makeRepo()
  const file = path.join(fx.dishDir, 'PLAN.md')
  fs.writeFileSync(file, ['---', 'doc: plan', 'schema: 1', 'dish: render', 'delivery_branch: main', 'items:',
    '  - slug: clip', '    status: ready', '    files: [src/clip.js]', '    outputs:', '      - out/a.mp4', '      - out/frames/',
    '---', ''].join('\n'))
  const report = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4'], [ID2, 'out/frames/1.png']] })
  assert.equal(run(fx, ['--report', report, '--item', 'clip']).code, 0)
})

test('a report with no artifacts is clean, and an item with no outputs flags every artifact', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip' }])
  const empty = writeReport(fx, { name: 'empty.md' })
  const r = run(fx, ['--report', empty, '--item', 'clip'])
  assert.equal(r.code, 0, r.err)
  assert.equal(r.out.trim(), 'artifacts OK: 0 stored artifacts within clip')
  const one = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4']] })
  assert.equal(run(fx, ['--report', one, '--item', 'clip']).code, 1)
})

test('a report for another item is exit 2', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip', outputs: '[out/]' }, { slug: 'other', outputs: '[out/]' }])
  const report = writeReport(fx, { item: 'other', artifacts: [[ID1, 'out/a.mp4']] })
  const r = run(fx, ['--report', report, '--item', 'clip'])
  assert.equal(r.code, 2)
  assert.match(r.err, /is for item other, not clip/)
})

test('bad input is exit 2', () => {
  const fx = makeRepo()
  writePlan(fx, [{ slug: 'clip', outputs: '[out/]' }])
  const missing = path.join(fx.dishDir, 'reports', 'nope.md')
  assert.equal(run(fx, ['--report', missing, '--item', 'clip']).code, 2, 'missing report')
  const bare = writeReport(fx, { frontmatter: false, name: 'bare.md' })
  assert.equal(run(fx, ['--report', bare, '--item', 'clip']).code, 2, 'no frontmatter')
  const broken = path.join(fx.dishDir, 'reports', 'broken.md')
  fs.writeFileSync(broken, ['---', 'item: clip', 'artifacts: oops', '---', ''].join('\n'))
  assert.equal(run(fx, ['--report', broken, '--item', 'clip']).code, 2, 'artifacts parse error')
  const good = writeReport(fx, { artifacts: [[ID1, 'out/a.mp4']] })
  assert.equal(run(fx, ['--report', good, '--item', 'clip', path.join(fx.base, 'NOPLAN.md')]).code, 2, 'missing plan')
  const stranger = writeReport(fx, { item: 'ghost', name: 'ghost.md' })
  assert.equal(run(fx, ['--report', stranger, '--item', 'ghost']).code, 2, 'item not in plan')
  assert.equal(run(fx, ['--report', good]).code, 2, '--report without --item')
  assert.equal(run(fx, ['--item', 'clip']).code, 2, '--item without --report')
  assert.equal(run(fx, ['--report', good, '--item', 'clip', '--base', 'main']).code, 2, 'with --base')
  assert.equal(run(fx, ['--report', good, '--item', 'clip', '--head', 'HEAD']).code, 2, 'with --head')
})
