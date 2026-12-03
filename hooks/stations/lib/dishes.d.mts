// Types for dishes.mjs, so the hooks modules can import it without an implicit any.

export type DishPhase = 'none' | 'handed-off' | 'abandoned' | 'idle' | 'open'

export const OPEN_IDLE_MS: number

export function planStation(text: unknown): string | null
export function dishPhase(seen: { hasPlan: boolean; hasVerdict: boolean; isAbandoned: boolean; newest: number }, now: number): DishPhase
export function newestOpen<D extends { phase: string; newest: number }>(dishes: Iterable<D>): D | null
