// Hidden tests for retries with a growing wait. Each test checks one rule with fixed times.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as q from '../src/queue.js'

const byId = (state, id) => state.jobs.find((j) => j.id === id)

test('a job that fails once is pending again with one attempt', () => {
  const state = q.createState()
  q.add(state, { id: 'a', backoffMs: 250 })
  q.next(state, 1000)
  q.finish(state, 'a', false, 1100)
  const job = byId(state, 'a')
  assert.equal(job.status, 'pending')
  assert.equal(job.attempts, 1)
})

test('with the default limit a job is failed after its third failure', () => {
  const state = q.createState()
  q.add(state, { id: 'a' })
  q.finish(state, 'a', false, 1000)
  assert.equal(byId(state, 'a').status, 'pending')
  q.finish(state, 'a', false, 5000)
  assert.equal(byId(state, 'a').status, 'pending')
  q.finish(state, 'a', false, 9000)
  assert.equal(byId(state, 'a').status, 'failed')
  assert.equal(byId(state, 'a').attempts, 3)
})

test('maxAttempts 1 makes the first failure final', () => {
  const state = q.createState()
  q.add(state, { id: 'a', maxAttempts: 1, backoffMs: 250 })
  q.next(state, 1000)
  q.finish(state, 'a', false, 1100)
  assert.equal(byId(state, 'a').status, 'failed')
  assert.equal(byId(state, 'a').attempts, 1)
  assert.equal(q.next(state, 99999), null)
})

test('a failed job is not picked before its wait ends and is picked exactly when it ends', () => {
  const state = q.createState()
  q.add(state, { id: 'a', backoffMs: 250 })
  q.next(state, 1000)
  q.finish(state, 'a', false, 1100)
  assert.equal(byId(state, 'a').readyAt, 1350)
  assert.equal(q.next(state, 1349), null)
  const job = q.next(state, 1350)
  assert.equal(job && job.id, 'a')
})

test('the second wait is twice the first', () => {
  const state = q.createState()
  q.add(state, { id: 'a', maxAttempts: 5, backoffMs: 250 })
  q.finish(state, 'a', false, 1000)
  const first = byId(state, 'a').readyAt - 1000
  q.finish(state, 'a', false, 2000)
  const second = byId(state, 'a').readyAt - 2000
  assert.equal(first, 250)
  assert.equal(second, 500)
})

test('a waiting high-priority job does not block a ready lower-priority job', () => {
  const state = q.createState()
  q.add(state, { id: 'high', priority: 5, backoffMs: 250 })
  q.add(state, { id: 'low', priority: 1 })
  q.next(state, 1000)
  q.finish(state, 'high', false, 1000)
  const job = q.next(state, 1100)
  assert.equal(job && job.id, 'low')
})

test('once its wait is over the high-priority job is picked first again', () => {
  const state = q.createState()
  q.add(state, { id: 'high', priority: 5, backoffMs: 250 })
  q.add(state, { id: 'low', priority: 1 })
  q.next(state, 1000)
  q.finish(state, 'high', false, 1000)
  const job = q.next(state, 1300)
  assert.equal(job && job.id, 'high')
})

test('the retry fields survive save and load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobq-hidden-'))
  try {
    const file = path.join(dir, 'queue.json')
    const state = q.createState()
    q.add(state, { id: 'a', maxAttempts: 4, backoffMs: 250 })
    q.finish(state, 'a', false, 1000)
    q.save(file, state)
    const loaded = q.load(file)
    const job = byId(loaded, 'a')
    assert.equal(job.status, 'pending')
    assert.equal(job.attempts, 1)
    assert.equal(job.maxAttempts, 4)
    assert.equal(job.backoffMs, 250)
    assert.equal(job.readyAt, 1250)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
