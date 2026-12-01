// Tests for resolvePolicy's per-kind routes in workflows/config.js. One test per guarantee:
//   K1  a repo with no station and the code station resolve exactly as the base commit did,
//       plus an empty kinds map and the busser agent
//   K2  each kind gets its agent, heavy agent, gate and both ladders; a kind with no gate runs
//       the repo gate, and heavy: true sets startHeavy
//   K3  an id-keyed map of kinds reads the same as the list
//   K4  kinds missing an id or an agent, or named like a prototype key, are left out
// Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8')
const resolvePolicy = new Function(SRC + '; return resolvePolicy')()

// resolvePolicy's output on the base commit, before kinds existed, written out by hand.
const GOLDEN = {"two":{"attempts":["brigade:brigade-cook","brigade:brigade-cook","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":4,"planCheck":"triggers","retro":"every-dish","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}},"three":{"attempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":6,"planCheck":"always","retro":"every-dish-intensive+every-10-items","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}},"one":{"attempts":["brigade:brigade-cook","brigade:brigade-cook","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":2,"planCheck":"never","retro":"every-3rd-dish","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}}}

const withNewFields = (base) => ({ ...base, agents: { ...base.agents, busser: 'brigade:brigade-busser' }, kinds: {} })

const STATION = {
  config: {
    station: 'render',
    kinds: [
      { id: 'clip', agent: 'acme:clip-cook', gate: ['clip-check --strict'] },
      { id: 'layout', agent: 'acme:layout-cook', heavyAgent: 'acme:layout-cook-heavy', heavy: true },
    ],
  },
}

test('K1: no station and the code station resolve as the base commit did', () => {
  assert.deepEqual(resolvePolicy('two-star'), withNewFields(GOLDEN.two))
  assert.deepEqual(resolvePolicy('two-star', {}, ['repo-gate']), withNewFields(GOLDEN.two))
  assert.deepEqual(resolvePolicy('three-star', {}), withNewFields(GOLDEN.three))
  // The code station defines no kinds, so it resolves the same as no station at all.
  assert.deepEqual(resolvePolicy('one-star', { config: { station: 'code' } }), withNewFields(GOLDEN.one))
  assert.deepEqual(resolvePolicy('one-star', { config: { station: 'code', kinds: [] } }, ['g']), withNewFields(GOLDEN.one))
})

test('K2: each kind gets its agents, gate and ladders', () => {
  const policy = resolvePolicy('two-star', STATION, ['repo-gate'])
  assert.deepEqual(policy.kinds, {
    clip: {
      agent: 'acme:clip-cook',
      heavyAgent: 'brigade:brigade-cook-heavy',
      gate: ['clip-check --strict'],
      attempts: ['acme:clip-cook', 'acme:clip-cook', 'brigade:brigade-cook-heavy'],
      heavyAttempts: ['brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'],
      startHeavy: false,
    },
    layout: {
      agent: 'acme:layout-cook',
      heavyAgent: 'acme:layout-cook-heavy',
      gate: ['repo-gate'],
      attempts: ['acme:layout-cook', 'acme:layout-cook', 'acme:layout-cook-heavy'],
      heavyAttempts: ['acme:layout-cook-heavy', 'acme:layout-cook-heavy'],
      startHeavy: true,
    },
  })
  // The three-star ladder has only heavy rungs, so a kind climbs its heavy agent there.
  assert.deepEqual(resolvePolicy('three-star', STATION).kinds.clip.attempts, ['brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'])
  // A configured heavy cook is the heavy rung of a kind that names none.
  const swapped = resolvePolicy('two-star', { config: { ...STATION.config, models: { cookHeavy: 'acme:big' } } })
  assert.equal(swapped.kinds.clip.heavyAgent, 'acme:big')
  // The legacy ladders are untouched by the kinds.
  assert.deepEqual(resolvePolicy('two-star', STATION).attempts, GOLDEN.two.attempts)
})

test('K3: a map of kinds keyed by id reads the same as the list', () => {
  const map = { clip: { agent: 'acme:clip-cook', gate: ['clip-check --strict'] }, layout: { agent: 'acme:layout-cook', heavyAgent: 'acme:layout-cook-heavy', heavy: true } }
  assert.deepEqual(resolvePolicy('two-star', { kinds: map }, ['repo-gate']).kinds, resolvePolicy('two-star', STATION, ['repo-gate']).kinds)
})

test('K4: kinds with no id, no agent or a prototype name are left out', () => {
  const policy = resolvePolicy('two-star', { kinds: [{ agent: 'x' }, { id: 'no-agent' }, { id: '__proto__', agent: 'x' }, { id: 'ok', agent: 'x', gate: [] }] }, ['g'])
  assert.deepEqual(Object.keys(policy.kinds), ['ok'])
  // An empty gate list never removes the gate: the kind runs the repo gate.
  assert.deepEqual(policy.kinds.ok.gate, ['g'])
})
