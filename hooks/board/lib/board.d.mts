// Types for board.mjs, so the hooks modules can import it without an implicit any.
// Text arguments come from files on disk, so they are typed as unknown.

import type { Lane, LaneKey, Ticket } from '../../../types'

export const LANES: { key: LaneKey; title: string; statuses: string[] }[]
export function boardDirFrom(configText: unknown): string | null
export function parseTicket(text: unknown, fileName: unknown): Ticket | null
export function laneOf(status: unknown): LaneKey
export function toLanes(tickets: readonly Ticket[] | null | undefined, perLane?: number, pinned?: Iterable<string>): Lane[]
