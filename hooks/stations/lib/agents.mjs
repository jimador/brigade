// Station agents defined inline in config, as plain functions. A kind may carry an `agentSpec`
// instead of pointing at a shipped agent file; the hooks module registers each one with Claude
// Code at session start. Shipped agents and the code station never use this.

const NAME = /^[A-Za-z0-9_-]{1,64}$/
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const strings = (value) => (Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value] : undefined)

// Every inline agent the resolved configs define, by short name. A kind that is switched off, or
// whose spec is malformed, is skipped here; doctor is where a malformed spec gets reported.
export function agentSpecsFrom(configs) {
  const out = new Map()
  for (const config of configs) {
    const kinds = config && Array.isArray(config.kinds) ? config.kinds : []
    for (const kind of kinds) {
      if (!kind || kind.enabled === false || !kind.agentSpec || typeof kind.agentSpec !== 'object') continue
      const agent = typeof kind.agent === 'string' ? kind.agent : ''
      if (!agent.startsWith('brigade:')) continue
      const name = agent.slice('brigade:'.length)
      const spec = kind.agentSpec
      if (!NAME.test(name) || typeof spec.description !== 'string' || spec.description.trim() === '' || typeof spec.prompt !== 'string' || spec.prompt === '') continue
      const entry = {
        name,
        agent,
        description: spec.description,
        promptFile: spec.prompt,
        tools: strings(spec.tools),
        disallowedTools: strings(spec.disallowedTools),
        model: typeof spec.model === 'string' && spec.model !== '' ? spec.model : undefined,
        effort: EFFORTS.has(spec.effort) ? spec.effort : undefined,
        offered: spec.offered !== false,
      }
      if (!out.has(name)) out.set(name, entry)
    }
  }
  return out
}

// The spec handed to Claude Code's agent registry, with the prompt file's text read in.
export function registrySpec(entry, promptText) {
  const spec = { name: entry.name, description: entry.description, prompt: promptText }
  if (entry.tools) spec.tools = entry.tools
  if (entry.disallowedTools) spec.disallowedTools = entry.disallowedTools
  if (entry.model) spec.model = entry.model
  if (entry.effort) spec.effort = entry.effort
  return spec
}

// A fingerprint of one entry and its prompt, so a reload re-registers only what changed.
export const specKey = (entry, promptText) => JSON.stringify([entry, promptText])
