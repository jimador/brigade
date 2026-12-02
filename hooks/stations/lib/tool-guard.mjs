// The station tool guard, as plain functions. A station can ask that its subagents never send
// certain files or tools to a hosted model (the media station does, under its local-only privacy
// setting). The station says so with a `toolGuard` key in its config: a `reason` shown to the
// agent, `denyReads` (patterns over a Read call's file path) and `denyTools` (patterns over a
// tool's name). Code, java and python never set it, so for them nothing here ever refuses.
//
// The hooks module reads the key through brigade-config and asks `guardVerdict` about every
// subagent tool call. The main session is never guarded.

// What a subagent is refused when the guard's own settings could not be read. These are the
// media station's shipped patterns, so a broken read fails closed for the calls that matter
// (pictures, video and audio, and upload tools) while leaving ordinary code work alone.
export const FALLBACK_GUARD = Object.freeze({
  reason: 'Brigade could not read this station\'s privacy settings, so it refuses media reads and upload tools for subagents until it can. Run brigade-config doctor.',
  denyReads: ['\\.(png|jpe?g|webp|gif|bmp|tiff?|exr|heic|avif|mp4|mov|m4v|mkv|webm|avi|wav|flac|aiff?|mp3|m4a)$'],
  denyTools: ['^mcp__.*(upload|attach|share|publish|image|vision)', '^Artifact'],
})

const isText = (value) => typeof value === 'string' && value !== ''

// Turns one guard object into compiled patterns. An entry that is not a valid pattern makes the
// whole guard unusable, which the caller treats as unknown (fail closed).
export function compileGuard(guard) {
  if (guard === null || typeof guard !== 'object' || Array.isArray(guard)) throw new Error('toolGuard is not an object')
  const reason = isText(guard.reason) ? guard.reason : 'This station refuses that call for subagents.'
  const compile = (list) => {
    if (list === undefined) return []
    if (!Array.isArray(list)) throw new Error('toolGuard pattern list is not a list')
    return list.map((source) => {
      if (typeof source !== 'string') throw new Error('toolGuard pattern is not text')
      return new RegExp(source, 'i')
    })
  }
  return { reason, reads: compile(guard.denyReads), tools: compile(guard.denyTools) }
}

// Reads what `brigade-config resolve --json` printed for one station and says whether its guard
// is on. Answers { state: 'off' }, { state: 'on', guard } or { state: 'unknown', why }.
export function guardFromResolve(run) {
  if (!run || run.exitCode !== 0) return { state: 'unknown', why: 'brigade-config resolve failed' }
  let parsed
  try {
    parsed = JSON.parse(run.stdout)
  } catch {
    return { state: 'unknown', why: 'brigade-config resolve printed something that is not JSON' }
  }
  const config = parsed && typeof parsed === 'object' ? parsed.config : undefined
  if (!config || typeof config !== 'object') return { state: 'unknown', why: 'brigade-config resolve printed no config' }
  if (config.toolGuard === undefined || config.toolGuard === null) return { state: 'off' }
  try {
    return { state: 'on', guard: compileGuard(config.toolGuard) }
  } catch (err) {
    return { state: 'unknown', why: String(err && err.message ? err.message : err) }
  }
}

// Folds the answers for every station in play (the repo's and each open dish's) into one guard.
// Any unknown answer brings in the fallback; any guard that is on adds its patterns.
export function combineGuards(answers) {
  const on = []
  for (const answer of answers) {
    if (answer.state === 'on') on.push(answer.guard)
    else if (answer.state === 'unknown') on.push(compileGuard(FALLBACK_GUARD))
  }
  if (on.length === 0) return null
  return { reason: on[0].reason, reads: on.flatMap((g) => g.reads), tools: on.flatMap((g) => g.tools) }
}

// The deny text for one subagent call, or null to let it through. `call` carries the tool's name
// and the call's fields as tool.call hands them over.
export function guardVerdict(guard, call) {
  if (!guard || !call) return null
  const tool = typeof call.tool === 'string' ? call.tool : ''
  if (guard.tools.some((re) => re.test(tool))) return guard.reason
  if (tool === 'Read') {
    const file = typeof call.file_path === 'string' ? call.file_path : ''
    if (guard.reads.some((re) => re.test(file))) return guard.reason
  }
  return null
}
