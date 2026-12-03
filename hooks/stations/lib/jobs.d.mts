// Types for jobs.mjs, so the hooks modules can import it without an implicit any.

// What a script run answered, as far as these functions read it.
export type Ran = { exitCode: number | null; stdout?: string }

export const ENDED: Set<string>
export const RUNNING: Set<string>
export const STATUS_MAX: number

export function runDirsFrom(text: unknown): { runDir: string; dish: string | null }[]
export function jobStateFrom(run: Ran | null | undefined): { state: string; exitCode: number | null }
export function jobName(dish: string | null | undefined, runDir: string): string
export function noticeKey(runDir: string, state: string): string
export function isNotable(state: string): boolean
export function jobNotice(dish: string | null | undefined, runDir: string, state: string, exitCode: number | null): { short: string; note: string }
export function statusLine(station: string | null | undefined, running: number): string
