#!/bin/sh
# Builds the starting repo for the queue-on-disk stand-in: a tiny job queue library that keeps
# its state in one JSON file, with tests for what it does today. Run it with an empty folder as
# the working folder. It needs only git and node, and leaves one commit behind.
set -eu

if [ -n "$(ls -A)" ]; then
  echo "build.sh: run me in an empty folder" >&2
  exit 1
fi

mkdir src test

cat >package.json <<'PKG'
{"name":"jobq","type":"module","private":true,"scripts":{"test":"node --test"}}
PKG

cat >src/queue.js <<'SRC'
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
SRC

cat >test/queue.test.js <<'TST'
// Tests for the queue as it stands: picking order, finishing, and the round trip through a file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createState, load, save, add, next, finish } from '../src/queue.js'

test('add makes a pending job with no attempts', () => {
  const state = createState()
  const job = add(state, { id: 'a' })
  const { id, priority, status, order, attempts } = job
  assert.deepEqual({ id, priority, status, order, attempts }, { id: 'a', priority: 0, status: 'pending', order: 0, attempts: 0 })
  assert.equal(state.seq, 1)
})

test('next picks the highest priority first', () => {
  const state = createState()
  add(state, { id: 'low', priority: 1 })
  add(state, { id: 'high', priority: 5 })
  const job = next(state, 100)
  assert.equal(job.id, 'high')
  assert.equal(job.status, 'running')
  assert.equal(job.startedAt, 100)
})

test('next breaks priority ties by the order jobs were added', () => {
  const state = createState()
  add(state, { id: 'first', priority: 2 })
  add(state, { id: 'second', priority: 2 })
  assert.equal(next(state, 100).id, 'first')
  assert.equal(next(state, 200).id, 'second')
})

test('next returns null when nothing is pending', () => {
  const state = createState()
  assert.equal(next(state, 100), null)
  add(state, { id: 'a' })
  next(state, 100)
  assert.equal(next(state, 200), null)
})

test('finish marks a job done or failed', () => {
  const state = createState()
  add(state, { id: 'good' })
  add(state, { id: 'bad' })
  const good = finish(state, 'good', true, 300)
  assert.equal(good.status, 'done')
  assert.equal(good.finishedAt, 300)
  const bad = finish(state, 'bad', false, 400)
  assert.equal(bad.attempts, 1)
  assert.equal(bad.finishedAt, 400)
})

test('save and load round trip the state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobq-'))
  try {
    const file = path.join(dir, 'queue.json')
    assert.deepEqual(load(file), createState())
    const state = createState()
    add(state, { id: 'a', priority: 3 })
    add(state, { id: 'b' })
    next(state, 100)
    save(file, state)
    assert.match(fs.readFileSync(file, 'utf8'), /\n  "jobs"/)
    assert.deepEqual(load(file), state)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
TST

git init -q
git add -A
git -c commit.gpgsign=false -c user.name=alex -c user.email=alex@example.com commit -qm "Start a job queue that keeps its state in a JSON file"
