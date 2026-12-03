// Types for weather.mjs, so the hooks modules can import it without an implicit any.

import type { Weather } from '../../../types'

// The context figures are read defensively, so any value is accepted.
export function forecast(context: unknown): Weather
export function gauge(percent: number | null, width: number): string
