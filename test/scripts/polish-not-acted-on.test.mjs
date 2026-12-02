// Pins the "Not acted on yet" section of STATIONS.md to the code: fields the code acts on are
// never listed as idle, and fields listed as idle are still read nowhere that acts, so wiring
// one up without moving it in the doc fails here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')
const BT = String.fromCharCode(0x60)
const code = (s) => BT + s + BT

function section(text, heading) {
  const lines = text.split('\n')
  const start = lines.indexOf(heading)
  assert.notEqual(start, -1, 'missing heading: ' + heading)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^## /.test(l))
  return (end === -1 ? rest : rest.slice(0, end)).join('\n')
}

// The section split into the idle list and the acting list.
function parts() {
  const s = section(read('skills/brigade/STATIONS.md'), '## Not acted on yet')
  const at = s.indexOf('\nThese act:\n')
  assert.notEqual(at, -1, 'the section has no "These act:" list')
  return { idle: s.slice(0, at), acting: s.slice(at) }
}

// Fields the code acts on, each with a file and the text in it that does the acting.
const ACTING = [
  ['resources', 'workflows/src/brigade-execute.js', 'res-acquire'],
  ['corrections', 'workflows/src/brigade-execute.js', 'proxyStationConfig(item).corrections'],
  ['knowledge.tag', 'scripts/brigade-config', 'config.knowledge.tag'],
  ['storage.budgetGb', 'scripts/brigade-store', 'storage.budgetGb'],
  ['storage.patterns', 'scripts/brigade-onboard', 'storage.patterns'],
  ['review.lenses', 'scripts/brigade-pr', 'config.review.lenses'],
  ['kinds.compare', 'workflows/src/brigade-execute.js', "compare.mode !== 'champion'"],
  ['review.bar', 'scripts/brigade-validate', 'bar_sha256'],
  ['review.outputsRead', 'workflows/src/brigade-execute.js', "review.outputsRead === 'metadata'"],
]

test('the idle list names no field the code acts on, and the acting list names each', () => {
  const { idle, acting } = parts()
  for (const [field, file, marker] of ACTING) {
    assert.ok(read(file).includes(marker), file + ' no longer holds ' + marker + ': check ' + field)
    assert.ok(!idle.includes(code(field)), field + ' is acted on but listed as not acted on')
    assert.ok(acting.includes(code(field)), field + ' is acted on but missing from the acting list')
  }
  assert.ok(!idle.includes(code('storage') + ' ('), 'storage is listed as idle as a whole')
})

// Fields listed as idle, each with a pattern that would show code reading it.
const IDLE = [
  ['kinds.forbid', /\.forbid\b/],
  ['storage.minFreeGb', /minFreeGb/],
]

// Code that can act on a field: the workflow sources, hook code and scripts, leaving out
// tests and brigade-config, which only checks a field's type.
function codeFiles(dirs) {
  const out = []
  const walk = (rel) => {
    const abs = path.join(root, rel)
    if (statSync(abs).isDirectory()) {
      for (const name of readdirSync(abs)) {
        if (name === 'node_modules' || name === 'tests' || name === 'fixtures') continue
        walk(path.join(rel, name))
      }
    } else if (/\.(m?js|tsx?)$/.test(rel) || rel.startsWith('scripts' + path.sep) && !rel.includes('.')) {
      if (rel !== path.join('scripts', 'brigade-config')) out.push(rel)
    }
  }
  for (const d of dirs) walk(d)
  return out
}

test('every field listed as not acted on is still read nowhere that acts', () => {
  const { idle } = parts()
  for (const [field, pattern, dirs = ['workflows/src', 'hooks', 'scripts']] of IDLE) {
    assert.ok(idle.includes(code(field)), field + ' is missing from the not acted on list')
    const readers = codeFiles(dirs).filter((f) => pattern.test(read(f)))
    assert.deepEqual(readers, [], field + ' is now read by ' + readers.join(', ') + ': move it to the acting list')
  }
})
