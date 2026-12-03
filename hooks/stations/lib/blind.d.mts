// Types for blind.mjs, so the hooks modules can import it without an implicit any.

export type Packs = { a: string; b: string }

export function isComparative(subagentType: unknown, prompt: unknown): boolean
export function packsFrom(prompt: unknown): Packs | null
export function blindPrompt(prompt: unknown): { prompt: string; champion: string | null; removed: string[] }
export function blindReport(text: unknown, packs: Packs | null | undefined): { text: string; removed: string[] }
