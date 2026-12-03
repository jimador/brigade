// Types for board-paint.mjs, so the hooks modules can import it without an implicit any.

import type { Snapshot } from '../../../types'
import type { Region } from './board-layout.mjs'
import type { Run } from './canvas.mjs'

// What is moving and under the pointer.
export type View = {
  positions: Record<string, { x: number; y: number }>
  frame: 0 | 1
  hovered: string | null
  over: string | null
}

// One drawn frame: coloured runs per row, the click regions, and the row count. A sprite's region
// carries the frame it was drawn on.
export type Drawn = { rows: Run[][]; regions: (Region & { frame?: 0 | 1 })[]; height: number }

// The snapshot is read defensively, so a partial one is accepted.
export function draw(snapshot: Partial<Snapshot> | null | undefined, view: View, columns: number): Drawn
