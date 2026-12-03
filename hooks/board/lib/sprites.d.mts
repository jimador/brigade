// Types for sprites.mjs, so the hooks modules can import it without an implicit any.

import type { Role } from '../../../types'

export type Size = 's' | 'm' | 'l' | 'xl'

export const SPRITES: Record<Size, [string[], string[]]>
export const SIZES: Record<Size, { w: number; h: number }>
export const ART: Record<Size, [string[], string[]]>
export const PALETTE: {
  field: string
  ink: string
  dim: string
  header: string
  chip: string
  chipInk: string
  alert: string
  kinds: Record<'feature' | 'bug' | 'chore' | 'docs' | 'research' | 'contract', string>
  card: string
  cardEdge: string
  bolt: string
}
export const FAMILIES: { key: string; label: string; color: string }[]
export const CLOUD: string[]
export const ROLES: Record<Role, { mark: string; label: string; color: string }>
export const NAMES: string[]

export function sizeOf(modelId: unknown): Size
export function familyOf(model: unknown): string | null
export function rosterName(n: number): string
export function freeName(taken: readonly string[]): string
export function colorOf(role: unknown, state: unknown, model?: unknown): string
