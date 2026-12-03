// Types for board-layout.mjs, so the hooks modules can import it without an implicit any.

import type { Snapshot } from '../../../types'

// A box on the board, in cells.
export type Box = { x: number; y: number; w: number; h: number }
// A line of text placed on the board.
export type Placed = { x: number; y: number; text: string }
// Where one agent's sprite stands and where its name and activity lines go.
export type Slot = Box & { agentId: string; name: Placed; activity: Placed }
// A click target: a card, a message, the detail box, its close targets, or a sprite.
export type Region = Box & { kind: string; id: string | null }

export type Layout = {
  columns: number
  rows: number
  header: {
    y: number
    repo: string
    title: string
    detail: string
    meter: { x: number; y: number; w: number; icon: { x: number } | null; text: { x: number } }
  }
  lanes: {
    key: string | null
    title: string
    total: number
    x: number
    y: number
    w: number
    more: number
    cards: (Box & { id: string | null; idText: string; titleLines: string[]; tag: string | null; alert: boolean; slots: Slot[] })[]
  }[]
  crew: { y: number; slots: Slot[] } | null
  messages: Box & { rows: { id: string | null; y: number; head: string; text: string }[] }
  learnings: Box & { lines: string[]; more: number }
  legend: { y: number; x: number; text: string; spans: { x: number; w: number; family: string }[] }
  // Each agent's home on the board, by agent id.
  homes: Record<string, Box>
  // The name and activity lines a walking sprite must not cross.
  obstacles: Box[]
  regions: Region[]
  modal: (Box & { title: string; lines: string[] }) | null
}

// The snapshot is read defensively, so a partial one is accepted.
export function arrange(snapshot: Partial<Snapshot> | null | undefined, columns: number): Layout
