// Types for work.mjs, so the hooks modules can import it without an implicit any.

import type { Agent, Note, Phase, WorkCard, WorkLane } from '../../../types'

// One item of a PLAN.md, with the goal from its packet section.
export type PlanItem = {
  slug: string
  status: string
  heavy: boolean
  dependsOn: string[]
  files: string[]
  attempts: number
  goal: string
}
export type Plan = { dish: string; ticket: string; branch: string; tier: string; kind: string; items: PlanItem[] }
// A roster agent as the dish picker reads it. `seenAt` is missing on agents stored before it was kept.
export type SeenAgent = Pick<Agent, 'state' | 'dish' | 'startedAt'> & { seenAt?: number }

export const PHASES: { key: Phase; title: string }[]

export function planItems(planText: unknown): Plan
export function phaseOf(item: PlanItem, notes: readonly Note[] | null | undefined, agents: readonly Agent[] | null | undefined): Pick<WorkCard, 'phase' | 'tag' | 'alert'>
export function workCards(items: readonly PlanItem[] | null | undefined, notes: readonly Note[] | null | undefined, agents: readonly Agent[] | null | undefined): WorkCard[]
export function ticketCards(
  tickets: readonly { id: string; title?: string; status?: string; kind?: string }[] | null | undefined,
  laneOf: (status: string | undefined) => string,
): WorkCard[]
export function toWorkLanes(cards: readonly WorkCard[] | null | undefined, pinned?: Iterable<string> | null, caps?: Record<string, number>): WorkLane[]
export function pickDish(
  plans: readonly { dish: string; mtimeMs: number; items: readonly { status: string }[] }[] | null | undefined,
  agents: readonly SeenAgent[] | null | undefined,
  now: number,
  recentMs?: number,
  quietMs?: number,
): string | null
