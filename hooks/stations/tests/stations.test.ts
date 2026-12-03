import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

// The station features of the hooks module, each driven through the engine's own events with
// the scripts and the disk stood in for. A script run answers from `scripts`, keyed by the
// script's name and its arguments; the disk is `files`.

type Dollar = Engine
type Run = { exitCode: number; stdout: string; stderr?: string }
type Listing = { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean }

const ROOT = '/path/to/repo'
const TICK = 15000

const resolved = (station: string, extra: Record<string, unknown> = {}, guidance: string[] = []) =>
  JSON.stringify({ config: { station, ...extra }, provenance: {}, layers: [], origins: {}, station: { id: station, from: 'default', files: [], guidance }, valid: true, problems: [] })

const CODE: Run = { exitCode: 0, stdout: resolved('code') }
const MEDIA_GUARD = {
  reason: 'Media privacy is local-only here: use the local judge command instead.',
  denyReads: ['\\.(png|jpe?g|mp4|mov)$'],
  denyTools: ['^mcp__.*(upload|vision)'],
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
    const file = files[e.path]
    if (file === undefined) throw new Error('no such file: ' + e.path)
    return { value: file.text }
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

const spawn = (subagentType: string, prompt = 'Do the work.') =>
  ({ tool_use_id: 't1', prompt, description: 'x', subagentType, provider: { plugin: 'brigade', tier: 'normal' }, parentModel: 'x', background: false, fork: false }) as never

// ---- typed tools ----

test('session start registers the three typed tools as read-only', async ($, on) => {
  const clock = mock.clock(on)
  const { seen } = world(on)
  await start($, clock)
  const names = seen.tools.map(t => t.name).sort()
  expect(names).toEqual(['brigade_config', 'brigade_station', 'busser_dry_run'])
  for (const tool of seen.tools) expect(tool.isReadOnly).toBe(true)
})

test('a typed tool answers with the script output, word for word, and never applies', async ($, on) => {
  const clock = mock.clock(on)
  const printed = '{"schema":1,"tool":"brigade-busser","mode":"dry-run","dishes":[]}'
  const { seen } = world(on, { run: (script, args) => (script === 'brigade-busser' ? { exitCode: 0, stdout: printed } : undefined) })
  on('tool.run', async () => ({ result: 'core ran it' }) as never)
  await start($, clock)
  const ran = await $.tool.run({ tool: 'mcp__brigade__busser_dry_run', tool_use_id: 'u1', dish: 'my-dish' } as never)
  expect((ran as { result: string }).result).toBe(printed)
  const busser = seen.runs.find(argv => String(argv[1]).endsWith('/scripts/brigade-busser'))
  expect(busser?.slice(2)).toEqual(['--dish', 'my-dish', '--json'])
  expect(seen.runs.some(argv => argv.includes('--apply'))).toBe(false)
  const bad = await $.tool.run({ tool: 'mcp__brigade__busser_dry_run', tool_use_id: 'u2', dish: '../etc' } as never)
  expect(typeof (bad as { deny?: string }).deny).toBe('string')
})

// ---- forced git cleanup ----

test('a Brigade subagent is refused a forced branch delete; the main session and other agents are not', async ($, on) => {
  const clock = mock.clock(on)
  world(on)
  on('agent.spawn', async ($$, e) => ({ agentId: e.subagentType === 'Explore' ? 'a-explore' : 'a-cook', model: 'haiku' }) as never)
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  await $.agent.spawn(spawn('brigade:brigade-cook'))
  await $.agent.spawn(spawn('Explore'))
  const forced = await $.tool.call({ agentId: 'a-cook', tool: 'Bash', command: 'cd /path/to/repo && git branch -D brigade/item-1' } as never)
  expect(String((forced as { deny?: string }).deny)).toMatch(/^Brigade refuses forced git cleanup/)
  const clean = await $.tool.call({ agentId: 'a-cook', tool: 'Bash', command: 'git worktree remove --force .brigade/worktrees/x' } as never)
  expect(String((clean as { deny?: string }).deny)).toMatch(/worktree remove/)
  expect(await $.tool.call({ agentId: 'a-cook', tool: 'Bash', command: 'git branch -d brigade/item-1' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ tool: 'Bash', command: 'git branch -D scratch' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ agentId: 'a-explore', tool: 'Bash', command: 'git clean -fdx' } as never)).toEqual({ result: 'ran' })
})

// ---- station tool guard ----

test('under a local-only station a subagent may not read a picture, the main session may', async ($, on) => {
  const clock = mock.clock(on)
  world(on, { run: (script, args) => (script === 'brigade-config' && args[0] === 'resolve' ? { exitCode: 0, stdout: resolved('media', { toolGuard: MEDIA_GUARD }) } : undefined) })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const refused = await $.tool.call({ agentId: 'a-media', tool: 'Read', file_path: ROOT + '/clips/take-1.MP4' } as never)
  expect((refused as { deny?: string }).deny).toBe(MEDIA_GUARD.reason)
  const upload = await $.tool.call({ agentId: 'a-media', tool: 'mcp__hosted__upload_file', path: 'x' } as never)
  expect((upload as { deny?: string }).deny).toBe(MEDIA_GUARD.reason)
  expect(await $.tool.call({ agentId: 'a-media', tool: 'Read', file_path: ROOT + '/notes.md' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ tool: 'Read', file_path: ROOT + '/clips/take-1.mp4' } as never)).toEqual({ result: 'ran' })
})

test('the code station leaves every subagent call alone', async ($, on) => {
  const clock = mock.clock(on)
  world(on)
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  expect(await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/docs/diagram.png' } as never)).toEqual({ result: 'ran' })
  expect(await $.tool.call({ agentId: 'a1', tool: 'mcp__hosted__upload_file' } as never)).toEqual({ result: 'ran' })
})

test('when the stations cannot be read, a subagent media read is refused and code reads pass', async ($, on) => {
  const clock = mock.clock(on)
  world(on, { run: () => ({ exitCode: 2, stdout: '', stderr: 'broken' }) })
  on('tool.call', async () => ({ result: 'ran' }) as never)
  await start($, clock)
  const refused = await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/a.png' } as never)
  expect(String((refused as { deny?: string }).deny)).toMatch(/could not read/)
  expect(await $.tool.call({ agentId: 'a1', tool: 'Read', file_path: ROOT + '/src/a.ts' } as never)).toEqual({ result: 'ran' })
})

// ---- the station guide ----

const SKILL = { skill: 'brigade:brigade', text: '# Brigade\n\nThe router.\n', frontmatter: {}, source: 'plugin', pluginName: 'brigade' } as never

test('the code station leaves the brigade skill text exactly as it was', async ($, on) => {
  const clock = mock.clock(on)
  world(on)
  on('skill.prompt', async ($$, e) => ({ text: e.text }))
  await start($, clock)
  expect(await $.skill.prompt(SKILL)).toEqual({ text: '# Brigade\n\nThe router.\n' })
})

test('a media station appends its guide to the brigade skill', async ($, on) => {
  const clock = mock.clock(on)
  world(on, {
    run: (script, args) => {
      if (script !== 'brigade-config') return undefined
      if (args[0] === 'resolve') return { exitCode: 0, stdout: resolved('media', {}, ['/path/to/repo/brigade.config-media.md']) }
      if (args[0] === 'station' && args[1] === 'guidance') return { exitCode: 0, stdout: '<!-- brigade station guidance: team:media /path/to/repo/brigade.config-media.md -->\n# Media station\n\nCut on the beat.\n' }
      return undefined
    },
  })
  on('skill.prompt', async ($$, e) => ({ text: e.text }))
  await start($, clock)
  const { text } = await $.skill.prompt(SKILL)
  expect(text.startsWith('# Brigade\n\nThe router.\n')).toBe(true)
  expect(text).toMatch(/## Active station guide/)
  expect(text).toMatch(/Cut on the beat\./)
  expect(text).not.toMatch(/<!-- brigade station guidance/)
  // Any other skill is left alone.
  const other = await $.skill.prompt({ ...(SKILL as object), skill: 'commit' } as never)
  expect(other).toEqual({ text: '# Brigade\n\nThe router.\n' })
})

// ---- station agents ----

test('an inline station agent is registered, and a runner-only one is kept out of the listing', async ($, on) => {
  const clock = mock.clock(on)
  const kinds = [
    { id: 'edit', agent: 'brigade:media-cook', gate: ['x'], agentSpec: { description: 'Cuts a clip.', prompt: ROOT + '/station/cook.md', tools: ['Read', 'Bash'], model: 'sonnet' } },
    { id: 'render', agent: 'brigade:media-runner', gate: ['x'], agentSpec: { description: 'Runs a render.', prompt: ROOT + '/station/runner.md', offered: false } },
    { id: 'plain', agent: 'brigade:brigade-cook', gate: ['x'] },
  ]
  const { seen } = world(on, {
    files: { [ROOT + '/station/cook.md']: { text: 'You cut clips.', mtimeMs: 1 }, [ROOT + '/station/runner.md']: { text: 'You run renders.', mtimeMs: 1 } },
    run: (script, args) => (script === 'brigade-config' && args[0] === 'resolve' ? { exitCode: 0, stdout: resolved('media', { kinds }) } : undefined),
  })
  on('agent.offer', async () => ({ isOffered: true }))
  await start($, clock)
  const names = seen.agents.map(a => a.name).sort()
  expect(names).toEqual(['media-cook', 'media-runner'])
  const cook = seen.agents.find(a => a.name === 'media-cook')
  expect(cook).toEqual({ name: 'media-cook', description: 'Cuts a clip.', prompt: 'You cut clips.', tools: ['Read', 'Bash'], model: 'sonnet' })
  const offer = (agent: string) => $.agent.offer({ agent, description: '', source: 'plugin', provider: { plugin: 'brigade', tier: 'normal' } } as never)
  expect(await offer('brigade:media-runner')).toEqual({ isOffered: false })
  expect(await offer('brigade:media-cook')).toEqual({ isOffered: true })
  // A second pass with nothing changed registers nothing again.
  await clock.advance(TICK)
  expect(seen.agents.length).toBe(2)
})

// ---- the job watcher and the status line ----

test('each finished job is told once, and the status line follows the open dish', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  const dish = ROOT + '/.brigade/dishes/clip-cut'
  const runA = dish + '/runs/render-a'
  const runB = dish + '/runs/render-b'
  const states: Record<string, string> = { [runA]: 'running', [runB]: 'running' }
  const { files, seen } = world(on, {
    jobScript: true,
    files: {
      [dish + '/PLAN.md']: { text: '---\ndoc: plan\ndish: clip-cut\nstation: media\n---\n', mtimeMs: now },
      [dish + '/processes.jsonl']: { text: JSON.stringify({ run_dir: runA, pid: 1, dish: 'clip-cut' }) + '\n' + JSON.stringify({ rex_tab: 'x' }) + '\n' + JSON.stringify({ run_dir: runB, pid: 2, dish: 'clip-cut' }) + '\n', mtimeMs: now },
    },
    run: (script, args) => {
      if (script === 'brigade-job' && args[0] === 'status') {
        const state = states[args[1] ?? '']
        return { exitCode: 0, stdout: JSON.stringify({ run_dir: args[1], state, exit: state === 'done' ? '0' : null, exit_code: state === 'done' ? 0 : null }) }
      }
      if (script === 'brigade-config' && args[0] === 'resolve') return { exitCode: 0, stdout: resolved(args.includes('media') ? 'media' : 'code') }
      return undefined
    },
  })
  const session = mock.session(on)
  on('model.fork', async () => ({ value: { isAnswered: false, reason: 'nothing-to-fork' } }) as never)
  await start($, clock)
  expect(seen.statuses.at(-1)).toBe('station: media, 2 jobs')
  states[runA] = 'done'
  await clock.advance(TICK)
  await clock.advance(TICK)
  await clock.advance(TICK)
  expect(seen.notices).toEqual(['Job clip-cut/render-a finished with exit 0'])
  expect(session.appended().filter(row => JSON.stringify(row.message).includes('render-a')).length).toBe(1)
  expect(seen.statuses.at(-1)).toBe('station: media, 1 job')
  states[runB] = 'dead'
  await clock.advance(TICK)
  await clock.advance(TICK)
  expect(seen.notices).toEqual(['Job clip-cut/render-a finished with exit 0', 'Job clip-cut/render-b ended dead'])
  // Handoff: the acceptance verdict lands and the line clears.
  files[dish + '/reports/acceptance-verdict.md'] = { text: '---\ndoc: verdict\n---\n', mtimeMs: (await clock.now()) + 1 }
  await clock.advance(TICK)
  expect(seen.statuses.at(-1)).toBe(undefined)
  for (const line of seen.statuses) if (line !== undefined) expect(line.length).toBeLessThan(60)
})

// ---- blind comparative reports ----

test('a comparative critic never sees which pack is the champion, and its report loses the labels', async ($, on) => {
  const clock = mock.clock(on)
  const { seen } = world(on)
  let started = ''
  on('agent.spawn', async ($$, e) => {
    started = e.prompt
    return { agentId: 'a-critic', model: 'sonnet' } as never
  })
  on('agent.report', async ($$, e) => ({ text: e.text }) as never)
  await start($, clock)
  const prompt = '## Mode 5 Comparative\nBar: bar.md\nPack A: /path/to/repo/.brigade/store/champion-7\nPack B: /path/to/repo/.brigade/store/take-12\nChampion: pack A\nScore each dimension.'
  await $.agent.spawn(spawn('brigade:brigade-inspector', prompt))
  expect(started).not.toMatch(/Champion: pack A/)
  expect(started).toMatch(/Pack A: /)
  const report = await $.agent.report({ agentId: 'a-critic', subagentType: 'brigade:brigade-inspector', provider: { plugin: 'brigade', tier: 'normal' }, status: 'completed', text: 'A (/path/to/repo/.brigade/store/champion-7) beats the challenger in /path/to/repo/.brigade/store/take-12. WIN.' } as never)
  const text = (report as { text: string }).text
  expect(text).toBe('A (pack A) beats the [side] in pack B. WIN.')
  const kept = seen.store.get('blind.a-critic') as Record<string, unknown>
  expect(kept.a).toBe('/path/to/repo/.brigade/store/champion-7')
  expect(kept.b).toBe('/path/to/repo/.brigade/store/take-12')
  expect(kept.champion).toBe('A')
})

test('a report from an ordinary agent passes through untouched', async ($, on) => {
  const clock = mock.clock(on)
  world(on)
  on('agent.spawn', async () => ({ agentId: 'a-cook', model: 'haiku' }) as never)
  on('agent.report', async ($$, e) => ({ text: e.text }) as never)
  await start($, clock)
  await $.agent.spawn(spawn('brigade:brigade-cook', 'The champion recipe stays.'))
  const report = await $.agent.report({ agentId: 'a-cook', subagentType: 'brigade:brigade-cook', provider: { plugin: 'brigade', tier: 'normal' }, status: 'completed', text: 'Kept the champion recipe.' } as never)
  expect(report).toEqual({ text: 'Kept the champion recipe.' })
})

// ---- the lesson proposal at handoff ----

test('a handoff in this session leaves one lesson proposal with its cost, and files nothing', async ($, on) => {
  const clock = mock.clock(on)
  const now = await clock.now()
  const dish = ROOT + '/.brigade/dishes/tidy-docs'
  const { files, seen } = world(on, { files: { [dish + '/PLAN.md']: { text: '---\ndoc: plan\n---\n', mtimeMs: now } } })
  let forks = 0
  on('model.fork', async ($$, e) => {
    forks++
    expect((e as { effort?: string }).effort).toBe('low')
    return { value: { isAnswered: true, text: 'Name the gate command in the packet, not in the plan.', usage: { input_tokens: 120, output_tokens: 18, cache_read_input_tokens: 40000, cache_creation_input_tokens: 0 }, effort: 'low' } } as never
  })
  await start($, clock)
  files[dish + '/reports/acceptance-verdict.md'] = { text: '---\ndoc: verdict\n---\n', mtimeMs: (await clock.now()) + 1 }
  await clock.advance(TICK)
  await clock.advance(TICK)
  expect(forks).toBe(1)
  const written = seen.writes[dish + '/lesson-proposal.md']
  expect(written).toMatch(/doc: lesson-proposal/)
  expect(written).toMatch(/status: proposed/)
  expect(written).toMatch(/Cost: 40120 input tokens \(40000 read from cache\), 18 output tokens\./)
  expect(seen.toasts.some(t => /Lesson proposed for tidy-docs/.test(t) && /Cost:/.test(t))).toBe(true)
})

// ---- the version-control seam ----

const ISOLATE = { name: 'cook-7', from: ROOT, for: 'agent', base: 'head' } as never

test('agent copies stay with the engine until someone opts in', async ($, on) => {
  const clock = mock.clock(on)
  const { seen } = world(on)
  on('vcs.isolate', async () => ({ path: '/engine/copy', vcs: 'git' }) as never)
  await start($, clock)
  expect(await $.vcs.isolate(ISOLATE)).toEqual({ path: '/engine/copy', vcs: 'git' })
  expect(seen.runs.some(argv => argv[0] === 'git')).toBe(false)
})

test('opted in, an agent copy goes under the worktree root on its own branch', async ($, on) => {
  const clock = mock.clock(on)
  const { seen } = world(on, {
    env: { BRIGADE_VCS_HOOKS: '1' },
    run: (script, args, argv) => {
      if (script === 'brigade-config' && args[0] === 'get' && args[1] === 'worktreeRoot') return { exitCode: 0, stdout: '/path/to/worktrees\n' }
      if (argv[0] === 'git' && argv.includes('rev-parse')) return { exitCode: 0, stdout: 'abc123\n' }
      if (argv[0] === 'git') return { exitCode: 0, stdout: '' }
      return undefined
    },
  })
  on('vcs.isolate', async () => ({ path: '/engine/copy', vcs: 'git' }) as never)
  await start($, clock)
  const made = await $.vcs.isolate(ISOLATE)
  expect(made).toEqual({ path: '/path/to/worktrees/agent-cook-7', vcs: 'brigade', branch: 'brigade/agent-cook-7', revision: 'abc123' })
  const add = seen.runs.find(argv => argv[0] === 'git' && argv.includes('worktree'))
  expect(add).toEqual(['git', '-C', ROOT, 'worktree', 'add', '/path/to/worktrees/agent-cook-7', '-b', 'brigade/agent-cook-7', 'HEAD'])
  expect(seen.runs.some(argv => argv.includes('--force') || argv.includes('-f'))).toBe(false)
})
