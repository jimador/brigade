// Types for board-svg.mjs, so the hooks modules can import it without an implicit any.

import type { Run } from './canvas.mjs'

export const CELL_W: number
export const CELL_H: number
export const SVG_MAX: number

// A sprite drawn in real pixels: a box in cells, an ART size, a '#rrggbb' colour and its frame.
export type Sprite = { x: number; y: number; w: number; h: number; size: string; color: string; frame: 0 | 1 }

export function spriteMarkup(sprite: Sprite): string
export function pictureOf(board?: { rows?: readonly (readonly Run[])[]; columns?: number; sprites?: readonly Sprite[] }): {
  source: string
  width: number
  height: number
}
