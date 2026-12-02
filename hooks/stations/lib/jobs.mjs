// Detached jobs as the hooks module sees them, as plain functions. A job is launched by
// brigade-job, which records one line per run in .brigade/dishes/<dish>/processes.jsonl and
// answers `brigade-job status <run-dir>` with one JSON object. The module polls that answer,
// tells the person once when a job ends, and counts what is still running for the status line.

// What a finished job can end as. `stalled` is not finished, but it is worth telling once too.
export const ENDED = new Set(['done', 'dead', 'timed-out'])
export const RUNNING = new Set(['running', 'stalled'])

// The run folders a processes.jsonl file names, oldest first, without repeats. Lines that are not
// JSON, or that name no run folder (a terminal tab, say), are skipped.
export function runDirsFrom(text) {
  const seen = new Set()
  const out = []
  for (const line of String(text ?? '').split('\n')) {
    if (line.trim() === '') continue
    let row
    try {
      row = JSON.parse(line)
    } catch {
      continue
    }
    if (!row || typeof row !== 'object' || typeof row.run_dir !== 'string' || row.run_dir === '') continue
    if (seen.has(row.run_dir)) continue
    seen.add(row.run_dir)
    out.push({ runDir: row.run_dir, dish: typeof row.dish === 'string' ? row.dish : null })
  }
  return out
}

// Reads one `brigade-job status` answer. Unknown when the command failed or said something else.
export function jobStateFrom(run) {
  if (!run || run.exitCode !== 0) return { state: 'unknown', exitCode: null }
  try {
    const parsed = JSON.parse(run.stdout)
    const state = parsed && typeof parsed.state === 'string' ? parsed.state : 'unknown'
    const exitCode = Number.isInteger(parsed.exit_code) ? parsed.exit_code : null
    return { state, exitCode }
  } catch {
    // An older brigade-job that prints a word: take its first one.
    const word = String(run.stdout ?? '').trim().split(/\s+/)[0] || 'unknown'
    return { state: word, exitCode: null }
  }
}

// The name a job goes by in a notice: its dish and its run folder's last part.
export function jobName(dish, runDir) {
  const id = String(runDir).replace(/[\\/]+$/, '').split(/[\\/]/).pop()
  return dish ? dish + '/' + id : id
}

// The key a notice is remembered by, so each job is told once per state worth telling.
export const noticeKey = (runDir, state) => runDir + '#' + (state === 'stalled' ? 'stalled' : 'ended')

// Whether this state is one the person hears about.
export const isNotable = (state) => ENDED.has(state) || state === 'stalled'

// The short notice for the person, and the longer note the model reads in the session.
export function jobNotice(dish, runDir, state, exitCode) {
  const name = jobName(dish, runDir)
  const how = state === 'done' ? 'finished' + (exitCode === null ? '' : ' with exit ' + exitCode) : state === 'stalled' ? 'stalled' : 'ended ' + state
  const short = 'Job ' + name + ' ' + how
  const note = 'Brigade job ' + name + ' ' + how + '. Its run folder is ' + runDir + '. ' +
    (state === 'stalled'
      ? 'Check it with brigade-job status before deciding whether to wait or stop it.'
      : 'Resume execute for dish ' + (dish ?? 'that dish') + ' so the item that launched it can read the result.')
  return { short, note }
}

// The status line while a dish is open: the station and how many jobs run. Never wider than 59
// columns, so it fits beside everything else on the line.
export const STATUS_MAX = 59
export function statusLine(station, running) {
  const count = Number.isInteger(running) && running >= 0 ? running : 0
  const tail = ', ' + count + (count === 1 ? ' job' : ' jobs')
  const head = 'station: '
  let id = String(station || 'code').replace(/[^A-Za-z0-9_-]/g, '')
  const room = STATUS_MAX - head.length - tail.length
  if (id.length > room) id = id.slice(0, Math.max(1, room - 1)) + '~'
  return head + id + tail
}
