import { expect, mock, test } from 'claude-code/testing'

// The station tool guard when more than one station is in play: the repo's own and each open
// dish's plan station. A dish may name a station the repo never picks, and its subagents still
// get that station's guard. The world below stands in for the scripts and the disk the same way
// stations.test.ts does: a script run answers from `run`, the disk is `files`.

type On = Parameters<Parameters<typeof test>[1]>[1]
type Dollar = Parameters<Parameters<typeof test>[1]>[0]
type Run = { exitCode: number; stdout: string; stderr?: string }
type Listing = { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean }

const ROOT = '/path/to/repo'
const TICK = 15000

const resolved = (station: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ config: { station, ...extra }, provenance: {}, layers: [], origins: {}, station: { id: station, from: 'default', files: [], guidance: [] }, valid: true, problems: [] })

const CODE: Run = { exitCode: 0, stdout: resolved('code') }
const MEDIA_GUARD = {
  reason: 'Media privacy is local-only here: use the local judge command instead.',
  denyReads: ['\\.(png|jpe?g|mp4|mov)$'],
  denyTools: ['^mcp__.*(upload|vision)'],
}
const STUDIO_GUARD = { reason: 'Studio drafts stay on this machine.', denyReads: ['\\.pdf$'] }

// The station a resolve run asked for: its --station value, or null for the repo's own.
const asked = (args: string[]) => {
  const at = args.indexOf('--station')
  return at >= 0 ? args[at + 1] : null
}

function world(on: On, opts: { files?: Record<string, { text: string; mtimeMs: number }>; run?: (script: string, args: string[], argv: string[]) => Run | undefined; jobScript?: boolean; env?: Record<string, string> } = {}) {
  const files = opts.files ?? {}
  const seen = {
    runs: [] as string[][],
    tools: [] as Record<string, unknown>[],
    statuses: [] as (string | undefined)[],
    notices: [] as string[],
    toasts: [] as string[],
    agents: [] as Record<string, unknown>[],
    writes: {} as Record<string, string>,
    env: {} as Record<string, string | undefined>,
    store: new Map<string, unknown>(),
  }
  const dirsOf = () => {
    const dirs = new Set<string>()
    for (const path of Object.keys(files)) {
      const parts = path.split('/')
      for (let i = 2; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
    }
    return dirs
  }
  on('session.start', async ($$, e) => ({ cwd: e.cwd }) as never)
  on('session.root', async () => ({ value: ROOT }))
  on('session.usage', async () => ({ value: { startedAt: 0, context: { tokens: 0, window: 100000, percent: 0 }, rateLimits: [] } }) as never)
  on('command.register', async () => ({ value: {} }) as never)
  on('env.get', async ($$, e) => ({ value: opts.env?.[e.name] }) as never)
  on('env.set', async ($$, e) => {
    seen.env[e.name] = e.value
    return { value: {} }
  })
  on('tool.register', async ($$, e) => {
    seen.tools.push(e as never)
    return { value: { tool: 'mcp__brigade__' + (e as { name: string }).name } } as never
  })
  on('agent.register', async ($$, e) => {
    seen.agents.push(e as never)
    return { value: { agent: 'brigade:' + (e as { name: string }).name } } as never
  })
  on('ui.status', async ($$, e) => {
    seen.statuses.push(e.text)
    return { value: undefined } as never
  })
  on('ui.notify', async ($$, e) => {
    seen.notices.push((e as { text: string }).text)
    return { value: { isSent: true } } as never
  })
  on('ui.toast', async ($$, e) => {
    seen.toasts.push(e.text)
    return { value: undefined } as never
  })
  on('fs.exists', async ($$, e) => ({ value: e.path in files || dirsOf().has(e.path) || (opts.jobScript === true && e.path.endsWith('/scripts/brigade-job')) }))
  // The plugin's store, kept here so a test can read what the module put in it.
  on('store.get', async ($$, e) => ({ value: seen.store.get(e.key) }) as never)
  on('store.set', async ($$, e) => {
    seen.store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: {} } as never
  })
  on('store.delete', async ($$, e) => {
    seen.store.delete(e.key)
    return { value: {} } as never
  })
  on('fs.read', async ($$, e) => {
    if (!(e.path in files)) throw new Error('no such file: ' + e.path)
    return { value: files[e.path].text }
  })
  on('fs.write', async ($$, e) => {
    seen.writes[e.path] = e.text
    files[e.path] = { text: e.text, mtimeMs: 1 }
    return { value: {} } as never
  })
  on('fs.list', async ($$, e) => {
    const names = new Map<string, Listing>()
    for (const path of [...Object.keys(files), ...dirsOf()]) {
      if (!path.startsWith(e.path + '/')) continue
      const rest = path.slice(e.path.length + 1)
      if (rest.includes('/')) continue
      const file = files[path]
      names.set(rest, { name: rest, kind: file ? 'file' : 'dir', size: file ? file.text.length : 0, mtimeMs: file ? file.mtimeMs : 0, isLink: false })
    }
    return { value: [...names.values()] }
  })
  on('process.run', async ($$, e) => {
    const argv = [...e.argv]
    seen.runs.push(argv)
    const script = String(argv[1] ?? '').split('/').pop() ?? ''
    const answer = opts.run?.(script, argv.slice(2), argv) ?? (script === 'brigade-config' && argv[2] === 'resolve' ? CODE : { exitCode: 2, stdout: '', stderr: 'not stubbed' })
    return { value: { exitCode: answer.exitCode, stdout: answer.stdout, stderr: answer.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { files, seen }
}

async function start($: Dollar, clock: { advance: (ms: number) => Promise<unknown> }) {
  await $.session.start({ cwd: ROOT } as never)
  await clock.advance(TICK)
}


async function start($: Dollar, clock: { advance: (ms: number) => Promise<unknown> }) {
  await $.session.start({ cwd: ROOT } as never)
  await clock.advance(TICK)
}

const plan = (station: string | null) => '---\ndoc: plan\ndish: x\n' + (station ? 'station: ' + station + '\n' : '') + '---\n'

test('a repo with no station still guards the subagents of an open dish whose plan says media', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  const { seen } = world(on, {
    files: { [ROOT + '/.brigade/dishes/clip-cut/PLAN.md']: { text: plan('media'), mtimeMs: now } },
    run: (script, args) => {
      if (script !== 'brigade-config' || args[0] !== 'resolve') return undefined
      return asked(args) === 'media' ? { exitCode: 0, stdout: resolved('media', { toolGuard: MEDIA_GUARD }) } : CODE
    },
  })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const refused = await $.tool.call({ agentId: 'a-cook', tool: 'Read', file_path: ROOT + '/clips/take-1.mov' } as never)
  expect((refused as { deny?: string }).deny).toBe(MEDIA_GUARD.reason)
  expect(await $.tool.call({ agentId: 'a-cook', tool: 'Read', file_path: ROOT + '/notes.md' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ tool: 'Read', file_path: ROOT + '/clips/take-1.mov' } as never)).toEqual({ result: 'ran' })
  // The dish's station is read through the same resolve as the repo's, so its settings come from
  // the same layers.
  const resolves = seen.runs.filter(argv => String(argv[1]).endsWith('/scripts/brigade-config') && argv[2] === 'resolve').map(argv => argv.slice(2))
  expect(resolves.some(args => asked(args) === 'media' && args.includes('--json'))).toBe(true)
})

test('a dish on the code station, or with no station, adds no guard', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  world(on, {
    files: {
      [ROOT + '/.brigade/dishes/plain/PLAN.md']: { text: plan(null), mtimeMs: now },
      [ROOT + '/.brigade/dishes/coded/PLAN.md']: { text: plan('code'), mtimeMs: now },
    },
  })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  expect(await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/docs/diagram.png' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ agentId: 'a1', tool: 'mcp__hosted__upload_file' } as never)).toEqual({ result: 'ran' })
})

test('with two guarded stations in play, a refusal carries the reason of the station that refused', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  world(on, {
    files: { [ROOT + '/.brigade/dishes/clip-cut/PLAN.md']: { text: plan('media'), mtimeMs: now } },
    run: (script, args) => {
      if (script !== 'brigade-config' || args[0] !== 'resolve') return undefined
      if (asked(args) === 'media') return { exitCode: 0, stdout: resolved('media', { toolGuard: MEDIA_GUARD }) }
      return { exitCode: 0, stdout: resolved('studio', { toolGuard: STUDIO_GUARD }) }
    },
  })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const clip = await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/clips/take-1.mp4' } as never)
  expect((clip as { deny?: string }).deny).toBe(MEDIA_GUARD.reason)
  const draft = await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/drafts/cut.pdf' } as never)
  expect((draft as { deny?: string }).deny).toBe(STUDIO_GUARD.reason)
  expect(await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/notes.md' } as never)).toEqual({ result: 'ran' })
})

test('every open dish station is read, not only the first few', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  const files: Record<string, { text: string; mtimeMs: number }> = {}
  // Five open dishes on five stations; the media one was touched longest ago.
  const stations = ['alpha', 'bravo', 'charlie', 'delta', 'media']
  stations.forEach((id, i) => {
    files[ROOT + '/.brigade/dishes/dish-' + id + '/PLAN.md'] = { text: plan(id), mtimeMs: now - i * 1000 }
  })
  world(on, {
    files,
    run: (script, args) => {
      if (script !== 'brigade-config' || args[0] !== 'resolve') return undefined
      const id = asked(args)
      if (id === 'media') return { exitCode: 0, stdout: resolved('media', { toolGuard: MEDIA_GUARD }) }
      return { exitCode: 0, stdout: resolved(id ?? 'code') }
    },
  })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const refused = await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/clips/take-1.mp4' } as never)
  expect((refused as { deny?: string }).deny).toBe(MEDIA_GUARD.reason)
})

test('when an open dish station cannot be read, its subagents fail closed on media reads only', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  world(on, {
    files: { [ROOT + '/.brigade/dishes/clip-cut/PLAN.md']: { text: plan('media'), mtimeMs: now } },
    run: (script, args) => {
      if (script !== 'brigade-config' || args[0] !== 'resolve') return undefined
      return asked(args) === 'media' ? { exitCode: 2, stdout: '', stderr: 'broken' } : CODE
    },
  })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const refused = await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/a.png' } as never)
  expect(String((refused as { deny?: string }).deny)).toMatch(/could not read/)
  expect(await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/src/a.ts' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ tool: 'Read', file_path: ROOT + '/a.png' } as never)).toEqual({ result: 'ran' })
})
