// Tests for the quality bar and comparison pieces that live in more than one file:
//   Q1  quality.mjs and schemas.mjs agree on the comparison outcomes and the score range, and
//       the verdict return schema carries them
//   Q2  SCHEMAS.md registers quality_bar with the budget brigade-validate enforces
//   Q3  brigade-validate knows the quality_bar type and its required keys
// Run with `node --test test/scripts/*.test.mjs`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as quality from '../../scripts/lib/quality.mjs'
import { COMPARISON_OUTCOMES, COMPARISON_SCORE, SCHEMA_VERDICT_RETURN } from '../../scripts/lib/schemas.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const scratch = []
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }) })

test('Q1 the comparison outcomes and score range have one meaning everywhere', () => {
  assert.deepEqual(quality.OUTCOMES, COMPARISON_OUTCOMES)
  assert.equal(quality.SCORE_MIN, COMPARISON_SCORE.minimum)
  assert.equal(quality.SCORE_MAX, COMPARISON_SCORE.maximum)
  const cmp = SCHEMA_VERDICT_RETURN.properties.comparison
  assert.ok(cmp, 'the verdict return schema has no comparison property')
  assert.ok(!SCHEMA_VERDICT_RETURN.required.includes('comparison'), 'comparison must stay optional')
  assert.deepEqual(cmp.properties.outcome.enum, quality.OUTCOMES)
  for (const side of ['a', 'b']) {
    assert.deepEqual(cmp.properties.scores.items.properties[side], { type: 'integer', minimum: quality.SCORE_MIN, maximum: quality.SCORE_MAX })
  }
})

test('Q2 SCHEMAS.md registers quality_bar with the validator\'s budget', () => {
  const md = fs.readFileSync(path.join(ROOT, 'skills', 'brigade', 'SCHEMAS.md'), 'utf8')
  assert.match(md, /^  - `quality_bar`$/m, 'the Contents list has no quality_bar line')
  const start = md.indexOf('### `quality_bar`')
  assert.ok(start >= 0, 'SCHEMAS.md has no ### `quality_bar` heading')
  const next = md.indexOf('\n### ', start + 1)
  const section = md.slice(start, next < 0 ? md.length : next).replace(/\s+/g, ' ')
  assert.ok(section.includes(`Budget: ≤ ${quality.QUALITY_BAR_BUDGET} lines.`), 'the quality_bar section does not state the budget')
  for (const key of ['version:', 'station:', 'dimensions:', 'references:', 'blockers:', 'metric_gates:']) {
    assert.ok(section.includes(key), `the quality_bar example has no ${key}`)
  }
})

test('Q3 brigade-validate reports a quality bar missing a required key', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-bar-'))
  scratch.push(dir)
  const bar = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'quality-bar', 'bar.md'), 'utf8')
  // Without its station line and gates the bar needs no station config at all.
  const noGates = bar.replace(/^station: .*\n/m, '').replace(/^metric_gates:\n(  - .*\n)+/m, 'metric_gates: []\n')
  assert.notEqual(noGates, bar)
  fs.writeFileSync(path.join(dir, 'ok.md'), noGates)
  fs.writeFileSync(path.join(dir, 'missing.md'), noGates.replace('metric_gates: []\n', ''))
  const run = (name) => {
    const env = { ...process.env, BRIGADE_HOME: dir, BRIGADE_PROJECT_DIR: dir }
    for (const k of ['BRIGADE_STATION', 'BRIGADE_USER_STATION', 'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-validate'), path.join(dir, name), '--json'], { encoding: 'utf8', env, cwd: dir })
    return JSON.parse(r.stdout).results[0]
  }
  const ok = run('ok.md')
  assert.equal(ok.doc, 'quality_bar')
  assert.deepEqual(ok.problems, [])
  const missing = run('missing.md')
  assert.ok(missing.problems.includes('missing quality_bar key: metric_gates'), JSON.stringify(missing.problems))
})
