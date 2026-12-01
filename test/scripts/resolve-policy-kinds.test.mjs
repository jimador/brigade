// Tests for resolvePolicy's per-kind routes in workflows/config.js. One test per guarantee:
//   K1  a repo with no station and the code station resolve exactly as the base commit did,
//       plus an empty kinds map and the busser agent
//   K2  each kind gets its agent, heavy agent, gate and both ladders; a kind with no gate runs
//       the repo gate, and heavy: true sets startHeavy
//   K3  the code station's kinds (cook null, heavy false) each take exactly the tier ladder
//   K4  turned-off kinds, kinds with no id and prototype names get no route
//   K5  a station ladder replaces the tier ladder; null keeps it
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
    kinds: {
      clip: { enabled: true, cook: 'acme:clip-cook', heavy: false, gate: ['clip-check --strict'] },
      layout: { enabled: true, cook: 'acme:layout-cook', heavyAgent: 'acme:layout-cook-heavy', heavy: true },
      feature: { enabled: false },
    },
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
  // An id-keyed list reads the same as the map.
  const list = Object.entries(STATION.config.kinds).map(([id, k]) => ({ id, ...k }))
  assert.deepEqual(resolvePolicy('two-star', { kinds: list }, ['repo-gate']).kinds, resolvePolicy('two-star', STATION, ['repo-gate']).kinds)
  // A configured heavy cook is the heavy rung of a kind that names none.
  const swapped = resolvePolicy('two-star', { config: { ...STATION.config, models: { cookHeavy: 'acme:big' } } })
  assert.equal(swapped.kinds.clip.heavyAgent, 'acme:big')
  // The legacy ladders are untouched by the kinds.
  assert.deepEqual(resolvePolicy('two-star', STATION).attempts, GOLDEN.two.attempts)
})

// The code station's kinds as the plugin defaults write them: every one on, no cook of its own.
const CODE_KINDS = Object.fromEntries(['feature', 'bug', 'chore', 'docs', 'research', 'contract']
  .map((id) => [id, { enabled: true, cook: null, heavy: false, packet: 'work', evidence: [] }]))

test('K3: each code station kind takes exactly the tier ladder and the repo gate', () => {
  for (const tier of ['one-star', 'two-star', 'three-star']) {
    const policy = resolvePolicy(tier, { config: { station: 'code', kinds: CODE_KINDS, ladder: null } }, ['repo-gate'])
    const legacy = resolvePolicy(tier, {}, ['repo-gate'])
    assert.deepEqual(Object.keys(policy.kinds), Object.keys(CODE_KINDS))
    for (const id of Object.keys(CODE_KINDS)) {
      assert.deepEqual(policy.kinds[id], {
        agent: 'brigade:brigade-cook', heavyAgent: 'brigade:brigade-cook-heavy', gate: ['repo-gate'],
        attempts: legacy.attempts, heavyAttempts: legacy.heavyAttempts, startHeavy: false,
      })
    }
    // Apart from the kinds map, the policy is the one a repo with no station gets.
    assert.deepEqual({ ...policy, kinds: {} }, legacy)
  }
  // A configured cook and retry cook flow into the code kinds just as into the tier ladder.
  const models = { cook: 'acme:cheap', cookRetry: 'acme:retry' }
  const policy = resolvePolicy('two-star', { config: { kinds: CODE_KINDS, models } })
  assert.deepEqual(policy.kinds.bug.attempts, policy.attempts)
  assert.deepEqual(policy.attempts, ['acme:cheap', 'acme:retry', 'brigade:brigade-cook-heavy'])
})

test('K4: turned-off kinds, kinds with no id and prototype names get no route', () => {
  const policy = resolvePolicy('two-star', { kinds: [{ cook: 'x' }, { id: 'off', enabled: false }, { id: '__proto__', cook: 'x' }, { id: 'ok', cook: 'x', gate: [] }] }, ['g'])
  assert.deepEqual(Object.keys(policy.kinds), ['ok'])
  // An empty gate list never removes the gate: the kind runs the repo gate.
  assert.deepEqual(policy.kinds.ok.gate, ['g'])
  assert.ok(!('feature' in resolvePolicy('two-star', STATION).kinds))
})

test('K5: a station ladder replaces the tier ladder, rung for rung', () => {
  const ladder = ['brigade:brigade-cook', 'brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy']
  const policy = resolvePolicy('two-star', { config: { ...STATION.config, ladder } })
  assert.deepEqual(policy.attempts, ladder)
  assert.deepEqual(policy.kinds.clip.attempts, ['acme:clip-cook', 'brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'])
  // null keeps the tier's ladder.
  assert.deepEqual(resolvePolicy('two-star', { config: { ladder: null } }).attempts, GOLDEN.two.attempts)
})
