import assert from 'node:assert/strict'
import { test } from 'node:test'

import { agentRowBody, compactModel, compactTokens, roleOf } from '../../hooks/board/lib/agent-row.mjs'

// An AgentRow props object with just the fields the row reads.
const row = fields => ({ description: '', label: '', status: 'running', taskStatus: 'running', tokenCount: 0, ...fields })

test('the row names the resolved model, so a swapped model shows instead of hiding behind the tier', () => {
  const cook = agentRowBody(row({ type: 'brigade:brigade-cook', description: 'cook:a', model: 'claude-haiku-4-5-20251001', tokenCount: 12000, contextWindowSize: 200000, columns: 80 }))
  assert.equal(cook, '● cook  a  haiku  6% ctx  12k')
  const heavy = agentRowBody(row({ type: 'brigade:brigade-cook-heavy', description: 'cook:b', model: 'claude-sonnet-5', tokenCount: 900, columns: 80 }))
  assert.equal(heavy, '● cook+  b  sonnet  900')
})

test('a model not resolved yet shows no family at all', () => {
  const scout = agentRowBody(row({ type: 'brigade:brigade-scout', status: 'completed', taskStatus: 'completed', description: 'scout:c', tokenCount: 400 }))
  assert.equal(scout, '✓ scout  c  400')
  for (const family of ['haiku', 'sonnet', 'opus', 'fable']) assert.ok(!scout.includes(family))
})

test('every brigade agent gets its role, and the longest name wins', () => {
  const cases = {
    'brigade:brigade-cook': 'cook',
    'brigade:brigade-cook-heavy': 'cook+',
    'brigade:brigade-inspector': 'inspect',
    'brigade:brigade-scout': 'scout',
    'brigade:brigade-analyst': 'retro',
    'brigade:brigade-design': 'design',
    'brigade:brigade-busser': 'busser',
    'brigade:brigade-proxy': 'proxy',
    'brigade:brigade-proxy-heavy': 'proxy',
  }
  for (const [type, role] of Object.entries(cases)) {
    assert.equal(roleOf({ type }), role, type)
    assert.equal(agentRowBody(row({ type })), `● ${role}`, type)
  }
  // The agent's name counts too, and a user-level copy still reads as its role.
  assert.equal(roleOf({ type: 'general-purpose', name: 'brigade-proxy-heavy' }), 'proxy')
  assert.equal(roleOf({ type: 'brigade-cook-sonnet' }), 'cook')
})

test("anyone else's agent keeps the engine's own row", () => {
  assert.equal(agentRowBody(row({ type: 'general-purpose', description: 'other' })), null)
  assert.equal(agentRowBody(row({ type: 'Explore', name: 'helper' })), null)
  // A label that mentions a brigade agent doesn't make the agent one.
  assert.equal(agentRowBody(row({ type: 'general-purpose', label: 'waiting on brigade-cook' })), null)
})

test('the role prefix comes off the subject, including busser and proxy', () => {
  assert.equal(agentRowBody(row({ type: 'brigade:brigade-busser', description: 'busser: sweep acme' })), '● busser  sweep acme')
  assert.equal(agentRowBody(row({ type: 'brigade:brigade-proxy-heavy', description: 'proxy/answer the gate' })), '● proxy  answer the gate')
  assert.equal(agentRowBody(row({ type: 'brigade:brigade-inspector', description: 'verify:auth-guard' })), '● inspect  auth-guard')
})

test('with no description the first line of the label stands in, with control characters gone', () => {
  const body = agentRowBody(row({ type: 'brigade:brigade-cook', label: 'reading src/a.ts\x1b[31m\nthen more' }))
  assert.equal(body, '● cook  reading src/a.ts [31m')
})

test('the status mark follows the loop, then the task', () => {
  const mark = fields => agentRowBody(row({ type: 'brigade:brigade-cook', ...fields })).split(' ')[0]
  assert.equal(mark({ status: 'running' }), '●')
  assert.equal(mark({ status: 'completed' }), '✓')
  assert.equal(mark({ status: 'failed' }), '✗')
  assert.equal(mark({ status: 'killed' }), '✗')
  assert.equal(mark({ status: 'idle', taskStatus: 'paused' }), '·')
  assert.equal(mark({ status: 'waiting', taskStatus: 'completed' }), '✓')
})

test('a row wider than its columns is cut with an ellipsis', () => {
  const body = agentRowBody(row({ type: 'brigade:brigade-cook', description: 'a very long packet name that runs on and on', columns: 20 }))
  assert.equal(Array.from(body).length, 20)
  assert.ok(body.endsWith('…'))
  // Tiny or missing widths cut nothing.
  const long = agentRowBody(row({ type: 'brigade:brigade-cook', description: 'a very long packet name', columns: 5 }))
  assert.equal(long, '● cook  a very long packet name')
})

test('odd input gives null and never throws', () => {
  const odd = [undefined, null, 0, 'brigade-cook', [], {}, { type: 42 }, { type: null, name: {} }, Object.create(null)]
  for (const input of odd) assert.equal(agentRowBody(input), null)
  const trap = new Proxy({}, { get() { throw new Error('boom') } })
  assert.equal(agentRowBody(trap), null)
  // A brigade row with junk in every other field still draws just its role.
  assert.equal(agentRowBody({ type: 'brigade:brigade-cook', description: 7, label: null, model: 5, tokenCount: 'x', contextWindowSize: -1, columns: 'wide' }), '· cook')
  assert.equal(agentRowBody({ type: 'brigade:brigade-cook', tokenCount: NaN, contextWindowSize: 200000 }), '· cook')
})

test('token and model helpers squeeze their input', () => {
  assert.equal(compactTokens(950), '950')
  assert.equal(compactTokens(1500), '1.5k')
  assert.equal(compactTokens(123456), '123k')
  assert.equal(compactTokens(0), '')
  assert.equal(compactTokens(Infinity), '')
  assert.equal(compactModel('claude-opus-4-1'), 'opus')
  assert.equal(compactModel('us.anthropic.claude-sonnet-4-5-v1'), 'sonnet')
  assert.equal(compactModel('gpt-5'), '')
  assert.equal(compactModel(undefined), '')
})
