// Tests for brigade-scope --tests, which flags a cook that deleted, trimmed or turned off tests.
// Each test builds a throwaway git repo: `main` holds the base files, branch `work` holds the
// item's change, and a PLAN.md names the item. Run with `node --test test/scripts/*.test.mjs`.
//   T1  a deleted test file is flagged with its case count
//   T2  fewer test cases in a test file than before is flagged
//   T3  an added skip or focus marker is flagged
//   T4  adding tests, editing a fixture, or moving a test file passes
//   T5  an item marked drops_tests: true passes even when it deletes tests
//   T6  --tests with --report is a usage error
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCOPE = path.join(ROOT, 'scripts', 'brigade-scope')

const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  })
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout
}

function write(root, rel, body) {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, body)
}

// `base` maps paths to their text on main. On branch `work`, `change` maps paths to new text
// (null deletes the path) and `renames` moves [from, to] pairs. HEAD ends on `work`.
function makeRepo({ base, change = {}, renames = [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-tests-'))
  scratch.push(root)
  git(root, ['init', '-q', '-b', 'main'])
  for (const [p, body] of Object.entries(base)) write(root, p, body)
  git(root, ['add', '--', ...Object.keys(base)])
  git(root, ['commit', '-q', '-m', 'base'])
  git(root, ['checkout', '-q', '-b', 'work'])
  for (const [from, to] of renames) {
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true })
    git(root, ['mv', '--', from, to])
  }
  for (const [p, body] of Object.entries(change)) {
    if (body === null) git(root, ['rm', '-q', '--', p])
    else {
      write(root, p, body)
      git(root, ['add', '--', p])
    }
  }
  git(root, ['commit', '-q', '--allow-empty', '-m', 'work'])
  return root
}

function writePlan(root, items) {
  const lines = ['---', 'doc: plan', 'schema: 1', 'dish: scope-tests', 'delivery_branch: main', 'items:']
  for (const it of items) {
    const parts = [`slug: ${it.slug}`, 'status: todo', 'depends_on: []', 'heavy: false']
    if (it.dropsTests) parts.push('drops_tests: true')
    parts.push(`files: [${it.files.join(', ')}]`)
    lines.push(`  - { ${parts.join(', ')} }`)
  }
  lines.push('---', '', '## Dish', '', 'Fixture plan.', '')
  const planPath = path.join(root, 'PLAN.md')
  fs.writeFileSync(planPath, lines.join('\n'))
  return planPath
}

const run = (root, args) => spawnSync(process.execPath, [SCOPE, ...args], { cwd: root, encoding: 'utf8' })

const JS_TWO = "test('a', () => {})\ntest('b', () => {})\n"
const PY_ONE = 'def test_x():\n    assert True\n'

test('T1: a deleted test file is flagged with its case count', () => {
  const root = makeRepo({ base: { 'tests/test_old.py': PY_ONE, 'src/a.py': 'x = 1\n' }, change: { 'tests/test_old.py': null } })
  const r = run(root, ['--tests', writePlan(root, [{ slug: 'a', files: ['tests/'] }]), 'a'])
  assert.equal(r.status, 1, r.stderr)
  assert.equal(r.stdout, 'test deleted: tests/test_old.py (1 tests)\n')
})

test('T2: fewer test cases in a test file than before is flagged', () => {
  const root = makeRepo({ base: { 'src/a.test.js': JS_TWO }, change: { 'src/a.test.js': "test('a', () => {})\n" } })
  const r = run(root, ['--tests', writePlan(root, [{ slug: 'a', files: ['src/'] }]), 'a'])
  assert.equal(r.status, 1, r.stderr)
  assert.equal(r.stdout, 'tests removed: src/a.test.js (2 -> 1)\n')
})

test('T3: an added skip or focus marker is flagged', () => {
  const cases = [
    ['src/a.test.js', JS_TWO, "test.skip('a', () => {})\ntest('b', () => {})\n"],
    ['src/a.test.js', JS_TWO, "test.only('a', () => {})\ntest('b', () => {})\n"],
    ['tests/test_x.py', PY_ONE, '@pytest.mark.skip\ndef test_x():\n    assert True\n'],
    ['src/FooTest.java', '@Test\nvoid a() {}\n', '@Disabled\n@Test\nvoid a() {}\n'],
    ['pkg/a_test.go', 'func TestA(t *testing.T) {}\n', 'func TestA(t *testing.T) {\n  t.Skip("later")\n}\n'],
  ]
  for (const [file, before, after] of cases) {
    const root = makeRepo({ base: { [file]: before }, change: { [file]: after } })
    const r = run(root, ['--tests', writePlan(root, [{ slug: 'a', files: ['./'] }]), 'a'])
    assert.equal(r.status, 1, `${file}: ${r.stderr}`)
    assert.equal(r.stdout, `test disabled: ${file} (0 -> 1 skip or focus markers)\n`, file)
  }
})

test('T4: adding tests, editing a fixture, or moving a test file passes', () => {
  const root = makeRepo({
    base: { 'src/a.test.js': JS_TWO, 'test/fixtures/data.json': '{}\n', 'tests/test_old.py': PY_ONE },
    change: { 'src/a.test.js': `${JS_TWO}test('c', () => {})\n`, 'test/fixtures/data.json': null },
    renames: [['tests/test_old.py', 'tests/unit/test_old.py']],
  })
  const r = run(root, ['--tests', writePlan(root, [{ slug: 'a', files: ['./'] }]), 'a'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'tests OK: no test deleted, removed or disabled in a\n')
})

test('T5: an item marked drops_tests: true passes even when it deletes tests', () => {
  const root = makeRepo({ base: { 'tests/test_old.py': PY_ONE }, change: { 'tests/test_old.py': null } })
  const plan = writePlan(root, [{ slug: 'a', dropsTests: true, files: ['tests/'] }])
  const r = run(root, ['--tests', '--json', plan, 'a'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout), { item: 'a', base: 'main', head: 'HEAD', dropsTests: true, flags: [], ok: true })
})

test('T6: --tests with --report is a usage error', () => {
  const root = makeRepo({ base: { 'README.md': 'x\n' } })
  const r = run(root, ['--tests', '--report', 'r.md', '--item', 'a'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /^usage: brigade-scope/)
})
