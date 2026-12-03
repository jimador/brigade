// Types for dish.mjs, so the hooks modules can import it without an implicit any.
// Text arguments come from files agents wrote, so they are typed as unknown.

import type { Learnings, Message, Note } from '../../../types'

export type Finding = { id: string; severity: string; summary: string }

export function envelope(text: unknown): Record<string, string>
export function planInfo(text: unknown): { dish: string; ticket: string; items: { slug: string; status: string }[] }
export function findingsOf(text: unknown): Finding[]
export function noteFrom(text: unknown, mtimeMs: number, file?: string | null): Note | null
export function messagesFrom(notes: unknown, agents: unknown, limit?: number): Message[]
export function learningsFrom(text: unknown, limit?: number): Learnings
export function latest<T extends { at: number }>(notes: readonly T[] | null | undefined, limit: number): T[]
export function ledgerTail(text: unknown, limit: number): string[]
