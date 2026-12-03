// Types for vcs.mjs, so the hooks modules can import it without an implicit any.

export const VCS_HOOKS_READY: boolean
export const VCS_LABEL: string

export function vcsHooksOn(optIn: unknown): boolean
export function copyFor(worktreeRoot: unknown, name: unknown): { path: string; branch: string } | null
export function porcelainChanges(text: unknown): { path: string; state: 'untracked' | 'deleted' | 'added' | 'modified' }[]
