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
export function add(state, { id, priority = 0 }) {
  const job = { id, priority, status: 'pending', order: state.seq++, attempts: 0 }
  state.jobs.push(job)
  return job
}

// Starts the next job: the pending one with the highest priority, and among equals the one added
// first. Returns it, or null when nothing is pending.
export function next(state, now) {
  let best = null
  for (const job of state.jobs) {
    if (job.status !== 'pending') continue
    if (!best || job.priority > best.priority || (job.priority === best.priority && job.order < best.order)) best = job
  }
  if (!best) return null
  best.status = 'running'
  best.startedAt = now
  return best
}

// Records how a job ended. A failure counts as an attempt and leaves the job failed.
export function finish(state, id, ok, now) {
  const job = state.jobs.find((j) => j.id === id)
  if (!job) throw new Error(`no job ${id}`)
  if (ok) {
    job.status = 'done'
  } else {
    job.attempts += 1
    job.status = 'failed'
  }
  job.finishedAt = now
  return job
}

// Puts back jobs whose worker seems to have died: any running job that started at least leaseMs ago
// is pending again, with its start time cleared and its place in line kept. Younger running jobs
// and finished jobs are left alone. Returns how many jobs it put back.
export function recover(state, now, { leaseMs = 30000 } = {}) {
  let count = 0
  for (const job of state.jobs) {
    if (job.status !== 'running' || now - job.startedAt < leaseMs) continue
    job.status = 'pending'
    delete job.startedAt
    count += 1
  }
  return count
}
