// Tests for where the board thinks item worktrees live. Run with `node --test test/board/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isUsualRoot, tidyPath, withUsualWorktrees, worktreeOf, worktreeRootFrom } from '../../hooks/board/lib/worktree-root.mjs'
import { identify } from '../../hooks/board/lib/fleet.mjs'

const json = (value) => JSON.stringify({ worktreeRoot: value })

test('with no config the root is the usual folder under the repo', () => {
  assert.equal(worktreeRootFrom('/path/to/repo', []), '/path/to/repo/.brigade/worktrees')
  assert.equal(worktreeRootFrom('/path/to/repo/', [null, null]), '/path/to/repo/.brigade/worktrees')
  assert.equal(worktreeRootFrom('/path/to/repo', ['not json', '{"worktreeRoot": null}', '[]']), '/path/to/repo/.brigade/worktrees')
})

test('the local layer wins over the committed one, and paths are tidied like path.resolve', () => {
  assert.equal(worktreeRootFrom('/path/to/repo', [json('/srv/trees'), json('../trees/')]), '/path/to/trees')
  assert.equal(worktreeRootFrom('/path/to/repo', [json('/srv/trees//'), null]), '/srv/trees')
  assert.equal(worktreeRootFrom('/path/to/repo', [json('wt/./x/..')]), '/path/to/repo/wt')
  assert.equal(worktreeRootFrom('/path/to/repo', [json('~/trees')], '/home/alex'), '/home/alex/trees')
  // Without a home folder a '~' value can't be placed, so the layer below it stands.
  assert.equal(worktreeRootFrom('/path/to/repo', [json('/srv/trees'), json('~/trees')]), '/srv/trees')
  assert.equal(tidyPath('/a/../../b/'), '/b')
})

test('a path is inside a worktree only when it sits under the root and does not climb out', () => {
  assert.equal(worktreeOf('/srv/trees/', '/srv/trees/demo--alpha/src/a.ts'), 'demo--alpha')
  assert.equal(worktreeOf('/srv/trees', '/srv/trees/../demo--alpha/x'), null)
  assert.equal(worktreeOf('/srv/trees', '/srv/trees2/demo--alpha'), null)
  assert.equal(worktreeOf('/srv/trees', '/srv/trees'), null)
  assert.equal(worktreeOf('/srv/trees', 'srv/trees/demo--alpha'), null)
})

test('the usual root leaves text exactly as it was', () => {
  const text = 'cd /path/to/repo/.brigade/worktrees/demo--alpha && make'
  assert.equal(isUsualRoot('/path/to/repo/.brigade/worktrees/'), true)
  assert.equal(withUsualWorktrees('/path/to/repo/.brigade/worktrees', text), text)
})

test('a moved root is rewritten to the usual form, and only where it really is the root', () => {
  const root = '/srv/trees'
  assert.equal(
    withUsualWorktrees(root, 'cd /srv/trees/demo--alpha && echo x > "/srv/trees/demo--beta/f"'),
    'cd .brigade/worktrees/demo--alpha && echo x > ".brigade/worktrees/demo--beta/f"')
  // Climbing out, a longer folder name, or the root inside another path all stay as they were.
  for (const text of ['/srv/trees/../demo--alpha/f', '/srv/trees2/demo--alpha/f', '/data/srv/trees/demo--alpha/f']) {
    assert.equal(withUsualWorktrees(root, text), text)
  }
  // Characters that mean something in a pattern are matched literally.
  assert.equal(withUsualWorktrees('/srv/t+ees', '/srv/t+ees/demo--alpha'), '.brigade/worktrees/demo--alpha')
  assert.equal(withUsualWorktrees('/srv/t+ees', '/srv/tttees/demo--alpha'), '/srv/tttees/demo--alpha')
})

test('a cook editing in a moved worktree is known as a cook on its item', () => {
  const filePath = withUsualWorktrees('/srv/trees', '/srv/trees/rate-limit--token-bucket/src/bucket.ts')
  const who = identify({ paths: [filePath], act: { tool: 'Edit', filePath } })
  assert.deepEqual(who, { role: 'cook', dish: null, item: 'token-bucket' })
  // The same edit outside the root proves nothing.
  const outside = '/srv/other/rate-limit--token-bucket/src/bucket.ts'
  assert.equal(identify({ paths: [outside], act: { tool: 'Edit', filePath: withUsualWorktrees('/srv/trees', outside) } }).role, 'agent')
})
