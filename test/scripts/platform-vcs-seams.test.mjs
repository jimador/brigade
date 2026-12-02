// Checks that every git worktree command in execute and the busser goes through a named seam,
// so a version-control hook can replace worktrees by changing only those functions:
//   execute: makeWorkspace (add) and releaseWorkspace (remove)
//   busser:  worktrees (list), releaseWorktree (remove), isContained (the containment check)
// No seam ever removes a worktree with force.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n')

const FILES = {
  'workflows/src/brigade-execute.js': ['makeWorkspace', 'releaseWorkspace'],
  'scripts/brigade-busser': ['worktrees', 'releaseWorktree'],
}

// A git worktree subcommand spelled as text, or 'worktree' passed as a git argv element: first
// in an argv array, or followed by another string argument. A row kind such as
// { kind: 'worktree' } is neither, so it does not count.
const WORKTREE_CMD = /\bworktree\s+(add|remove|list|prune|move|lock|unlock|repair)\b|\[\s*['"]worktree['"]|['"]worktree['"]\s*,\s*['"]/
const FORCE = /--force\b|(^|[\s'"])-f([\s'"]|$)/

// Finds where a top-level function or const arrow starts, then follows its braces to the line
// that closes it. A one-line arrow with no open brace left at the end of the line ends there.
function seamRange(lines, name) {
  const decl = new RegExp('^(export\\s+)?(function\\s+' + name + '\\s*\\(|const\\s+' + name + '\\s*=)')
  const start = lines.findIndex((l) => decl.test(l))
  assert.notEqual(start, -1, 'seam ' + name + ' is not declared')
  let depth = 0
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') depth++
      else if (ch === '}') depth--
    }
    if (depth <= 0) return [start, i]
  }
  assert.fail('seam ' + name + ' never closes')
}

// Comment lines describe the seams; only code and prompt text count as invocations.
const isComment = (line) => line.trim().startsWith('//')

for (const [rel, seams] of Object.entries(FILES)) {
  const lines = read(rel)
  const ranges = seams.map((name) => ({ name, range: seamRange(lines, name) }))

  test(rel + ': every git worktree command sits inside a seam', () => {
    const strays = []
    lines.forEach((line, i) => {
      if (isComment(line) || !WORKTREE_CMD.test(line)) return
      if (!ranges.some(({ range: [a, b] }) => i >= a && i <= b)) strays.push((i + 1) + ': ' + line.trim())
    })
    assert.deepEqual(strays, [], 'worktree commands outside the seams')
  })

  test(rel + ': no seam removes a worktree with force', () => {
    for (const { name, range: [a, b] } of ranges) {
      for (let i = a; i <= b; i++) {
        if (isComment(lines[i])) continue
        assert.doesNotMatch(lines[i], FORCE, name + ' line ' + (i + 1) + ' passes force')
      }
    }
  })
}

test('the busser applies worktree removal through releaseWorktree', () => {
  const src = read('scripts/brigade-busser').join('\n')
  assert.match(src, /releaseWorktree\(ctx\.root, row\.path\)/)
  assert.match(src, /export function isContained\(/)
})

test('the landing prompt tears a worktree down through releaseWorkspace', () => {
  const src = read('workflows/src/brigade-execute.js').join('\n')
  assert.match(src, /\$\{releaseWorkspace\(worktreePath\)\}/)
  assert.match(src, /\$\{workspace\.create\}/)
})
