// Types for tool-guard.mjs, so the hooks modules can import it without an implicit any.

// A station guard as its config spells it.
export type GuardConfig = { reason?: string; denyReads?: string[]; denyTools?: string[] }
// A guard with its patterns compiled.
export type Guard = { reason: string; reads: RegExp[]; tools: RegExp[] }
export type GuardAnswer = { state: 'off' } | { state: 'on'; guard: Guard } | { state: 'unknown'; why: string }

export const FALLBACK_GUARD: Readonly<Required<GuardConfig>>

// Throws when the guard or one of its patterns is malformed.
export function compileGuard(guard: unknown): Guard
export function guardFromResolve(run: { exitCode: number | null; stdout: string } | null | undefined): GuardAnswer
export function combineGuards(answers: Iterable<GuardAnswer>): { parts: Guard[] } | null
export function guardVerdict(guard: { parts: Guard[] } | Guard | null | undefined, call: { tool?: unknown; file_path?: unknown } | null | undefined): string | null
