import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { rootOf as boardRoot } from '../board/register'
import { agentSpecsFrom, registrySpec, specKey } from './lib/agents.mjs'
import { blindPrompt, blindReport, isComparative, packsFrom } from './lib/blind.mjs'
import { dishPhase, newestOpen, planStation } from './lib/dishes.mjs'
import { forcedGitCommand } from './lib/git-guard.mjs'
import { withStationGuide } from './lib/guide.mjs'
import { isNotable, jobNotice, jobStateFrom, noticeKey, RUNNING, runDirsFrom, statusLine } from './lib/jobs.mjs'
import { isNone, LESSON_FILE, costLine, lessonPrompt, proposalMarkdown } from './lib/lesson.mjs'
import { combineGuards, guardFromResolve, guardVerdict } from './lib/tool-guard.mjs'
import { answerOf, argvFor, TOOLS } from './lib/tools.mjs'
import { copyFor, porcelainChanges, VCS_LABEL, vcsHooksOn } from './lib/vcs.mjs'

// Brigade's station features in the Claude Code hooks module. Everything here sits on top of the
// scripts: each value comes from brigade-config or another script's JSON, and a session without
// this module (Codex, or an older Claude Code) still runs every dish the same way through Bash.
//
// What it adds:
// - three read-only typed tools over brigade-config and the busser's dry run;
// - station agents defined inline in config, registered at session start;
// - the active station's guide appended to the brigade skill when it loads;
// - a refusal of forced git cleanups from Brigade's subagents;
// - the tool guard of every station in play, the repo's and each open dish's (the media
//   station's local-only privacy), for subagents;
// - a watcher that tells the session once when a detached job ends, and a status line while a
//   dish is open;
// - blind comparative reports, and a lesson proposal at handoff for the analyst to weigh.
//
// The rule for every hook: the feature's own work is wrapped so its failure changes nothing, and
// the hook hands back what next(e) gave it. The two guards are the exception: they fail closed for
// subagents, because a guard that fails open is no guard.

// Which agent type each subagent is, by its agent id, so a tool call can be traced to its agent.
const agentTypes = atom({ plugin: 'brigade', key: 'agentTypes' } as const, {} as Record<string, string>)
// The two packs a comparative critic was given, by its agent id, until its report is blinded.
const blindPacks = atom({ plugin: 'brigade', key: 'blindPacks' } as const, {} as Record<string, { a: string; b: string }>)

const TICK_MS = 15000
// How long a station's resolved config is trusted before it is read again.
const FRESH_MS = 60000
const KEEP_AGENTS = 300
const KEEP_NOTICES = 500
const MAX_DISHES = 30
const MAX_RUNS_PER_TICK = 20
const SCRIPT_MS = 20000

type Run = { exitCode: number; stdout: string; stderr: string }
type DishSeen = {
  slug: string
  dir: string
  phase: string
  newest: number
  verdictAt: number | null
  station: string | null
  hasProcesses: boolean
}
type StationAnswer = { station: string; at: number; config: Record<string, unknown> | null; guidance: number; guard: ReturnType<typeof guardFromResolve> }
type Context = { at: number; root: string; active: string; dishes: DishSeen[]; answers: Map<string, StationAnswer> }

let context: Context | null = null
let loading: Promise<Context | null> | null = null
let ticking = false
let busy = false
let startedAt = 0
let lastStatus: string | undefined = undefined
// Station agents registered this load, by short name, and the full names kept out of the listing.
const registered = new Map<string, { key: string; dispose: () => unknown }>()
const hidden = new Set<string>()
// Job notices sent during this load, so a build without a store still tells each job once.
const toldHere = new Set<string>()

// The repository's root, where .brigade/ lives, or the session's folder outside a repository.
// The board already asks for it and keeps the answer, so this reads the board's.
async function rootOf($: EngineInterface) {
  return boardRoot($)
}

// Runs one of the plugin's scripts from the repository root, the way the Planner's Bash would.
async function runScript($: EngineInterface, argv: string[], root: string): Promise<Run> {
  try {
    const ran = await $.process.run(argv, { cwd: root, timeoutMs: SCRIPT_MS, env: { BRIGADE_PROJECT_DIR: root } })
    return { exitCode: ran.exitCode, stdout: ran.stdout, stderr: ran.stderr }
  } catch (err) {
    return { exitCode: -1, stdout: '', stderr: String(err) }
  }
}

function script($: EngineInterface, name: string) {
  return $.plugin.root + '/scripts/' + name
}

type Listing = { name: string; kind: string; mtimeMs: number }
async function listOf($: EngineInterface, dir: string): Promise<Listing[]> {
  try {
    const rows = (await $.fs.list(dir)) as unknown as Listing[]
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

// Every recent dish and where it stands.
async function scanDishes($: EngineInterface, root: string, now: number): Promise<DishSeen[]> {
  const base = root + '/.brigade/dishes'
  const folders = (await listOf($, base)).filter(row => row.kind === 'dir' && /^[a-z0-9][a-z0-9-]*$/.test(row.name))
  folders.sort((x, y) => (y.mtimeMs || 0) - (x.mtimeMs || 0))
  const out: DishSeen[] = []
  for (const folder of folders.slice(0, MAX_DISHES)) {
    const dir = base + '/' + folder.name
    const rows = await listOf($, dir)
    const names = new Set(rows.map(row => row.name))
    let newest = folder.mtimeMs || 0
    for (const row of rows) newest = Math.max(newest, row.mtimeMs || 0)
    let verdictAt: number | null = null
    if (names.has('reports')) {
      const verdict = (await listOf($, dir + '/reports')).find(row => row.name === 'acceptance-verdict.md')
      if (verdict) verdictAt = verdict.mtimeMs || now
    }
    const seen = { hasPlan: names.has('PLAN.md'), hasVerdict: verdictAt !== null, isAbandoned: names.has('ABANDONED'), newest }
    const phase = dishPhase(seen, now)
    let station: string | null = null
    if (phase === 'open') {
      try {
        station = planStation(await $.fs.read(dir + '/PLAN.md'))
      } catch {
        station = null
      }
    }
    out.push({ slug: folder.name, dir, phase, newest, verdictAt, station, hasProcesses: names.has('processes.jsonl') })
  }
  return out
}

// Resolves one station through brigade-config. `station` null means the active one.
async function resolveStation($: EngineInterface, root: string, station: string | null, now: number): Promise<StationAnswer> {
  const argv = ['node', script($, 'brigade-config'), 'resolve', '--json', ...(station ? ['--station', station] : [])]
  const ran = await runScript($, argv, root)
  const guard = guardFromResolve(ran)
  let config: Record<string, unknown> | null = null
  let id = station ?? 'code'
  let guidance = 0
  if (ran.exitCode === 0) {
    try {
      const parsed = JSON.parse(ran.stdout) as { config?: Record<string, unknown>; station?: { id?: unknown; guidance?: unknown } }
      config = parsed.config ?? null
      if (typeof parsed.station?.id === 'string') id = parsed.station.id
      else if (typeof config?.station === 'string') id = config.station as string
      if (Array.isArray(parsed.station?.guidance)) guidance = parsed.station.guidance.length
    } catch {
      // guardFromResolve already called this unknown.
    }
  }
  return { station: id, at: now, config, guidance, guard }
}

// Reads the dishes and the stations in play. The repo's own station is always read; each open
// dish that names another one adds it.
async function loadContext($: EngineInterface): Promise<Context | null> {
  const root = await rootOf($)
  const now = await $.clock.now()
  const dishes = await scanDishes($, root, now)
  const answers = new Map<string, StationAnswer>()
  const kept = context && context.root === root ? context.answers : new Map<string, StationAnswer>()
  const reuse = (id: string) => {
    const old = kept.get(id)
    return old && now - old.at < FRESH_MS ? old : null
  }
  let active = context && context.root === root ? context.active : null
  const activeAnswer = (active && reuse(active)) || (await resolveStation($, root, null, now))
  active = activeAnswer.station
  answers.set(active, activeAnswer)
  // Every station an open dish names is read, however many there are: a station left unread
  // would leave its guard off for that dish's subagents. They are read side by side, each through
  // the same brigade-config resolve as the repo's own, so its settings (such as the media
  // station's privacy choice) come from the same layers.
  const wanted = [...new Set(dishes.filter(d => d.phase === 'open' && d.station).map(d => d.station as string))].filter(id => !answers.has(id))
  const read = await Promise.all(wanted.map(async id => [id, reuse(id) ?? (await resolveStation($, root, id, now))] as const))
  for (const [id, answer] of read) answers.set(id, answer)
  context = { at: now, root, active, dishes, answers }
  return context
}

// The context, read again when it is older than `maxAge`. Concurrent askers share one read.
async function contextNow($: EngineInterface, maxAge = TICK_MS): Promise<Context | null> {
  const now = await $.clock.now()
  if (context && now - context.at < maxAge) return context
  if (!loading) {
    loading = loadContext($)
      .catch(() => null)
      .finally(() => {
        loading = null
      })
  }
  return loading
}

// The guard that applies to subagents now, or null when no station in play sets one. When the
// stations could not be read at all, the fallback guard applies (fail closed).
async function currentGuard($: EngineInterface) {
  let ctx: Context | null = null
  try {
    ctx = await contextNow($, FRESH_MS)
  } catch {
    ctx = null
  }
  if (!ctx) return combineGuards([{ state: 'unknown', why: 'stations not read' }])
  return combineGuards([...ctx.answers.values()].map(answer => answer.guard))
}

const isBrigadeAgent = (type: string) => type.startsWith('brigade:')

async function agentTypeOf($: EngineInterface, id: string): Promise<string | null> {
  try {
    const known = await read($, agentTypes)
    return typeof known[id] === 'string' ? known[id] : null
  } catch {
    return null
  }
}

async function rememberAgent($: EngineInterface, id: string, type: string) {
  try {
    await update($, agentTypes, known => {
      const kept: Record<string, string> = { ...known, [id]: type }
      const ids = Object.keys(kept)
      for (const old of ids.slice(0, Math.max(0, ids.length - KEEP_AGENTS))) delete kept[old]
      return kept
    })
  } catch {
    // The agent's calls are judged as an unknown agent's.
  }
}

// Registers, replaces and drops the inline station agents the stations in play define.
async function syncAgents($: EngineInterface, ctx: Context) {
  if (off.has('agent.register')) return
  const configs = [...ctx.answers.values()].map(answer => answer.config).filter(Boolean)
  const specs = agentSpecsFrom(configs)
  for (const [name, entry] of specs) {
    let prompt: string
    try {
      prompt = await $.fs.read(entry.promptFile)
    } catch {
      continue
    }
    const key = specKey(entry, prompt)
    if (registered.get(name)?.key === key) continue
    try {
      const made = await $.agent.register(registrySpec(entry, prompt) as never)
      registered.set(name, { key, dispose: () => made.dispose() })
      const full = typeof made.agent === 'string' ? made.agent : entry.agent
      if (entry.offered) hidden.delete(full)
      else hidden.add(full)
    } catch (err) {
      if (missing(err)) {
        off.add('agent.register')
        return
      }
      // Not registered this tick; the next one tries again.
    }
  }
  for (const [name, held] of [...registered]) {
    if (specs.has(name)) continue
    try {
      await held.dispose()
    } catch {
      // Already gone.
    }
    registered.delete(name)
    hidden.delete('brigade:' + name)
  }
}

async function noticesSeen($: EngineInterface): Promise<string[]> {
  try {
    const seen = await $.store.get('jobs.notified')
    return Array.isArray(seen) ? (seen as unknown[]).filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

// Polls brigade-job for every run the dishes recorded, tells the session once per job that ended
// or stalled, and answers how many still run. Without brigade-job it does nothing.
async function watchJobs($: EngineInterface, ctx: Context): Promise<number> {
  const jobScript = script($, 'brigade-job')
  try {
    if (!(await $.fs.exists(jobScript))) return 0
  } catch {
    return 0
  }
  let running = 0
  let polled = 0
  const seen = await noticesSeen($)
  const told = new Set([...seen, ...toldHere])
  for (const dish of ctx.dishes) {
    if (!dish.hasProcesses) continue
    let text = ''
    try {
      text = await $.fs.read(dish.dir + '/processes.jsonl')
    } catch {
      continue
    }
    for (const run of runDirsFrom(text)) {
      if (told.has(noticeKey(run.runDir, 'done'))) continue
      if (polled >= MAX_RUNS_PER_TICK) break
      polled++
      const status = jobStateFrom(await runScript($, ['node', jobScript, 'status', run.runDir, '--json'], ctx.root))
      if (RUNNING.has(status.state) && dish.phase === 'open') running++
      if (!isNotable(status.state)) continue
      const key = noticeKey(run.runDir, status.state)
      if (told.has(key)) continue
      told.add(key)
      toldHere.add(key)
      seen.push(key)
      try {
        await $.store.set('jobs.notified', seen.slice(-KEEP_NOTICES))
      } catch {
        // No store on this build: this load still tells each job once, from toldHere.
      }
      const { short, note } = jobNotice(run.dish ?? dish.slug, run.runDir, status.state, status.exitCode)
      try {
        await $.ui.notify(short, { title: 'Brigade job', key: 'job-' + key.replace(/[^A-Za-z0-9_-]/g, '-').slice(-60) })
      } catch {
        // The note below still reaches the model.
      }
      try {
        await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: note }] } } as never)
      } catch {
        // The person saw the notice; the model learns at its next status check.
      }
    }
  }
  return running
}

// Shows the station and the running jobs while a dish is open, and clears the line otherwise.
function showStatus($: EngineInterface, ctx: Context, running: number) {
  const open = newestOpen(ctx.dishes)
  const text = open ? statusLine(open.station ?? ctx.active, running) : undefined
  if (text === lastStatus) return
  lastStatus = text
  $.ui.status(text)
}

// At handoff in this session, asks a cheap fork of the Planner's conversation for one lesson and
// leaves it beside the dish for the analyst. Each dish is asked once.
async function proposeLessons($: EngineInterface, ctx: Context) {
  for (const dish of ctx.dishes) {
    if (off.has('model.fork')) return
    if (dish.phase !== 'handed-off' || dish.verdictAt === null || dish.verdictAt < startedAt) continue
    const key = 'lesson.' + dish.slug
    try {
      if ((await $.store.get(key)) !== undefined) continue
    } catch {
      continue
    }
    let reply: Awaited<ReturnType<EngineInterface['model']['fork']>>
    try {
      reply = await $.model.fork({ prompt: lessonPrompt(dish.slug), effort: 'low' })
    } catch (err) {
      if (missing(err)) off.add('model.fork')
      continue
    }
    // Nothing to fork yet: ask again on a later tick.
    if (!reply.isAnswered && reply.reason === 'nothing-to-fork') continue
    try {
      await $.store.set(key, 'asked')
    } catch {
      // Without a store the dish could be asked again; stop here rather than pay twice.
      continue
    }
    if (!reply.isAnswered) continue
    const cost = costLine(reply.usage)
    if (isNone(reply.text)) {
      $.ui.toast('No lesson proposed for ' + dish.slug + '. ' + cost)
      continue
    }
    const file = dish.dir + '/' + LESSON_FILE
    if (!(await $.fs.exists(file))) {
      await $.fs.write(file, proposalMarkdown({ dish: dish.slug, text: reply.text, usage: reply.usage, effort: reply.effort, at: await $.clock.now() }))
    }
    $.ui.toast('Lesson proposed for ' + dish.slug + ' (for the analyst to confirm). ' + cost)
  }
}

// One pass of everything that runs on the clock. Passes never overlap.
async function tick($: EngineInterface) {
  if (busy) return
  busy = true
  try {
    let ctx: Context | null = null
    try {
      ctx = await contextNow($)
    } catch {
      ctx = null
    }
    if (!ctx) return
    try {
      await syncAgents($, ctx)
    } catch {
      // Agents stay as they were.
    }
    let running = 0
    try {
      running = await watchJobs($, ctx)
    } catch {
      // No notices this pass.
    }
    try {
      showStatus($, ctx, running)
    } catch {
      // The line stays as it was.
    }
    try {
      await proposeLessons($, ctx)
    } catch {
      // No proposal this pass.
    }
  } finally {
    busy = false
  }
}

// The manifest lets in Claude Code builds from 2.1.323, and some calls arrived later or changed
// shape. A module may not test whether a call exists, so each optional feature calls and catches:
// a TypeError means this build has no such call, and that one feature switches off for the rest of
// this load, quietly. Any other failure is a refusal and is tried again later.
const off = new Set<string>()
const missing = (err: unknown) => err instanceof TypeError

// Registers the typed tools. Called from the module's session.start, before turn one.
export async function startStations($: EngineInterface) {
  for (const tool of TOOLS) {
    if (off.has('tool.register')) break
    try {
      await $.tool.register({ ...tool, isReadOnly: true, isConcurrencySafe: true, isDeferred: true, searchHint: 'brigade config station busser' } as never)
    } catch (err) {
      if (missing(err)) {
        off.add('tool.register')
        break
      }
      // Builds before 2.1.334 know only name, description, inputSchema and isDeferred, and may
      // refuse the rest; try the plain spec before giving up. Without the tool the skill falls
      // back to the script in Bash.
      try {
        await $.tool.register({ ...tool, isDeferred: true } as never)
      } catch {
        // No tool this session.
      }
    }
  }
  // Tells the job-watch monitor that this module already watches jobs, so the two never both report.
  try {
    await $.env.set('BRIGADE_JOB_WATCHER', 'module')
  } catch {
    // Both may report; nothing breaks.
  }
  try {
    startedAt = await $.clock.now()
    void tick($)
    if (!ticking && !off.has('clock.every')) {
      try {
        $.clock.every(TICK_MS, () => {
          void tick($)
        })
        ticking = true
      } catch (err) {
        // Without a repeating clock the features still run once at each session start.
        if (missing(err)) off.add('clock.every')
      }
    }
  } catch {
    // The clock features wait for the next session start.
  }
}

// Whether the version-control hooks act in this session. Off unless the API is ready or the
// person set BRIGADE_VCS_HOOKS=1.
async function vcsOn($: EngineInterface) {
  try {
    return vcsHooksOn(await $.env.get('BRIGADE_VCS_HOOKS'))
  } catch {
    return false
  }
}

// The worktree root the repo's station sets, as an absolute path, or null for the default.
async function worktreeRootOf($: EngineInterface, root: string) {
  const ran = await runScript($, ['node', script($, 'brigade-config'), 'get', 'worktreeRoot'], root)
  const value = ran.exitCode === 0 ? (ran.stdout.trim().split('\n')[0] ?? '') : ''
  return value.startsWith('/') ? value : null
}

async function git($: EngineInterface, cwd: string, args: string[]) {
  return runScript($, ['git', '-C', cwd, ...args], cwd)
}

const GUARD_FAILED = 'Brigade could not check this call against its guards, so it refuses it for a subagent. Try again, or run brigade-config doctor.'

export const register: Register = on => {
  // The typed tools, served after the permission check so the person's rules still apply.
  try {
    on('tool.run', { tool: /^mcp__brigade__(brigade_config|brigade_station|busser_dry_run)$/ }, async ($, e) => {
      const name = String(e.tool).slice('mcp__brigade__'.length)
      const input = e as unknown as Record<string, unknown>
      const plan = argvFor(name, input, $.plugin.root)
      if ('error' in plan) return { deny: name + ': ' + plan.error }
      const root = await rootOf($)
      return answerOf(name, await runScript($, plan.argv as string[], root)) as never
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // Every subagent's tool call passes the forced-git check and the station's tool guard. The main
  // session never does: it is the person's own conversation.
  // The matcher takes only calls that carry an agent id, so the main session's calls never come here.
  try {
    on('tool.call', { agentId: /^(?!undefined$)./ }, async ($, e, next) => {
      const id = e.agentId
      if (id === undefined) return next(e)
      const fields = e as unknown as Record<string, unknown>
      const type = await agentTypeOf($, id)
      if (typeof fields.command === 'string' && (type === null || isBrigadeAgent(type))) {
        const forced = forcedGitCommand(fields.command)
        if (forced) return { deny: forced }
      }
      const guard = await currentGuard($)
      const refused = guardVerdict(guard, { tool: fields.tool, file_path: fields.file_path })
      if (refused) return { deny: refused }
      return next(e)
    }).catch(($, e, next) => (next.called || e.agentId === undefined ? next(e) : { deny: GUARD_FAILED }))
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // Remembers each agent's type, and blinds a comparative critic's prompt before it starts.
  // The board has the plain agent.spawn hook, so this one carries a matcher that takes every type.
  try {
    on('agent.spawn', { subagentType: /^/ }, async ($, e, next) => {
      let input = e
      let blind: ReturnType<typeof blindPrompt> | null = null
      try {
        if (isComparative(e.subagentType, e.prompt)) {
          blind = blindPrompt(e.prompt)
          input = { ...e, prompt: blind.prompt }
        }
      } catch {
        blind = null
        input = e
      }
      const ran = await next(input)
      try {
        if (ran != null && typeof ran.agentId === 'string') {
          await rememberAgent($, ran.agentId, e.subagentType)
          const packs = blind ? packsFrom(blind.prompt) : null
          if (blind && packs) {
            await update($, blindPacks, held => ({ ...held, [ran.agentId as string]: packs }))
            await $.store.set('blind.' + ran.agentId, { a: packs.a, b: packs.b, champion: blind.champion, removedFromPrompt: blind.removed, at: await $.clock.now() })
          }
        }
      } catch {
        // The agent runs; its calls are judged as an unknown agent's.
      }
      return ran
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // A comparative critic's report reaches the Planner as pack A and pack B only. What was taken
  // out is kept in the plugin's store under blind.<agentId>.
  try {
    on('agent.report', async ($, e, next) => {
      let packs: { a: string; b: string } | undefined
      try {
        packs = (await read($, blindPacks))[e.agentId]
      } catch {
        packs = undefined
      }
      if (!packs) return next(e)
      const answered = await next(e)
      if ('consumed' in answered && answered.consumed !== undefined) return answered
      const blinded = blindReport(answered.text, packs)
      try {
        const kept = ((await $.store.get('blind.' + e.agentId)) ?? {}) as Record<string, unknown>
        await $.store.set('blind.' + e.agentId, { ...kept, a: packs.a, b: packs.b, removedFromReport: blinded.removed })
        await update($, blindPacks, held => {
          const rest: Record<string, { a: string; b: string }> = { ...held }
          delete rest[e.agentId]
          return rest
        })
      } catch {
        // The mapping is not kept on this build; the report is still blinded.
      }
      return { ...answered, text: blinded.text }
    }).catch(() => ({ text: 'Brigade could not blind this comparative report, so it is withheld here. Read the verdict file the critic wrote.' }))
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // Runner-only station agents stay out of the model's listing; execute still dispatches them.
  try {
    on('agent.offer', ($, e, next) => (hidden.has(e.agent) ? { isOffered: false } : next(e)))
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // An agent's working copy goes under the configured worktree root, through the one seam the
  // busser and execute already use for worktrees. Off by default: see lib/vcs.mjs.
  try {
    on('vcs.isolate', { for: 'agent' }, async ($, e, next) => {
      if (!(await vcsOn($))) return next(e)
      const root = await rootOf($)
      const copy = copyFor(await worktreeRootOf($, root), e.name)
      if (!copy) return next(e)
      const made = await git($, e.from, ['worktree', 'add', copy.path, '-b', copy.branch, 'HEAD'])
      if (made.exitCode !== 0) return next(e)
      const head = await git($, copy.path, ['rev-parse', 'HEAD'])
      return { path: copy.path, vcs: VCS_LABEL, branch: copy.branch, revision: head.stdout.trim() }
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  try {
    on('vcs.status', { vcs: VCS_LABEL }, async ($, e) => {
      const listed = await git($, e.path, ['status', '--porcelain'])
      if (listed.exitCode !== 0) return { unknown: listed.stderr || 'git status failed' }
      const since = (e as { since?: string }).since
      const ahead = since ? await git($, e.path, ['rev-list', '--count', since + '..HEAD']) : null
      const unpublished = ahead && ahead.exitCode === 0 ? Number(ahead.stdout.trim()) || 0 : 0
      return { changes: porcelainChanges(listed.stdout), unpublished } as never
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // Never forces: work that is not clean or not merged stays, as the busser leaves it.
  try {
    on('vcs.release', { vcs: VCS_LABEL }, async ($, e) => {
      const listed = await git($, e.path, ['status', '--porcelain'])
      if (listed.exitCode !== 0 || listed.stdout.trim() !== '') return { kept: 'the copy holds work Brigade will not throw away' }
      const branch = (await git($, e.path, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
      const removed = await git($, e.path, ['worktree', 'remove', e.path])
      if (removed.exitCode !== 0) return { kept: removed.stderr.trim() || 'git worktree remove failed' }
      if (branch.startsWith('brigade/agent-')) await git($, (await rootOf($)), ['branch', '-d', branch])
      return { isReleased: true } as never
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }

  // The brigade skill gets the active station's guide appended. Code never does.
  try {
    on('skill.prompt', async ($, e, next) => {
      const ran = await next(e)
      const isBrigade = e.skill === 'brigade:brigade' || (e.skill === 'brigade' && e.pluginName === 'brigade')
      if (!isBrigade) return ran
      try {
        const ctx = await contextNow($, FRESH_MS)
        if (!ctx || ctx.active === 'code') return ran
        const answer = ctx.answers.get(ctx.active)
        if (!answer || answer.guidance === 0) return ran
        const printed = await runScript($, ['node', script($, 'brigade-config'), 'station', 'guidance', ctx.active], ctx.root)
        if (printed.exitCode !== 0) return ran
        return { ...ran, text: withStationGuide(ran.text, ctx.active, printed.stdout) }
      } catch {
        return ran
      }
    })
  } catch {
    // This build has no such event, or refuses the matcher: that one feature stays off.
  }
}
