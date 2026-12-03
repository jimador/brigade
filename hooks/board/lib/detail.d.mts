// Types for detail.mjs, so the hooks modules can import it without an implicit any.
// Every input is read defensively, field by field, so each is typed as unknown.

import type { Detail, Project } from '../../../types'

export function projectOf(input: unknown): Project
export function cardDetail(input: unknown): Detail
export function ticketDetail(input: unknown): Detail
export function agentDetail(input: unknown): Detail
export function messageDetail(input: unknown): Detail
