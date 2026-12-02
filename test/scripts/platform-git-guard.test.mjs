// Table tests for the subagent git guard: which shell commands count as a forced git
// cleanup and which are left alone. Run with
// node --test test/scripts/platform-git-guard.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forcedGitCommand, GUARD_REASON_PREFIX } from '../../hooks/stations/lib/git-guard.mjs'

const BT = '\x60'

// Wraps a command in bash -c the given number of times, quoting each layer.
function nestShells(command, times) {
  for (let i = 0; i < times; i++) command = 'bash -c ' + JSON.stringify(command)
  return command
}

// Each row is [command, what the reason should name].
const flagged = [
  ['git branch -D feature', 'git branch -D'],
  ['git branch --delete --force feature', 'git branch -D'],
  ['git branch --force --delete feature', 'git branch -D'],
  ['git branch -d -f feature', 'git branch -D'],
  ['git branch -df feature', 'git branch -D'],
  ['git branch -fd feature', 'git branch -D'],
  ['git branch -Dq feature', 'git branch -D'],
  ['git branch feature -D', 'git branch -D'],
  ['git branch --del --forc feature', 'git branch -D'],
  ['git worktree remove --force /path/to/repo/wt', 'git worktree remove --force'],
  ['git worktree remove -f wt', 'git worktree remove --force'],
  ['git worktree remove wt -f', 'git worktree remove --force'],
  ['git worktree remove -ff wt', 'git worktree remove --force'],
  ['git clean -fdx', 'git clean -fdx'],
  ['git clean -xdf', 'git clean -fdx'],
  ['git clean -dfx', 'git clean -fdx'],
  ['git clean -f -d -x', 'git clean -fdx'],
  ['git clean --force -d -x', 'git clean -fdx'],
  ['git clean -fdX', 'git clean -fdX'],
  ['git clean -X -f -d', 'git clean -fdX'],
  ['FOO=1 BAR=2 git branch -D x', 'git branch -D'],
  ['env GIT_TRACE=1 git branch -D x', 'git branch -D'],
  ['env -i PATH=/usr/bin git clean -fdx', 'git clean -fdx'],
  ["env -S 'git branch -D x'", 'git branch -D'],
  ['command git branch -D x', 'git branch -D'],
  ['exec git clean -fdx', 'git clean -fdx'],
  ['nice -n 10 git branch -D x', 'git branch -D'],
  ['nohup git branch -D x', 'git branch -D'],
  ['sudo -u alex git branch -D x', 'git branch -D'],
  ['timeout 5 git clean -fdx', 'git clean -fdx'],
  ['git -C /path/to/repo branch -D x', 'git branch -D'],
  ['git -c core.pager=cat branch -D x', 'git branch -D'],
  ['git --git-dir=/path/to/repo/.git --work-tree /path/to/repo branch -D x', 'git branch -D'],
  ['git --no-pager branch -D x', 'git branch -D'],
  ['/usr/bin/git branch -D x', 'git branch -D'],
  ['git \'branch\' "-D" x', 'git branch -D'],
  ['g\\it branch -D x', 'git branch -D'],
  ['echo hi; git branch -D x', 'git branch -D'],
  ['make && git branch -D x', 'git branch -D'],
  ['false || git worktree remove --force wt', 'git worktree remove --force'],
  ['git status | git branch -D x', 'git branch -D'],
  ['sleep 1 & git branch -D x', 'git branch -D'],
  ['git status 2>&1 && git branch -D x', 'git branch -D'],
  ['echo hi\ngit clean -fdx', 'git clean -fdx'],
  ['(cd /path/to/repo && git branch -D x)', 'git branch -D'],
  ['{ git branch -D x; }', 'git branch -D'],
  ['echo $(git branch -D x)', 'git branch -D'],
  ['echo ' + BT + 'git branch -D x' + BT, 'git branch -D'],
  ['git commit -m "$(git branch -D x)"', 'git branch -D'],
  ['echo "$\x7bNAME:-$(git clean -fdx)}"', 'git clean -fdx'],
  ["sh -c 'git branch -D x'", 'git branch -D'],
  ['bash -c "git clean -fdx"', 'git clean -fdx'],
  ["bash -lc 'cd /path/to/repo && git worktree remove --force wt'", 'git worktree remove --force'],
  ['sh -c "sh -c \'git branch -D x\'"', 'git branch -D'],
  ["eval 'git branch -D x'", 'git branch -D'],
  ['git branch --merged | xargs git branch -D', 'git branch -D'],
  ['xargs -n1 git branch -D < branches.txt', 'git branch -D'],
  ['find . -name stale -exec git branch -D {} \\;', 'git branch -D'],
  ['if git branch -D x; then echo gone; fi', 'git branch -D'],
  ['for b in a b; do git branch -D "$b"; done', 'git branch -D'],
  ['$GIT branch -D x', 'git branch -D'],
  ['cat <<EOF\n$(git branch -D x)\nEOF', 'git branch -D'],
]

const allowed = [
  '',
  'git branch -d x',
  'git branch -d -q x',
  'git branch -f x main',
  'git branch --list',
  'git -C /path/to/repo branch -d x',
  'git commit -m "never run git branch -D"',
  "git commit -m 'git clean -fdx is banned here'",
  'echo git clean -fdx',
  'echo "git branch -D x"',
  "printf '%s\\n' git branch -D x",
  'git worktree remove x',
  'git worktree remove /path/to/repo/wt',
  'git worktree prune',
  'git worktree prune --verbose',
  'git worktree add -f /path/to/repo/wt',
  'git clean -n -fdx',
  'git clean --dry-run -fdx',
  'git clean -nfdx',
  'git clean -fd',
  'git clean -fx',
  'git clean -dx',
  'git clean -fd -e x',
  "grep -r 'branch -D' .",
  "git log --grep='branch -D'",
  'git push acme --delete feature',
  'command -v git',
  'ls # git branch -D x',
  "cat <<'EOF'\ngit branch -D x\nEOF",
  'git commit -F - <<EOF\nnever run git branch -D\nEOF',
  "git commit -m \"$(cat <<'EOF'\nnever run git branch -D x\nEOF\n)\"",
  'echo $((1 + 2)) && git status',
  'git status 2>&1 | head -5',
]

const unreadable = [
  "git branch -d 'x",
  'echo "x',
  'echo $(git status',
  'echo ' + BT + 'git status',
  'cat <<EOF\nnever closed',
  'echo ' + '$('.repeat(7) + 'true' + ')'.repeat(7),
  nestShells('true', 7),
]

test('the prefix is the fixed refusal wording', () => {
  assert.equal(GUARD_REASON_PREFIX, 'Brigade refuses forced git cleanup from a subagent')
})

test('a forced branch delete gets the documented reason', () => {
  assert.equal(
    forcedGitCommand('git branch -D x'),
    'Brigade refuses forced git cleanup from a subagent: git branch -D. Use git branch -d, or leave it for the busser, which never forces.',
  )
})

for (const [command, found] of flagged) {
  test('flags: ' + JSON.stringify(command), () => {
    const reason = forcedGitCommand(command)
    assert.ok(reason, 'expected a refusal')
    assert.ok(reason.startsWith(GUARD_REASON_PREFIX + ': ' + found + '.'), reason)
  })
}

for (const command of allowed) {
  test('allows: ' + JSON.stringify(command), () => {
    assert.equal(forcedGitCommand(command), null)
  })
}

for (const command of unreadable) {
  test('refuses what it cannot read: ' + JSON.stringify(command), () => {
    const reason = forcedGitCommand(command)
    assert.ok(reason, 'expected a refusal')
    assert.ok(reason.startsWith(GUARD_REASON_PREFIX + ': could not read the command'), reason)
  })
}

test('a nested shell string four levels down is still read', () => {
  assert.match(forcedGitCommand(nestShells('git branch -D x', 4)), /git branch -D\./)
})
