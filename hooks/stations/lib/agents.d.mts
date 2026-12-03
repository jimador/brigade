// Types for agents.mjs, so the hooks modules can import it without an implicit any.

// An inline agent a station's config defines, by its short name.
export type AgentEntry = {
  name: string
  agent: string
  description: string
  promptFile: string
  tools: string[] | undefined
  disallowedTools: string[] | undefined
  model: string | undefined
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | undefined
  offered: boolean
}
// What the agent registry is handed.
export type RegistrySpec = {
  name: string
  description: string
  prompt: string
  tools?: string[]
  disallowedTools?: string[]
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
}

// The configs are resolved JSON, read defensively.
export function agentSpecsFrom(configs: Iterable<unknown>): Map<string, AgentEntry>
export function registrySpec(entry: AgentEntry, promptText: string): RegistrySpec
export function specKey(entry: AgentEntry, promptText: string): string
