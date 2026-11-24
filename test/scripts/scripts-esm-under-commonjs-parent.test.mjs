// The helper scripts are ES modules with no file extension. Node decides how to load such a
// file from the nearest package.json, so an installed copy that sits under a folder whose
// package.json says "type": "commonjs" (a home folder can have one) used to load as CommonJS
// and never run. scripts/package.json pins them to ES modules. This test copies the scripts
// under such a parent and checks they still work. Run with `node --test test/scripts/*.test.mjs`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const VERDICT = [
  '---', 'doc: verdict', 'schema: 1', 'dish: dish', 'item: a', 'role: inspector', 'model: claude-sonnet-5-5',
  'created: 2026-01-01T00:00:00Z', 'verdict: PASS', 'attempt_reviewed: 1', 'reran_gate: true',
  'findings: []', 'trivial_only: false', '---', '', '## Verdict', 'PASS', '', '## Findings', 'None.', '',
  '## Evidence check', 'Re-ran the gate: 3 passed.', '',
].join('\n')

// A plugin copy at <tmp>/cache/brigade/<version>/, under a parent package.json that says commonjs.
function installUnderCommonjsParent() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-cjs-'))
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}\n')
  const copy = path.join(dir, 'cache', 'brigade', '9.9.9')
  fs.mkdirSync(copy, { recursive: true })
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(copy, 'scripts'), { recursive: true })
  fs.cpSync(path.join(ROOT, 'skills'), path.join(copy, 'skills'), { recursive: true })
  const verdict = path.join(dir, 'a-verdict.md')
  fs.writeFileSync(verdict, VERDICT)
  return { dir, scripts: path.join(copy, 'scripts'), verdict }
}

test('scripts/package.json pins the helper scripts to ES modules', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'package.json'), 'utf8'))
  assert.equal(pkg.type, 'module')
})

test('brigade-validate under a CommonJS parent prints its ok line for a valid verdict', () => {
  const { dir, scripts, verdict } = installUnderCommonjsParent()
  const r = spawnSync(process.execPath, [path.join(scripts, 'brigade-validate'), verdict], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^ok\s+\S*a-verdict\.md \(verdict\)$/m, `stdout: ${r.stdout}\nstderr: ${r.stderr}`)
  const json = spawnSync(process.execPath, [path.join(scripts, 'brigade-validate'), '--json', verdict], { cwd: dir, encoding: 'utf8' })
  assert.equal(JSON.parse(json.stdout).ok, true)
})

test('every extensionless node script loads under a CommonJS parent', () => {
  const { dir, scripts } = installUnderCommonjsParent()
  for (const name of fs.readdirSync(scripts)) {
    const file = path.join(scripts, name)
    if (!fs.statSync(file).isFile() || path.extname(name)) continue
    if (!fs.readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node')) continue
    const r = spawnSync(process.execPath, ['--check', file], { cwd: dir, encoding: 'utf8' })
    assert.equal(r.status, 0, `${name}: ${r.stderr}`)
  }
})
