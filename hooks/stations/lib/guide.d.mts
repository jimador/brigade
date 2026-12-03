// Types for guide.mjs, so the hooks modules can import it without an implicit any.

export const GUIDE_HEADING: string

export function guidanceText(printed: unknown): string
// The text untouched, whatever it is, when there is nothing to add.
export function withStationGuide<T>(text: T, station: string | null | undefined, guidance: unknown): T | string
