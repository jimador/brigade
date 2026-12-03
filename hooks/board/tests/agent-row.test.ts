import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

// A running cook's row, as the engine asks for it.
const COOK = {
  id: 'a1',
  description: 'cook:auth-guard',
  type: 'brigade:brigade-cook',
  status: 'running',
  kind: 'local_agent',
  taskStatus: 'running',
  label: 'cook:auth-guard',
  startTime: 0,
  cwd: '/repo',
  model: 'claude-haiku-4-5',
  contextWindowSize: 200000,
  tokenCount: 12000,
  tokenSamples: [],
  hasRow: true,
  rowIds: ['a1'],
  columns: 80,
  isHidden: false,
} as const

type T = Engine

// Stands in for the engine under the plugin and notes the body each row reached it with.
function bodies(on: On) {
  const seen: Record<string, string | null> = {}
  on('ui.render', { component: 'AgentRow' }, async ($$, e, next) => {
    seen[e.requestId] = (e.props as { body?: string }).body ?? null
    return next(e)
  })
  return seen
}

async function draw($: T, requestId: string, props: Record<string, unknown>) {
  const ui = await $.ui.mount({ plugin: 'brigade', surface: 'terminal', component: 'AgentRow', requestId, props: props as never })
  await ui.drawn()
  await ui.unmount()
}

test("a brigade agent's row gets brigade's body, and anyone else's row is left alone", async ($, on) => {
  const seen = bodies(on)
  await draw($, 'a1', COOK)
  await draw($, 'a2', { ...COOK, id: 'a2', type: 'general-purpose', description: 'other' })
  await draw($, 'a3', { ...COOK, id: 'a3', type: 'brigade:brigade-proxy-heavy', description: 'proxy:gate', model: undefined, contextWindowSize: undefined, tokenCount: 0 })
  expect(seen).toEqual({ a1: '● cook  auth-guard  haiku  6% ctx  12k', a2: null, a3: '● proxy  gate' })
})

test('a row with odd props still draws, with no body of ours', async ($, on) => {
  const seen = bodies(on)
  await draw($, 'b1', { ...COOK, id: 'b1', type: 42, name: null })
  expect(seen).toEqual({ b1: null })
})
