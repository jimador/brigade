import { expect, test } from 'claude-code/testing'

import { register as whole } from '../../register'

// The manifest admits Claude Code builds from 2.1.323. Some of what the station features use
// arrived later or changed shape, so the module must load, keep the agent rows, and switch each
// missing feature off quietly. These tests run the real register() against an `on` that refuses
// the newer events and a `$` that lacks the newer calls.

// The test runner has the host's timers. The hooks API types leave them out, since a hooks module
// has none. Here a timer lets the first tick finish against the old `$`.
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

type Hook = (...args: unknown[]) => unknown
type Registered = { event: string; matcher: unknown; hook: Hook }

// Records each registration. Events in `unknown` throw, as a build without them would.
function fakeOn(unknown: Set<string>) {
  const seen: Registered[] = []
  const on = (event: string, a: unknown, b?: unknown) => {
    if (unknown.has(event)) throw new TypeError('unknown event: ' + event)
    const hook = (typeof a === 'function' ? a : b) as Hook
    seen.push({ event, matcher: typeof a === 'function' ? undefined : a, hook })
    return { catch: () => {} }
  }
  return { on, seen }
}

const NEWER = ['skill.prompt', 'agent.report', 'agent.offer', 'agent.spawn', 'tool.run', 'vcs.isolate', 'vcs.status', 'vcs.release']

test('the module loads and keeps the agent rows when the newer events are unknown', () => {
  const { on, seen } = fakeOn(new Set(NEWER))
  expect(() => whole(on as never, {} as never)).not.toThrow()
  const events = seen.map(r => r.event)
  expect(events).toContain('ui.render')
  expect(seen.some(r => r.event === 'ui.render' && JSON.stringify(r.matcher) === JSON.stringify({ component: 'AgentRow' }))).toBe(true)
  // The station guard still registers: tool.call is as old as hooks modules.
  expect(events).toContain('tool.call')
  for (const event of NEWER) expect(events).not.toContain(event)
})

test('the module loads when even its oldest events are refused', () => {
  const { on, seen } = fakeOn(new Set([...NEWER, 'tool.call', 'session.start', 'clock.every']))
  expect(() => whole(on as never, {} as never)).not.toThrow()
  expect(seen.some(r => r.event === 'ui.render')).toBe(true)
})

// A `$` with only what every build since hooks modules has: no model, no agent or tool
// registry, no ui status or notices, no store, and a clock that can only tell the time.
function oldDollar() {
  const runs: string[][] = []
  const env: Record<string, string> = {}
  const $ = {
    plugin: { name: 'brigade', root: '/plugin' },
    session: {
      root: async () => '/path/to/repo',
      repo: async () => ({ root: '/path/to/repo' }),
    },
    clock: { now: async () => 1000 },
    env: {
      get: async () => undefined,
      set: async (name: string, value: string) => {
        env[name] = value
        return {}
      },
    },
    process: {
      run: async (argv: string[]) => {
        runs.push(argv)
        const resolved = JSON.stringify({ config: { station: 'code' }, station: { id: 'code', guidance: [] } })
        return { exitCode: 0, stdout: resolved, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
      },
    },
    fs: {
      exists: async () => false,
      list: async () => [],
      read: async () => {
        throw new Error('no file')
      },
    },
  }
  return { $, runs, env }
}

function nextFn() {
  const calls: unknown[] = []
  const next = Object.assign(async (e: unknown) => {
    calls.push(e)
    return { passed: true }
  }, { called: false })
  return { next, calls }
}

test('with the newer calls missing, the session starts and the guards still work', async () => {
  const { on, seen } = fakeOn(new Set())
  whole(on as never, { station: 'code' } as never)
  const { $, env } = oldDollar()
  const hooks = (event: string) => seen.filter(r => r.event === event).map(r => r.hook)

  // Every session.start hook hands back what next gave it.
  for (const hook of hooks('session.start')) {
    const { next, calls } = nextFn()
    expect(await hook($, { cwd: '/path/to/repo' }, next)).toEqual({ passed: true })
    expect(calls.length).toBe(1)
  }
  expect(env.BRIGADE_USER_STATION).toBe('code')
  // The first tick has run against the old $ without throwing; give it a moment to settle.
  await new Promise(resolve => setTimeout(resolve, 50))

  const guard = hooks('tool.call').at(-1)
  if (guard === undefined) throw new Error('the module registered no tool.call hook')
  const forced = await guard($, { agentId: 'a1', tool: 'Bash', command: 'git branch -D brigade/x' }, nextFn().next)
  expect(String((forced as { deny?: string }).deny)).toMatch(/^Brigade refuses forced git cleanup/)
  const { next, calls } = nextFn()
  expect(await guard($, { agentId: 'a1', tool: 'Read', file_path: '/path/to/repo/src/a.ts' }, next)).toEqual({ passed: true })
  expect(calls.length).toBe(1)

  // Hooks on the newer events pass straight through when their calls are missing.
  for (const event of ['agent.spawn', 'agent.report', 'skill.prompt']) {
    for (const hook of hooks(event)) {
      const step = nextFn()
      const input = { agentId: 'a2', subagentType: 'brigade:brigade-cook', prompt: 'x', skill: 'brigade:brigade', text: 'T', pluginName: 'brigade' }
      const ran = await hook($, input, step.next)
      expect(ran).toEqual({ passed: true })
    }
  }
})
