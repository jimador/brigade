// Hidden tests for putting stuck running jobs back in the queue. Each test checks one rule with fixed times.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as q from '../src/queue.js'

const byId = (state, id) => state.jobs.find((j) => j.id === id)

test('an expired running job is pending again', () => {
  const state = q.createState()
  q.add(state, { id: 'a' })
  q.next(state, 1000)
  q.recover(state, 1600, { leaseMs: 500 })
  const job = byId(state, 'a')
  assert.equal(job.status, 'pending')
  assert.equal('startedAt' in job, false)
})

test('a young running job stays running', () => {
  const state = q.createState()
  q.add(state, { id: 'a' })
  q.next(state, 1000)
  q.recover(state, 1400, { leaseMs: 500 })
  const job = byId(state, 'a')
  assert.equal(job.status, 'running')
  assert.equal(job.startedAt, 1000)
})

test('the return value counts the recovered jobs, using the default lease', () => {
  const state = q.createState()
  q.add(state, { id: 'old' })
  q.add(state, { id: 'young' })
  q.next(state, 0)
  q.next(state, 10000)
  assert.equal(q.recover(state, 31000), 1)
  assert.equal(byId(state, 'old').status, 'pending')
  assert.equal(byId(state, 'young').status, 'running')
})

test('a recovered job is picked before a newer pending job of the same priority', () => {
  const state = q.createState()
  q.add(state, { id: 'early' })
  q.next(state, 1000)
  q.add(state, { id: 'later' })
  q.recover(state, 2000, { leaseMs: 500 })
  const job = q.next(state, 2100)
  assert.equal(job && job.id, 'early')
})

test('done and failed jobs are left untouched', () => {
  const state = q.createState()
  q.add(state, { id: 'good' })
  q.add(state, { id: 'bad' })
  q.next(state, 1000)
  q.next(state, 1000)
  q.finish(state, 'good', true, 1100)
  q.finish(state, 'bad', false, 1100)
  const before = JSON.parse(JSON.stringify(state))
  assert.equal(q.recover(state, 90000, { leaseMs: 500 }), 0)
  assert.deepEqual(state, before)
})

test('a second call at the same time recovers nothing', () => {
  const state = q.createState()
  q.add(state, { id: 'a' })
  q.next(state, 1000)
  assert.equal(q.recover(state, 2000, { leaseMs: 500 }), 1)
  assert.equal(q.recover(state, 2000, { leaseMs: 500 }), 0)
})

test('a job exactly leaseMs old counts as expired', () => {
  const state = q.createState()
  q.add(state, { id: 'a' })
  q.next(state, 1000)
  assert.equal(q.recover(state, 1500, { leaseMs: 500 }), 1)
  assert.equal(byId(state, 'a').status, 'pending')
})
