// Types for canvas.mjs, so the hooks modules can import it without an implicit any.

// One stretch of a row drawn in the same style.
export type Run = { text: string; color: string; backgroundColor: string; bold: boolean }
export type Cell = { ch: string; color: string; backgroundColor: string; bold: boolean }
export type Canvas = { columns: number; rows: number; bg: string; cells: Cell[][] }

export function safeText(text: unknown): string
export function cellWidth(text: unknown): number
export function clip(text: unknown, cells: number): string
export function createCanvas(columns: number, rows: number, bg: string): Canvas
export function putText(canvas: Canvas, x: number, y: number, text: unknown, style?: { color: string; backgroundColor?: string; bold?: boolean } | null): void
export function putSprite(canvas: Canvas, x: number, y: number, bitmap: readonly string[], color: string): void
export function toRuns(canvas: Canvas): Run[][]
