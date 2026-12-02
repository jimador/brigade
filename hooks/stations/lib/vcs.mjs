// Where Brigade would put an agent's working copy if Claude Code asked it to, as plain functions.
// Claude Code's version-control hooks (vcs.isolate, vcs.status, vcs.release) are still marked
// "Experimental: may change" in the build this was written against, so the module keeps them off
// unless someone opts in with BRIGADE_VCS_HOOKS=1. When the API settles, flip VCS_HOOKS_READY and
// the module answers for agent copies under the configured worktree root.

export const VCS_HOOKS_READY = false

// The label Brigade's own copies carry, so status and release hooks hear only those.
export const VCS_LABEL = 'brigade'

// Whether the hooks act: only when the API is ready or the person opted in.
export const vcsHooksOn = (optIn) => VCS_HOOKS_READY || optIn === '1'

// The folder and branch for an agent copy named `name`, under the worktree root, or null for a
// name that would not make a safe single folder.
export function copyFor(worktreeRoot, name) {
  if (typeof worktreeRoot !== 'string' || worktreeRoot === '' || typeof name !== 'string') return null
  const slug = name.replace(/[\\/]+/g, '-').replace(/[^A-Za-z0-9._-]/g, '')
  if (slug === '' || slug.startsWith('-') || slug.startsWith('.')) return null
  return { path: worktreeRoot.replace(/[\\/]+$/, '') + '/agent-' + slug, branch: 'brigade/agent-' + slug }
}

// What `git status --porcelain` lists, as the changes Claude Code asks for.
export function porcelainChanges(text) {
  const out = []
  for (const line of String(text ?? '').split('\n')) {
    if (line.length < 4) continue
    const code = line.slice(0, 2)
    const file = line.slice(3).replace(/^.* -> /, '')
    const state = code.includes('?') ? 'untracked' : code.includes('D') ? 'deleted' : code.includes('A') ? 'added' : 'modified'
    out.push({ path: file, state })
  }
  return out
}
