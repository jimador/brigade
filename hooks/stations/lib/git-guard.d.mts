// Types for git-guard.mjs, so the hooks modules can import it without an implicit any.

export const GUARD_REASON_PREFIX: string

// A reason starting with GUARD_REASON_PREFIX when the command would force a git cleanup, else null.
export function forcedGitCommand(command: unknown): string | null
