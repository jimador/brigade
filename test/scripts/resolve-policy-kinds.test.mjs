// Tests for resolvePolicy's per-kind routes in workflows/config.js. One test per guarantee:
//   K1  a repo with no station and the code station resolve exactly as the base commit did,
//       plus an empty kinds map and the busser agent
//   K2  each kind gets its agent, heavy agent, gate and both ladders; a kind with no gate has
//       gate null so execute falls back, and heavy: true sets startHeavy
//   K3  the code station's kinds (no agent, heavy false) each take exactly the tier ladder
//   K4  turned-off kinds, kinds with no id and prototype names get no route
//   K5  a kind's own ladder replaces the tier ladder for that kind only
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
const GOLDEN = {"two":{"attempts":["brigade:brigade-cook","brigade:brigade-cook","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":4,"planCheck":"triggers","retro":"every-dish","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}},"three":{"attempts":["brigade:brigade-cook","brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":6,"planCheck":"always","retro":"every-dish-intensive+every-10-items","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}},"one":{"attempts":["brigade:brigade-cook","brigade:brigade-cook","brigade:brigade-cook-heavy"],"heavyAttempts":["brigade:brigade-cook-heavy","brigade:brigade-cook-heavy"],"scoutCap":2,"planCheck":"never","retro":"every-3rd-dish","maxParallel":4,"circuitBreaker":{"maxLadderExhausts":2,"maxTotalFails":4},"workingMemory":true,"stewardModel":"sonnet","agents":{"scout":"brigade:brigade-scout","inspector":"brigade:brigade-inspector","analyst":"brigade:brigade-analyst","design":"brigade:brigade-design","steward":"general-purpose"}}}

const withNewFields = (base) => ({ ...base, agents: { ...base.agents, busser: 'brigade:brigade-busser' }, kinds: {} })

const STATION = {
  config: {
    station: 'render',
    kinds: [
      { id: 'clip', enabled: true, agent: 'acme:clip-cook', heavy: false, gate: ['clip-check --strict'] },
      { id: 'layout', enabled: true, agent: 'acme:layout-cook', heavyAgent: 'acme:layout-cook-heavy', heavy: true },
      { id: 'feature', enabled: false },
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
      gate: null,
      attempts: ['acme:layout-cook', 'acme:layout-cook', 'acme:layout-cook-heavy'],
      heavyAttempts: ['acme:layout-cook-heavy', 'acme:layout-cook-heavy'],
      startHeavy: true,
    },
  })
  // Three-star cooks once on the kind's agent, then climbs its heavy agent.
  assert.deepEqual(resolvePolicy('three-star', STATION).kinds.clip.attempts, ['acme:clip-cook', 'brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'])
  const heavyFirst = resolvePolicy('three-star', { config: { ...STATION.config, policy: { heavyFirst: true } } })
  assert.deepEqual(heavyFirst.attempts, ['brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'])
  assert.deepEqual(heavyFirst.kinds.clip.attempts, ['brigade:brigade-cook-heavy', 'brigade:brigade-cook-heavy'])
  // Kinds are a list keyed by id; a map is not read.
  assert.deepEqual(resolvePolicy('two-star', { kinds: { clip: { agent: 'x' } } }).kinds, {})
  // A configured heavy cook is the heavy rung of a kind that names none.
  const swapped = resolvePolicy('two-star', { config: { ...STATION.config, models: { cookHeavy: 'acme:big' } } })
  assert.equal(swapped.kinds.clip.heavyAgent, 'acme:big')
  // The legacy ladders are untouched by the kinds.
  assert.deepEqual(resolvePolicy('two-star', STATION).attempts, GOLDEN.two.attempts)
})

// The code station's kinds as the plugin defaults write them: every one on, no cook of its own.
const CODE_KINDS = ['feature', 'bug', 'chore', 'docs', 'research', 'contract'].map((id) => ({ id, enabled: true, heavy: false }))
const CODE_IDS = CODE_KINDS.map((k) => k.id)

test('K3: each code station kind takes exactly the tier ladder and the repo gate', () => {
  for (const tier of ['one-star', 'two-star', 'three-star']) {
    const policy = resolvePolicy(tier, { config: { station: 'code', kinds: CODE_KINDS } })
    const legacy = resolvePolicy(tier, {})
    assert.deepEqual(Object.keys(policy.kinds), CODE_IDS)
    for (const id of CODE_IDS) {
      assert.deepEqual(policy.kinds[id], {
        agent: 'brigade:brigade-cook', heavyAgent: 'brigade:brigade-cook-heavy', gate: null,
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
  const policy = resolvePolicy('two-star', { kinds: [{ agent: 'x' }, { id: 'off', enabled: false }, { id: '__proto__', agent: 'x' }, { id: 'ok', agent: 'x', gate: [] }] })
  assert.deepEqual(Object.keys(policy.kinds), ['ok'])
  // An empty gate list is no gate of its own, so execute falls back to the station's gate.
  assert.equal(policy.kinds.ok.gate, null)
  assert.ok(!('feature' in resolvePolicy('two-star', STATION).kinds))
})

test('K5: a kind ladder replaces the tier ladder for that kind only', () => {
  const ladder = ['acme:clip-cook', 'acme:clip-cook-heavy']
  const policy = resolvePolicy('two-star', { config: { kinds: [{ id: 'clip', agent: 'acme:clip-cook', ladder }, { id: 'plain', agent: 'acme:plain' }] } })
  assert.deepEqual(policy.kinds.clip.attempts, ladder)
  assert.deepEqual(policy.kinds.plain.attempts, ['acme:plain', 'acme:plain', 'brigade:brigade-cook-heavy'])
  assert.deepEqual(policy.attempts, GOLDEN.two.attempts)
})
