// A small job queue whose whole state is one plain object, saved to and loaded from a JSON file.
// Every function that cares about time takes `now` as an argument, so nothing reads the clock.
import fs from 'node:fs'

// An empty queue: no jobs yet, and the counter that numbers jobs in the order they were added.
export function createState() {
  return { jobs: [], seq: 0 }
}

// Reads the state from a JSON file, or starts an empty queue when the file is not there yet.
export function load(file) {
  if (!fs.existsSync(file)) return createState()
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

// Writes the state as indented JSON so the file stays readable.
export function save(file, state) {
  fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n')
}

// Adds a pending job and returns it. `order` remembers when it was added, to break priority ties.
// `maxAttempts` is how many failures the job may have in all, and `backoffMs` is the first wait
// before a failed job is tried again.
export function add(state, { id, priority = 0, maxAttempts = 3, backoffMs = 1000 }) {
  const job = { id, priority, status: 'pending', order: state.seq++, attempts: 0, maxAttempts, backoffMs }
  state.jobs.push(job)
  return job
}

// A pending job can start once its retry wait, if it has one, is over.
function ready(job, now) {
  return job.status === 'pending' && (job.readyAt === undefined || job.readyAt <= now)
}

// Starts the next job: the ready one with the highest priority, and among equals the one added
// first. A job still waiting out a retry is skipped, so it never holds up a job that is ready.
// Returns the job, or null when nothing is ready.
export function next(state, now) {
  let best = null
  for (const job of state.jobs) {
    if (!ready(job, now)) continue
    if (!best || job.priority > best.priority || (job.priority === best.priority && job.order < best.order)) best = job
  }
  if (!best) return null
  best.status = 'running'
  best.startedAt = now
  return best
}

// Records how a job ended. A failure counts as an attempt. While the job has attempts left it goes
// back to pending with a wait that starts at backoffMs and doubles after each further failure;
// once it has used them all it stays failed.
export function finish(state, id, ok, now) {
  const job = state.jobs.find((j) => j.id === id)
  if (!job) throw new Error(`no job ${id}`)
  if (ok) {
    job.status = 'done'
  } else {
    job.attempts += 1
    if (job.attempts < job.maxAttempts) {
      job.status = 'pending'
      job.readyAt = now + job.backoffMs * 2 ** (job.attempts - 1)
    } else {
      job.status = 'failed'
    }
  }
  job.finishedAt = now
  return job
}
