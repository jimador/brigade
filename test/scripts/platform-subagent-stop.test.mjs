// Station agents, shipped as files or registered inline by the hooks module, are named
// brigade:<station>-<role>. Their stop goes through the same artifact check as the shipped fleet's,
// so the SubagentStop matcher has to take them, and still leave the analyst and design agents out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const matcher = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks.SubagentStop[0].matcher

// Read both ways a matcher might be applied: the whole name, or anywhere in it.
const whole = (name) => new RegExp('^(?:' + matcher + ')$').test(name)
const anywhere = (name) => new RegExp(matcher).test(name)

test('station agents reach the stop check', () => {
  for (const name of ['brigade:media-cook', 'brigade:media-critic', 'brigade:lights-inspector', 'brigade:plan_docs-scout', 'brigade:brigade-media-cook']) {
    assert.ok(whole(name), name)
  }
})

test('the shipped fleet still does, and the analyst and design agents still do not', () => {
  for (const name of ['brigade:brigade-busser', 'brigade:brigade-cook', 'brigade:brigade-cook-heavy', 'brigade:brigade-inspector', 'brigade:brigade-scout']) {
    assert.ok(whole(name), name)
  }
  for (const name of ['brigade:brigade-analyst', 'brigade:brigade-design', 'brigade:brigade-designer', 'brigade:media-runner', 'Explore', 'other:media-cook']) {
    assert.ok(!whole(name), name)
    assert.ok(!anywhere(name) || name === 'brigade:brigade-designer', name)
  }
})
