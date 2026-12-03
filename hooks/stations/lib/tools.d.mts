// Types for tools.mjs, so the hooks modules can import it without an implicit any.

export type Tool = {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, { type: 'string'; description: string }>; additionalProperties: false }
}

export const TOOLS: readonly Tool[]
export const TOOL_NAMES: string[]

// The tool input comes from the model, so it is read defensively.
export function argvFor(tool: string, input: unknown, root: string): { argv: string[] } | { error: string }
export function answerOf(tool: string, run: { exitCode: number | null; stdout: string; stderr?: string } | null | undefined): { result: string } | { deny: string }
