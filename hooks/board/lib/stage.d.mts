// Types for stage.mjs, so the hooks modules can import it without an implicit any.

import type { Agent } from '../../../types'

export type Box = { x: number; y: number; w: number; h: number }
// Where a sprite stands. `wait` counts the ticks it has been stuck; hand it back unchanged.
export type Position = { x: number; y: number; wait?: number }

export function advance(
  positions: Readonly<Record<string, Position>> | null | undefined,
  homes: Readonly<Record<string, Box>> | null | undefined,
  obstacles?: readonly Box[],
): Record<string, Position>
export function settled(positions: Readonly<Record<string, Position>> | null | undefined, homes: Readonly<Record<string, Box>> | null | undefined): boolean
export function hitTest<R extends Box>(regions: readonly R[] | null | undefined, x: number, y: number): R | null
export function kTokens(n: unknown): string
export function elapsed(ms: number): string
export function cardLines(agent: Agent, roleLabel: string, now: number): (string | null)[]
