// Types for lesson.mjs, so the hooks modules can import it without an implicit any.

// Token counts as the model reports them. Missing or bad counts read as 0.
export type Usage = {
  input_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  output_tokens?: number
}

export const LESSON_FILE: string

export function lessonPrompt(dish: string): string
export function isNone(text: unknown): boolean
export function costLine(usage: Usage | null | undefined): string
export function proposalMarkdown(input: { dish: string; text: string; usage: Usage | null | undefined; effort?: string | null; at: number }): string
