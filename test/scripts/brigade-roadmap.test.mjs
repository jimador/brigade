// Tests for scripts/brigade-roadmap, the zero-token roadmap CLI. Each test runs the real script
// against a fixture roadmap under test/scripts/fixtures/roadmap/ or a temporary copy of one that
// a test has broken or repaired on purpose. Run with `node --test test/scripts/*.test.mjs`.
//
// Contract (scripts/brigade-roadmap). Clause ids are local to this file.
//   E1 ensures: `check [--json] [--complete] <dir>` exits 1 with one line per problem (duplicate
//      ids, dangling refs, parent and dependency cycles with their path, unready leaves naming
//      the unmet rules, split nodes with no children; with --complete also open nodes,
//      `parked_node: <id>: parked by <question>` for every `drill: parked` node, uncovered
//      inventory (a parked node and its descendants cover nothing), accepted requirements with
//      no leaf, ready leaves with no ticket, split nodes with no ticket outside a parked branch,
//      and with --board the E5 link gaps), exits 0 with
//      `roadmap OK: <n> nodes, <m> leaves ready`, and with --json prints
//      { ok, problems: [{ code, id, message }] }.
//   E2 ensures: `next [--json] <dir>` prints the frontier batch for the saved mode and focus,
//      then parked nodes with the questions that park them; `focus complete` when a dfs focus
//      has no open nodes.
//   E3 ensures: `sync <dir> --board <board_dir>` copies each published node's ticket status
//      from the board file whose frontmatter id matches into the node, reporting changes, and
//      never edits the board. Board words go back to brigade statuses through the status
//      mapping in the nearest .brigade/config.md above <dir> (`--config <path>` overrides).
//   E4 ensures: `status <dir>` prints derived status per epic and per requirement, and lists
//      each feature or story that has a ticket and children under `features and stories:`.
//   E5 ensures: `links [--json] <dir> [--board <board_dir>]` lists, for every published node,
//      each published `depends_on` prerequisite missing from the ticket's `blocked_by` on the
//      board (or from the node's own `blocked_by` with no board), and exits 1 when any is. A
//      prerequisite with children stands for the tickets of its leaves, at any depth; a leaf
//      under it with no ticket yet makes the edge pending, which is reported but never a gap.
//      Board `blocked_by` lists read past blank and `#` comment lines, and each entry may be a bare
//      id or an Obsidian wikilink. With --board it also checks each ticket's `parent_ticket`
//      against its parent node's ticket and reports board tickets that name the same roadmap node
//      twice; the L clauses above the wikilink tests spell these out. A flow list splits only on
//      commas outside quotes and outside [[ ]], and a board link may name a ticket by its file
//      name; the R clauses above the last tests spell these out, with the check --complete
//      report of split nodes that have no ticket.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CLI = path.join(ROOT, 'scripts', 'brigade-roadmap')
const FIXTURES = path.join(ROOT, 'test', 'scripts', 'fixtures', 'roadmap')

function run(...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n').filter(Boolean) }
}

// Every temporary folder a test makes, removed when the file finishes.
const temps = []
after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }) })
function tempDir(prefix = 'brigade-roadmap-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  temps.push(dir)
  return dir
}

// A throwaway copy of a fixture roadmap, so a test can break or repair it.
function copy(name) {
  const dir = tempDir()
  fs.cpSync(path.join(FIXTURES, name), dir, { recursive: true })
  return dir
}

const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  fs.writeFileSync(path.join(dir, rel), text)
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8')

// T-2 in the valid fixture is a leaf that fails readiness on purpose; this makes it ready.
const READY_T2 = `---
doc: roadmap_node
id: T-2
level: task
parent: F-1
title: Turn off the export job
drill: leaf
satisfies: [R-1]
depends_on: [T-1]
repo: acme/api
status: in_progress
size_swag: XS
sources: [briefs/export.md]
---

## Goal

Stop the old job once the loader is live.

## Acceptance criteria

- [ ] The old job no longer runs.
`

function repaired() {
  const dir = copy('valid')
  write(dir, 'nodes/T-2.md', READY_T2)
  return dir
}

const setFrontmatter = (dir, rel, key, value) => {
  const text = read(dir, rel)
  write(dir, rel, new RegExp(`^${key}:.*$`, 'm').test(text)
    ? text.replace(new RegExp(`^${key}:.*$`, 'm'), `${key}: ${value}`)
    : text.replace(/\n---\n/, `\n${key}: ${value}\n---\n`))
}

test('E1 check passes a sound roadmap with the node and ready-leaf counts', () => {
  const r = run('check', repaired())
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, ['roadmap OK: 10 nodes, 3 leaves ready'])
  const j = run('check', '--json', repaired())
  assert.equal(j.code, 0)
  assert.deepEqual(JSON.parse(j.out), { ok: true, problems: [] })
})

test('E1 check names every unmet readiness rule of a leaf on one line', () => {
  const r = run('check', path.join(FIXTURES, 'valid'))
  assert.equal(r.code, 1)
  assert.equal(r.lines.length, 1)
  assert.match(r.lines[0], /^leaf_not_ready: T-2: /)
  for (const rule of ['criteria', 'repo', 'trace', 'size', 'brief']) assert.match(r.lines[0], new RegExp(`\\b${rule} \\(`))
  assert.doesNotMatch(r.lines[0], /\bgoal \(/, 'a rule the leaf meets is not named')
})

test('E1 check reports dangling refs and both kinds of cycle with their paths', () => {
  const r = run('check', '--json', path.join(FIXTURES, 'cycle'))
  assert.equal(r.code, 1)
  const { ok, problems } = JSON.parse(r.out)
  assert.equal(ok, false)
  for (const p of problems) assert.deepEqual(Object.keys(p), ['code', 'id', 'message'])
  const of = (code) => problems.filter((p) => p.code === code)
  assert.deepEqual(of('dangling_ref').map((p) => p.message), [
    'parent names unknown node E-9', 'depends_on names unknown node T-9',
    'satisfies names unknown requirement R-9', 'covers names unknown inventory row I-7',
  ])
  assert.deepEqual(of('parent_cycle').map((p) => [p.id, p.message]), [['F-1', 'parent cycle: F-1 -> F-2 -> F-1']])
  assert.deepEqual(of('dependency_cycle').map((p) => p.message), [
    'dependency cycle: T-1 -> T-2 -> T-1', 'dependency cycle: T-1 -> T-2 -> T-3 -> T-1',
  ])
  const text = run('check', path.join(FIXTURES, 'cycle'))
  assert.equal(text.lines.length, problems.length, 'one text line per problem')
  assert.ok(text.lines.includes('parent_cycle: F-1: parent cycle: F-1 -> F-2 -> F-1'))
})

test('E1 check reports a duplicate id and a split node with no children', () => {
  const dir = repaired()
  write(dir, 'nodes/T-9.md', read(dir, 'nodes/T-1.md'))
  setFrontmatter(dir, 'nodes/F-4.md', 'drill', 'split')
  const { problems } = JSON.parse(run('check', '--json', dir).out)
  const dup = problems.find((p) => p.code === 'duplicate_id')
  assert.ok(dup, JSON.stringify(problems))
  assert.equal(dup.id, 'T-1')
  assert.match(dup.message, /nodes\/T-1\.md.*nodes\/T-9\.md|nodes\/T-9\.md.*nodes\/T-1\.md/)
  assert.deepEqual(problems.filter((p) => p.code === 'split_no_children').map((p) => p.id), ['F-4'])
})

test('E1 check --complete also fails open nodes, coverage gaps and unpublished ready leaves', () => {
  const dir = repaired()
  assert.equal(run('check', dir).code, 0)
  const r = run('check', '--complete', dir)
  assert.equal(r.code, 1)
  assert.deepEqual(r.lines.map((l) => l.split(': ').slice(0, 2).join(' ')), [
    'open_node F-2', 'open_node F-4', 'open_node S-1', 'unpublished_leaf T-2', 'unpublished_leaf T-3',
    'unpublished_parent E-2', 'unpublished_parent F-1', 'unpublished_parent F-3',
  ])

  const orphan = copy('orphan')
  write(orphan, 'nodes/T-1.md', `---
doc: roadmap_node
id: T-1
level: task
parent: E-1
title: Loader
drill: leaf
satisfies: [R-1]
repo: acme/api
ticket: ACME-2
status: done
size_swag: S
sources: [briefs/export.md]
---

## Goal

Load orders.

## Acceptance criteria

- [x] Orders load.
`)
  assert.equal(run('check', orphan).code, 0)
  const { problems } = JSON.parse(run('check', '--json', '--complete', orphan).out)
  assert.deepEqual(problems.map((p) => [p.code, p.id]), [
    ['uncovered_inventory', 'I-2'], ['unsatisfied_requirement', 'R-2'],
    ['unpublished_parent', 'E-1'],
  ])
})

test('E1 check --complete fails a parked branch and the inventory only it covers', () => {
  const dir = repaired()
  setFrontmatter(dir, 'nodes/F-2.md', 'drill', 'parked')
  setFrontmatter(dir, 'nodes/E-2.md', 'drill', 'parked')
  assert.equal(run('check', dir).code, 0, 'parking is fine until the roadmap claims to be complete')
  const r = run('check', '--complete', dir)
  assert.equal(r.code, 1, r.out)
  assert.ok(r.lines.includes('parked_node: F-2: parked by retention-window'), r.out)
  assert.ok(r.lines.some((l) => l.startsWith('parked_node: E-2: ')), r.out)
  // I-2 is covered by T-3 and I-4 by F-4, both under the parked E-2; I-1 is covered by live F-1.
  const { problems } = JSON.parse(run('check', '--json', '--complete', dir).out)
  assert.deepEqual(problems.filter((p) => p.code === 'uncovered_inventory').map((p) => p.id), ['I-2', 'I-4'])
  assert.deepEqual(problems.filter((p) => p.code === 'parked_node').map((p) => p.id), ['E-2', 'F-2'])

  // A single parked epic covering an inventory row no longer passes.
  const orphan = copy('orphan')
  write(orphan, 'nodes/T-1.md', `---
doc: roadmap_node
id: T-1
level: task
parent: E-1
title: Loader
drill: leaf
satisfies: [R-1, R-2]
repo: acme/api
ticket: ACME-2
status: done
size_swag: S
sources: [briefs/export.md]
---

## Goal

Load orders.

## Acceptance criteria

- [x] Orders load.
`)
  write(orphan, 'nodes/E-2.md', '---\ndoc: roadmap_node\nid: E-2\nlevel: epic\ntitle: Orders table\ndrill: parked\ncovers: [I-2]\n---\n\n## Goal\n\nLater.\n')
  const o = JSON.parse(run('check', '--json', '--complete', orphan).out)
  assert.deepEqual(o.problems.map((p) => [p.code, p.id]), [['parked_node', 'E-2'], ['uncovered_inventory', 'I-2'], ['unpublished_parent', 'E-1']])
  setFrontmatter(orphan, 'nodes/E-2.md', 'drill', 'leaf')
  assert.ok(!JSON.parse(run('check', '--json', '--complete', orphan).out).problems.some((p) => p.code === 'uncovered_inventory'))
})

test('E1 check refuses a folder with no ROADMAP.md and bad arguments with exit 2', () => {
  const empty = tempDir()
  assert.equal(run('check', empty).code, 2)
  assert.equal(run('check').code, 2)
  assert.equal(run('check', '--board', 'x', empty).code, 2)
  assert.equal(run('frobnicate', empty).code, 2)
})

test('E2 next prints the bfs batch, then parked nodes with the questions that park them', () => {
  const r = run('next', path.join(FIXTURES, 'valid'))
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.lines, [
    'batch (bfs): 1 node',
    '  F-4  Audit trail',
    'parked: 1 node',
    '  F-2  Archive raw exports — retention-window',
  ])
  const j = JSON.parse(run('next', '--json', path.join(FIXTURES, 'valid')).out)
  assert.equal(j.mode, 'bfs')
  assert.deepEqual(j.nodes, [{ id: 'F-4', title: 'Audit trail', depth: 1 }])
  assert.deepEqual(j.parked, [{ id: 'F-2', title: 'Archive raw exports', questions: ['retention-window'] }])
  assert.equal(j.focus_complete, false)
})

test('E2 next follows a dfs focus deepest first and says when the focus is complete', () => {
  const dir = copy('valid')
  setFrontmatter(dir, 'ROADMAP.md', 'mode', 'dfs')
  setFrontmatter(dir, 'ROADMAP.md', 'focus', 'E-2')
  setFrontmatter(dir, 'nodes/F-3.md', 'drill', 'parked')
  const r = run('next', dir)
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.lines, [
    'batch (dfs, focus E-2): 2 nodes',
    '  S-1  Alert on a mismatch',
    '  F-4  Audit trail',
    'parked: 1 node',
    '  F-3  Row count checks — drill: parked',
  ])

  setFrontmatter(dir, 'nodes/S-1.md', 'drill', 'split')
  setFrontmatter(dir, 'nodes/F-4.md', 'drill', 'leaf')
  const done = run('next', dir)
  assert.equal(done.lines[0], 'focus complete: E-2')
  assert.equal(JSON.parse(run('next', '--json', dir).out).focus_complete, true)
  assert.equal(run('next', path.join(FIXTURES, 'cycle')).lines[0], 'focus complete: E-1')

  setFrontmatter(dir, 'ROADMAP.md', 'focus', 'E-7')
  const bad = run('next', dir)
  assert.equal(bad.code, 1)
  assert.match(bad.err, /unknown focus E-7/)
})

test('E3 sync copies ticket status into nodes, reports changes and never edits the board', () => {
  const dir = copy('valid')
  setFrontmatter(dir, 'nodes/T-3.md', 'ticket', 'ACME-9')
  const board = tempDir('brigade-roadmap-board-')
  // Matched by frontmatter id, not the file name.
  write(board, 'replace-export.md', '---\nid: ACME-1\ntitle: Replace the export\nstatus: in_progress   # identity\n---\n\nBody.\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: in_review\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: done\n---\n')
  write(board, 'stray.md', '---\nid: OTHER-1\nstatus: todo\n---\n')
  const before = Object.fromEntries(fs.readdirSync(board).map((n) => [n, read(board, n)]))
  const t1 = read(dir, 'nodes/T-1.md')

  const r = run('sync', dir, '--board', board)
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, [
    'T-1: done -> in_review (ticket ACME-7)',
    'T-3: blocked -> done (ticket ACME-9)',
    'sync: 2 changed, 1 unchanged, 0 skipped',
  ])
  assert.equal(read(dir, 'nodes/T-1.md'), t1.replace('status: done', 'status: in_review'), 'only the status line changes')
  assert.match(read(dir, 'nodes/T-3.md'), /^status: done$/m)
  assert.deepEqual(Object.fromEntries(fs.readdirSync(board).map((n) => [n, read(board, n)])), before, 'board untouched')
  assert.equal(run('sync', dir, '--board', board).lines.at(-1), 'sync: 0 changed, 3 unchanged, 0 skipped')
})

test('E3 sync adds a missing status key and skips tickets it cannot match', () => {
  const dir = copy('valid')
  setFrontmatter(dir, 'nodes/F-4.md', 'ticket', 'ACME-4')
  setFrontmatter(dir, 'nodes/E-2.md', 'ticket', 'ACME-5')
  setFrontmatter(dir, 'nodes/T-3.md', 'ticket', 'ACME-6')
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-4.md', '---\nstatus: todo\n---\n')
  write(board, 'ACME-5.md', '---\nid: ACME-5\nstatus: Shipped\n---\n')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\n---\n')
  const r = run('sync', dir, '--board', board)
  assert.equal(r.code, 1, 'an unmatched ticket fails the run')
  assert.ok(r.lines.includes('F-4: (none) -> todo (ticket ACME-4)'), r.out)
  assert.match(read(dir, 'nodes/F-4.md'), /^status: todo\n---$/m)
  assert.ok(r.lines.some((l) => /^skipped: E-2: ticket ACME-5 has unknown status "Shipped"/.test(l)), r.out)
  assert.ok(r.lines.includes('skipped: T-3: ticket ACME-6 is not on the board'), r.out)
  assert.doesNotMatch(read(dir, 'nodes/E-2.md'), /^status:/m)
  assert.equal(run('sync', dir).code, 2, '--board is required')
  assert.equal(run('sync', dir, '--board', path.join(board, 'missing')).code, 2)
})

test('E3 sync maps board words back through the status mapping in .brigade/config.md', () => {
  const root = tempDir('brigade-roadmap-repo-')
  const dir = path.join(root, '.brigade', 'roadmaps', 'orders')
  fs.cpSync(path.join(FIXTURES, 'valid'), dir, { recursive: true })
  setFrontmatter(dir, 'nodes/T-3.md', 'ticket', 'ACME-9')
  // The template's shape: the mapping under its own heading, comments, a board with no rework
  // column mapping rework onto the in_progress word, and merging left commented out.
  write(root, '.brigade/config.md', `# Brigade config — acme

## Source

- source: local
- done: not-a-mapping-line   # outside the mapping section, ignored

### Status mapping (abstract → native)

- backlog: backlog
- todo: todo
- rework: building           # this board has no rework column
- in_progress: building
- in_review: review
# - merging: merging
- done: shipped
- blocked: blocked

## Repo

- main_branch: main
`)
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: building\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: review\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: shipped\n---\n')
  const r = run('sync', dir, '--board', board)
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, [
    'T-1: done -> in_review (ticket ACME-7)',
    'T-3: blocked -> done (ticket ACME-9)',
    'sync: 2 changed, 1 unchanged, 0 skipped',
  ])
  assert.match(read(dir, 'nodes/T-3.md'), /^status: done$/m, 'the node gets the brigade word, not the board word')

  // A brigade word the config renamed is not a board word any more.
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: done\n---\n')
  const stale = run('sync', dir, '--board', board)
  assert.equal(stale.code, 1)
  assert.ok(stale.lines.some((l) => /^skipped: T-3: ticket ACME-9 has unknown status "done"/.test(l)), stale.out)

  // --config wins over the folder's own config; a missing one is an I/O error.
  const other = path.join(tempDir(), 'config.md')
  write(path.dirname(other), 'config.md', '## Source\n\n### Status mapping\n\n- done: done\n')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\n---\n')
  const o = run('sync', dir, '--board', board, '--config', other)
  assert.equal(o.code, 0, o.out + o.err)
  assert.deepEqual(o.lines, ['T-1: in_review -> done (ticket ACME-7)', 'sync: 1 changed, 2 unchanged, 0 skipped'])
  assert.equal(run('sync', dir, '--board', board, '--config', path.join(root, 'nope.md')).code, 2)
  assert.equal(run('sync', dir, '--board', board, '--config').code, 2)
})

test('E3 a partial mapping keeps the statuses it leaves out, and a status beats an alias of its word', () => {
  const dir = copy('valid')
  setFrontmatter(dir, 'nodes/T-3.md', 'ticket', 'ACME-9')
  // Only rework is mapped, onto the in_progress word; in_progress itself keeps its own word.
  const config = path.join(tempDir(), 'config.md')
  write(path.dirname(config), 'config.md', '### Status mapping\n\n- rework: in_progress\n')
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: in_progress\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: rework\n---\n')
  const r = run('sync', dir, '--board', board, '--config', config)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [
    'T-1: done -> in_progress (ticket ACME-7)',
    'skipped: T-3: ticket ACME-9 has unknown status "rework" in ' + path.join(board, 'ACME-9.md'),
    'sync: 1 changed, 1 unchanged, 1 skipped',
  ])
  assert.match(read(dir, 'nodes/E-1.md'), /^status: in_progress$/m, 'an in_progress node is never rewritten to rework')

  // A status named after a word beats any alias of it, whichever line comes first.
  write(path.dirname(config), 'config.md', '### Status mapping\n\n- in_review: done\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\n---\n')
  const d = run('sync', dir, '--board', board, '--config', config)
  assert.equal(d.code, 0, d.out + d.err)
  assert.deepEqual(d.lines, [
    'T-1: in_progress -> done (ticket ACME-7)',
    'T-3: blocked -> todo (ticket ACME-9)',
    'sync: 2 changed, 1 unchanged, 0 skipped',
  ])
})

test('E4 status prints derived status per epic and per requirement', () => {
  const r = run('status', path.join(FIXTURES, 'valid'))
  assert.equal(r.code, 0, r.err)
  const rows = r.lines.map((l) => l.trim().split(/\s+/).slice(0, 3))
  assert.deepEqual(rows.slice(0, 3), [['epics:'], ['E-1', 'in_progress', 'Replace'], ['E-2', 'blocked', 'Prove']])
  assert.deepEqual(rows.slice(3), [
    ['requirements:'], ['R-1', 'met', 'accepted'], ['R-2', 'unmet', 'accepted'], ['R-3', 'unmet', 'proposed'], ['R-4', 'unmet', 'dropped'],
  ])

  const dir = copy('valid')
  setFrontmatter(dir, 'nodes/T-2.md', 'status', 'done')
  setFrontmatter(dir, 'nodes/F-2.md', 'status', 'done')
  setFrontmatter(dir, 'nodes/T-3.md', 'status', 'done')
  const after = run('status', dir).lines.map((l) => l.trim().split(/\s+/).slice(0, 2).join(' '))
  assert.ok(after.includes('E-1 done'), after.join('\n'))
  assert.ok(after.includes('R-2 met'), after.join('\n'))
})

// Clauses for the features-and-stories section of `status`.
//   S1 ensures: after the epic lines and before `requirements:`, one line per non-epic node that
//      has children and a ticket, in id order, under a `features and stories:` heading.
//   S2 ensures: when no node qualifies, neither the heading nor any line is printed.
//   S3 ensures: a node with a ticket but no children is not listed.
test('E4 status lists published features and stories after the epics', () => {
  // S2: the unmodified fixture has no ticketed parent, so no heading and no lines.
  const plain = run('status', path.join(FIXTURES, 'valid'))
  assert.equal(plain.code, 0, plain.err)
  assert.ok(!plain.lines.includes('features and stories:'), plain.out)

  const dir = copy('valid')
  setFrontmatter(dir, 'nodes/F-1.md', 'ticket', 'ACME-2')
  setFrontmatter(dir, 'nodes/F-2.md', 'ticket', 'ACME-3')
  const r = run('status', dir)
  assert.equal(r.code, 0, r.err)
  const head = r.lines.indexOf('features and stories:')
  const reqs = r.lines.indexOf('requirements:')
  assert.ok(head > 0 && reqs > head, r.out)
  // S1: the heading follows the last epic line, and the first row is F-1 with its derived status.
  assert.equal(r.lines[head - 1].trim().split(/\s+/)[0], 'E-2', r.out)
  const section = r.lines.slice(head + 1, reqs).map((l) => l.trim().split(/\s+/).slice(0, 2))
  assert.deepEqual(section[0], ['F-1', 'in_progress'], r.out)
  // S3: F-2 has a ticket but no children, so it is not listed.
  assert.equal(section.length, 1, r.out)
  assert.ok(!r.out.includes('F-2'), r.out)
  assert.equal(r.lines[reqs], 'requirements:', r.out)
})

// T-2 and T-3 both depend on T-1 (ticket ACME-7); this publishes them as ACME-8 and ACME-9.
function published() {
  const dir = repaired()
  setFrontmatter(dir, 'nodes/T-2.md', 'ticket', 'ACME-8')
  setFrontmatter(dir, 'nodes/T-3.md', 'ticket', 'ACME-9')
  return dir
}

test('E5 links lists published prerequisites missing from blocked_by, from the node records', () => {
  const dir = published()
  const r = run('links', dir)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [
    'missing_blocked_by: T-2: ticket ACME-8 is not blocked_by ACME-7 (T-1)',
    'missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-7 (T-1)',
  ])
  setFrontmatter(dir, 'nodes/T-2.md', 'blocked_by', '[ACME-7]')
  const j = run('links', '--json', dir)
  assert.equal(j.code, 1)
  assert.deepEqual(JSON.parse(j.out), {
    ok: false,
    checked: 4,
    missing: [{ node: 'T-3', ticket: 'ACME-9', depends_on: 'T-1', depends_on_ticket: 'ACME-7' }],
    unchecked: [],
    pending: [],
  })
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7]')
  assert.deepEqual(run('links', dir).lines, ['links OK: 4 published nodes checked'])

  // An unpublished prerequisite has no ticket to link yet, so it is not a gap.
  const early = published()
  setFrontmatter(early, 'nodes/T-1.md', 'ticket', '')
  const e = run('links', early)
  assert.equal(e.code, 0, e.out)
  assert.deepEqual(e.lines, ['links OK: 3 published nodes checked'])
})

test('E5 links reads blocked_by from the markdown board, and check --complete --board runs it', () => {
  const dir = published()
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\n---\n')
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]   # loader first\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: []\n---\n')
  const before = Object.fromEntries(fs.readdirSync(board).map((n) => [n, read(board, n)]))
  // The node record says linked, the board does not: the board wins.
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7]')
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, ['missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-7 (T-1)'])

  const c = JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out)
  assert.deepEqual(c.problems.filter((p) => p.code === 'missing_blocked_by').map((p) => [p.id, p.message]), [
    ['T-3', 'ticket ACME-9 is not blocked_by ACME-7 (T-1)'],
  ])
  assert.ok(!JSON.parse(run('check', '--json', '--complete', dir).out).problems.some((p) => p.code === 'missing_blocked_by'), 'no --board, no links check')
  assert.equal(run('check', '--board', board, dir).code, 2, '--board belongs with --complete')

  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by:\n  - "ACME-7"\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, ['links OK: 4 published nodes checked'])
  assert.ok(!JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out).problems.some((p) => p.code === 'missing_blocked_by'))

  fs.rmSync(path.join(board, 'ACME-8.md'))
  const gone = run('links', dir, '--board', board)
  assert.equal(gone.code, 1)
  assert.deepEqual(gone.lines, ['skipped: T-2: ticket ACME-8 is not on the board'])
  delete before['ACME-8.md']
  before['ACME-9.md'] = read(board, 'ACME-9.md')
  assert.deepEqual(Object.fromEntries(fs.readdirSync(board).map((n) => [n, read(board, n)])), before, 'board untouched')
  assert.equal(run('links', path.join(board, 'missing')).code, 2)
})

// Splits F-2 into a leaf T-4 and a story S-2 with one leaf T-5, publishes T-4 and T-5, and makes
// T-3 (the published leaf under F-3) depend on F-2 as well as T-1.
function splitPrerequisite() {
  const dir = published()
  setFrontmatter(dir, 'nodes/F-2.md', 'drill', 'split')
  const node = (id, level, parent, drill, ticket) => write(dir, `nodes/${id}.md`,
    `---\ndoc: roadmap_node\nid: ${id}\nlevel: ${level}\nparent: ${parent}\ntitle: Part of the archive\ndrill: ${drill}\n${ticket ? `ticket: ${ticket}\n` : ''}---\n\n## Goal\n\nArchive.\n`)
  node('T-4', 'task', 'F-2', 'leaf', 'ACME-20')
  node('S-2', 'story', 'F-2', 'split', '')
  node('T-5', 'task', 'S-2', 'leaf', 'ACME-21')
  setFrontmatter(dir, 'nodes/T-3.md', 'depends_on', '[T-1, F-2]')
  setFrontmatter(dir, 'nodes/T-2.md', 'blocked_by', '[ACME-7]')
  return dir
}

test('E5 links turns a dependency on a split node into its published leaves, at any depth', () => {
  const dir = splitPrerequisite()
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7]')
  const r = run('links', dir)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [
    'missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-20 (T-4, under F-2)',
    'missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-21 (T-5, under F-2)',
  ])
  const j = JSON.parse(run('links', '--json', dir).out)
  assert.deepEqual(j.missing.map((m) => [m.node, m.depends_on, m.depends_on_ticket, m.via]), [
    ['T-3', 'F-2', 'ACME-20', 'T-4'], ['T-3', 'F-2', 'ACME-21', 'T-5'],
  ])
  assert.deepEqual(j.pending, [])
  // Naming a leaf of the split node as well asks for its link once.
  setFrontmatter(dir, 'nodes/T-3.md', 'depends_on', '[T-1, F-2, T-5]')
  assert.equal(run('links', dir).lines.length, 2)
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7, ACME-20, ACME-21]')
  assert.deepEqual(run('links', dir).lines, ['links OK: 6 published nodes checked'])

  // A leaf under the split prerequisite with no ticket yet: pending, never a missing edit.
  setFrontmatter(dir, 'nodes/T-5.md', 'ticket', '')
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7]')
  const p = run('links', dir)
  assert.equal(p.code, 1, 'the published leaf T-4 is still a gap')
  assert.deepEqual(p.lines, [
    'pending: T-3: F-2 waits on unpublished T-5',
    'missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-20 (T-4, under F-2)',
  ])
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '[ACME-7, ACME-20]')
  const ok = run('links', dir)
  assert.equal(ok.code, 0, ok.out)
  assert.deepEqual(ok.lines, ['pending: T-3: F-2 waits on unpublished T-5', 'links OK: 5 published nodes checked'])
  const pj = JSON.parse(run('links', '--json', dir).out)
  assert.equal(pj.ok, true)
  assert.deepEqual(pj.pending, [{ node: 'T-3', ticket: 'ACME-9', depends_on: 'F-2', unpublished: ['T-5'] }])
})

test('E5 the board blocked_by list reads past blank and comment lines', () => {
  const dir = published()
  setFrontmatter(dir, 'nodes/T-1.md', 'ticket', 'ACME-101')
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-101.md', '---\nid: ACME-101\nstatus: done\n---\n')
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by:\n  - ACME-104\n  # the loader\n\n  - ACME-101\nstatus_note: x\n  - ACME-999\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by:\n  - ACME-104\n# the loader\n  - ACME-101   # loader\n---\n')
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, ['links OK: 4 published nodes checked'])
  // The list still ends at the next key.
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by:\n  - ACME-104\nowner: alex\n  - ACME-101\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, ['missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-101 (T-1)'])
})

// The board shape `links` proves beyond blocked_by. Clause ids are local to these tests.
//   L1. A board `blocked_by` entry or `parent_ticket` value is read as the ticket id it names:
//       [[ACME-7]], "[[ACME-7]]", [[ACME-7|the loader]], [[ACME-7#Goal]], the escaped pipe
//       [[ACME-7\|x]] and the scalar "[[ACME-7]] extra" all name ACME-7; a bare ACME-7 names
//       ACME-7; "[[]]" names nothing and is dropped. An alias with a comma inside a board flow
//       list stays part of its link and leaves no extra entry (R2). A node's own `blocked_by`
//       is read the same way when no board is given.
//   L2. ACME-77, bare or linked, never satisfies a need for ACME-7: ids are compared whole.
//   L3. With --board, a node whose ticket is on the board once and whose parent node has a ticket
//       must have that ticket in its board `parent_ticket`, or links prints
//       `missing_parent_ticket: <node>: ticket <ticket> has parent_ticket <have>, expected
//       <parent ticket> (<parent node>)`, with (none) for a missing or empty key. Epics and nodes
//       whose parent has no ticket are not checked.
//   L4. With --board, two or more board tickets with `roadmap: <slug>` and the same `node` of
//       the roadmap print `duplicate_ticket: <node>: <n> board tickets name <slug>/<node>:
//       <file>, ...` in board order. A ticket for another roadmap slug never counts.
//   L5. links exits 1 when any missing_blocked_by, missing_parent_ticket, duplicate_ticket or
//       skipped line prints, and `links OK` only when none did; --json with --board adds
//       `parents` and `duplicates` arrays, and `ok` covers them.
//   L6. check --complete --board adds problems missing_parent_ticket and duplicate_ticket, with
//       the node as id and the text after `<code>: <node>: ` as message.
//   L7. The E1 and E5 tests above keep passing unchanged.

// A board for published(): ACME-1 and ACME-7 plus the two dependents with the given frontmatter.
function wikiBoard(acme8, acme9) {
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\n---\n')
  write(board, 'ACME-8.md', `---\nid: ACME-8\nstatus: todo\n${acme8}---\n`)
  write(board, 'ACME-9.md', `---\nid: ACME-9\nstatus: todo\n${acme9}---\n`)
  return board
}

test('E5 links reads wikilinks in blocked_by as the ticket ids they name (L1, L2, L5)', () => {
  const dir = published()
  const board = wikiBoard('blocked_by: ["[[ACME-7]]"]\n', 'blocked_by:\n  - "[[ACME-7|the loader]]"\n')
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, ['links OK: 4 published nodes checked'])

  for (const value of ['[[ACME-7]]', '[[ACME-7\\|x]]', '["[[ACME-7|b,c]]"]', '[[ACME-30]], [[ACME-7]]', '"[[ACME-7]] extra"', '[ACME-7]']) {
    write(board, 'ACME-9.md', `---\nid: ACME-9\nstatus: todo\nblocked_by: ${value}\n---\n`)
    const v = run('links', dir, '--board', board)
    assert.equal(v.code, 0, `blocked_by: ${value}\n${v.out}${v.err}`)
    assert.deepEqual(v.lines, ['links OK: 4 published nodes checked'], value)
  }

  // A prefix of another id, and an empty link, name nothing ACME-9 needs.
  const miss = ['missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-7 (T-1)']
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: ["[[ACME-77]]", "[[]]"]\n---\n')
  const bad = run('links', dir, '--board', board)
  assert.equal(bad.code, 1)
  assert.deepEqual(bad.lines, miss)
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: [ACME-77]\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, miss)
  const j = JSON.parse(run('links', '--json', dir, '--board', board).out)
  assert.equal(j.ok, false)
  assert.deepEqual([j.parents, j.duplicates], [[], []])

  // With no board, the node's own blocked_by is read the same way.
  setFrontmatter(dir, 'nodes/T-2.md', 'blocked_by', '["[[ACME-7#Goal]]"]')
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '["[[ACME-7|the loader]]"]')
  const own = run('links', dir)
  assert.equal(own.code, 0, own.out + own.err)
  assert.deepEqual(own.lines, ['links OK: 4 published nodes checked'])
  setFrontmatter(dir, 'nodes/T-3.md', 'blocked_by', '["[[ACME-77]]"]')
  assert.deepEqual(run('links', dir).lines, miss)
})

test('E5 links checks each board ticket names its parent node ticket in parent_ticket (L3, L5, L6)', () => {
  const dir = published()
  setFrontmatter(dir, 'nodes/F-1.md', 'ticket', 'ACME-2')
  const board = wikiBoard('blocked_by: [ACME-7]\nparent_ticket: "[[ACME-1]]"\n', 'blocked_by: [ACME-7]\n')
  write(board, 'ACME-2.md', '---\nid: ACME-2\nstatus: todo\nparent_ticket: "[[ACME-1]]"\n---\n')
  write(board, 'ACME-7.md', '---\nid: ACME-7\nstatus: done\nparent_ticket: ACME-2\n---\n')
  // E-1 is an epic and T-3's parent F-3 has no ticket, so neither ACME-1 nor ACME-9 is checked.
  const wrong = 'missing_parent_ticket: T-2: ticket ACME-8 has parent_ticket ACME-1, expected ACME-2 (F-1)'
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [wrong])
  const j = JSON.parse(run('links', '--json', dir, '--board', board).out)
  assert.equal(j.ok, false)
  assert.deepEqual(j.parents, [{ node: 'T-2', ticket: 'ACME-8', parent: 'F-1', parent_ticket: 'ACME-2', have: 'ACME-1' }])
  assert.deepEqual(j.missing, [])
  const c = JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out)
  assert.deepEqual(c.problems.filter((p) => p.code === 'missing_parent_ticket'), [
    { code: 'missing_parent_ticket', id: 'T-2', message: wrong.slice('missing_parent_ticket: T-2: '.length) },
  ])

  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\n---\n')
  const none = run('links', dir, '--board', board)
  assert.equal(none.code, 1)
  assert.deepEqual(none.lines, ['missing_parent_ticket: T-2: ticket ACME-8 has parent_ticket (none), expected ACME-2 (F-1)'])
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: ""\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, none.lines)
  // A longer id that starts with the parent's never stands in for it.
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: "[[ACME-22]]"\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, ['missing_parent_ticket: T-2: ticket ACME-8 has parent_ticket ACME-22, expected ACME-2 (F-1)'])

  for (const value of ['[[ACME-2]]', '"[[ACME-2]] extra"', 'ACME-2', '"[[ACME-2|the loader]]"']) {
    write(board, 'ACME-8.md', `---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: ${value}\n---\n`)
    const ok = run('links', dir, '--board', board)
    assert.equal(ok.code, 0, `parent_ticket: ${value}\n${ok.out}${ok.err}`)
    assert.deepEqual(ok.lines, ['links OK: 5 published nodes checked'], value)
  }
  assert.ok(!JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out).problems.some((p) => p.code === 'missing_parent_ticket'))
})

test('E5 links reports two board tickets that name the same roadmap node (L4, L5, L6)', () => {
  const dir = published()
  const board = wikiBoard('blocked_by: [ACME-7]\nroadmap: order-export\nnode: T-2\n', 'blocked_by: [ACME-7]\nroadmap: order-export\nnode: T-3\n')
  const before = Object.fromEntries(fs.readdirSync(board).map((n) => [n, read(board, n)]))
  assert.deepEqual(run('links', dir, '--board', board).lines, ['links OK: 4 published nodes checked'])

  write(board, 'ACME-30.md', '---\nid: ACME-30\nstatus: todo\nroadmap: order-export\nnode: T-2\n---\n')
  const files = [path.join(board, 'ACME-30.md'), path.join(board, 'ACME-8.md')]
  const line = `duplicate_ticket: T-2: 2 board tickets name order-export/T-2: ${files.join(', ')}`
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [line])

  // Another roadmap's ticket for its own T-2, and tickets for a node this roadmap lacks, add nothing.
  write(board, 'ACME-31.md', '---\nid: ACME-31\nstatus: todo\nroadmap: other-plan\nnode: T-2\n---\n')
  write(board, 'ACME-40.md', '---\nid: ACME-40\nstatus: todo\nroadmap: order-export\nnode: T-99\n---\n')
  write(board, 'ACME-41.md', '---\nid: ACME-41\nstatus: todo\nroadmap: order-export\nnode: T-99\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, [line])
  const j = JSON.parse(run('links', '--json', dir, '--board', board).out)
  assert.equal(j.ok, false)
  assert.deepEqual(j.duplicates, [{ node: 'T-2', roadmap: 'order-export', files }])

  const c = JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out)
  assert.deepEqual(c.problems.filter((p) => p.code === 'duplicate_ticket'), [
    { code: 'duplicate_ticket', id: 'T-2', message: line.slice('duplicate_ticket: T-2: '.length) },
  ])
  for (const n of Object.keys(before)) assert.equal(read(board, n), before[n], 'board untouched')
})

// Fixes from a red-team review of check --complete and the board reader. Clause ids are local to
// these tests.
//   R1. check --complete prints `unpublished_parent: <id>: split <level> has no ticket` for every
//       `drill: split` node with an empty ticket outside a parked branch. Plain check never does.
//   R2. A board flow list splits only on commas outside quotes and outside [[ ... ]], so the
//       alias in "[[ACME-99|old label, ACME-7]]" never names ACME-7.
//   R3. With --board, a `blocked_by` entry or `parent_ticket` value that is no ticket's id but
//       is a ticket's file name without .md names that ticket, as Obsidian resolves [[x]]. A
//       value that is one ticket's id names that ticket even when it is another one's file name.

test('E5 check --complete reports split nodes with no ticket, and plain check does not (R1)', () => {
  const dir = published()
  // E-1 has ACME-1; E-2, F-1 and F-3 are the fixture's split nodes with no ticket.
  const plain = run('check', dir)
  assert.equal(plain.code, 0, plain.out)
  assert.ok(!plain.out.includes('unpublished_parent'), plain.out)
  const r = run('check', '--complete', dir)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, [
    'open_node: F-2: drill is still open',
    'open_node: F-4: drill is still open',
    'open_node: S-1: drill is still open',
    'unpublished_parent: E-2: split epic has no ticket',
    'unpublished_parent: F-1: split feature has no ticket',
    'unpublished_parent: F-3: split feature has no ticket',
  ])
  const j = JSON.parse(run('check', '--json', '--complete', dir).out)
  assert.deepEqual(j.problems.filter((p) => p.code === 'unpublished_parent').map((p) => [p.id, p.message]), [
    ['E-2', 'split epic has no ticket'], ['F-1', 'split feature has no ticket'], ['F-3', 'split feature has no ticket'],
  ])

  setFrontmatter(dir, 'nodes/F-1.md', 'ticket', 'ACME-2')
  const after = run('check', '--complete', dir)
  assert.ok(!after.lines.some((l) => l.startsWith('unpublished_parent: F-1: ')), after.out)
  assert.ok(after.lines.includes('unpublished_parent: F-3: split feature has no ticket'), after.out)
  // A split node under a parked branch is waiting on a question, not on a publish.
  setFrontmatter(dir, 'nodes/E-2.md', 'drill', 'parked')
  const parked = run('check', '--complete', dir)
  assert.ok(!parked.out.includes('unpublished_parent'), parked.out)
  assert.ok(!run('check', dir).out.includes('unpublished_parent'))
})

test('E5 an alias with a comma inside a quoted wikilink names only its target (R2)', () => {
  const dir = published()
  const board = wikiBoard('blocked_by: [ACME-7]\n', 'blocked_by: ["[[ACME-99|old label, ACME-7]]"]\n')
  const miss = ['missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-7 (T-1)']
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 1, r.out + r.err)
  assert.deepEqual(r.lines, miss)
  // The same alias with no quotes is still one link, and a quoted entry still splits from the next.
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: [[[ACME-99|old label, ACME-7]]]\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, miss)
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: ["[[ACME-99|a, b]]", "ACME-7"]   # loader\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, ['links OK: 4 published nodes checked'])
})

test('E5 board links resolve a ticket file name to the id inside it (R3)', () => {
  const dir = published()
  setFrontmatter(dir, 'nodes/F-1.md', 'ticket', 'ACME-2')
  const board = tempDir('brigade-roadmap-board-')
  write(board, 'ACME-1.md', '---\nid: ACME-1\nstatus: in_progress\n---\n')
  write(board, 'export-feature.md', '---\nid: ACME-2\nstatus: todo\nparent_ticket: ACME-1\n---\n')
  write(board, 'implement-loader.md', '---\nid: ACME-7\nstatus: done\nparent_ticket: "[[export-feature]]"\n---\n')
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: "[[export-feature|the export]]"\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: ["[[implement-loader]]"]\n---\n')
  const r = run('links', dir, '--board', board)
  assert.equal(r.code, 0, r.out + r.err)
  assert.deepEqual(r.lines, ['links OK: 5 published nodes checked'])
  const c = JSON.parse(run('check', '--json', '--complete', '--board', board, dir).out)
  assert.deepEqual(c.problems.filter((p) => p.code === 'missing_blocked_by' || p.code === 'missing_parent_ticket'), [])

  // A name that is no ticket's id or file name still reads as written.
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: ["[[implement-loaders]]"]\n---\n')
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: "[[export]]"\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, [
    'missing_blocked_by: T-3: ticket ACME-9 is not blocked_by ACME-7 (T-1)',
    'missing_parent_ticket: T-2: ticket ACME-8 has parent_ticket export, expected ACME-2 (F-1)',
  ])

  // ACME-7.md holds ACME-50, so ACME-7 is one ticket's id and another's file name: the id wins.
  write(board, 'ACME-7.md', '---\nid: ACME-50\nstatus: todo\n---\n')
  write(board, 'ACME-9.md', '---\nid: ACME-9\nstatus: todo\nblocked_by: ["[[ACME-7]]"]\n---\n')
  write(board, 'ACME-8.md', '---\nid: ACME-8\nstatus: todo\nblocked_by: [ACME-7]\nparent_ticket: ACME-2\n---\n')
  assert.deepEqual(run('links', dir, '--board', board).lines, ['links OK: 5 published nodes checked'])
})
