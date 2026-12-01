// Types for agent-row.mjs, so the hooks module can import it without an implicit any.

export function roleOf(agent: unknown): string | null
export function markOf(agent: unknown): string
export function compactTokens(n: unknown): string
export function compactModel(id: unknown): string
export function subjectOf(agent: unknown): string
export function agentRowBody(agent: unknown): string | null
