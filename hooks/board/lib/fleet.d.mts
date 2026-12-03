// Types for fleet.mjs, so the hooks modules can import it without an implicit any.

import type { Fleet } from '../../../types'

// One tool call, as far as the roster cares. Every field is optional and may be any value.
export type Act = { tool?: unknown; filePath?: unknown; command?: unknown }

// A roster event: 'spawn', 'step', 'tool', 'activity' or 'complete', with whatever evidence it
// carries. An event of an unknown type, or without an id, changes nothing.
export type FleetEvent = { type: string; id?: unknown; at?: number; [field: string]: unknown }

export function roleFromAct(act: unknown): string | null
export function activityOf(act: unknown): string | null
export function identify(evidence: unknown): { role: string; dish: string | null; item: string | null }
export function emptyFleet(): Fleet
export function applyEvent(fleet: Fleet | null | undefined, event: FleetEvent): Fleet
export function prune(fleet: Fleet | null | undefined, now: number | string | Date, keepMs: number): Fleet
