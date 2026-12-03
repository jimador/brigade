// Types for worktree-root.mjs, so the hooks modules can import it without an implicit any.

export const USUAL_WORKTREES: string

export function tidyPath(p: string): string
export function worktreeRootFrom(repo: string, texts?: readonly (string | null)[], home?: string | null): string
export function isUsualRoot(root: unknown): boolean
export function worktreeOf(root: unknown, p: unknown): string | null
export function withUsualWorktrees(root: unknown, text: string): string
