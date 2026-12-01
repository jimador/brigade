// Pins for the station docs: rule tags in the packet rules, station floors and triggers,
// the station handoff rules, the code-only labels in the packet template and agents, the
// worktree root wording, and the profile field table in STATIONS.md.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')
const EM_DASH = String.fromCharCode(0x2014)
const BT = String.fromCharCode(0x60)
const code = (s) => BT + s + BT
const escape = (s) => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')

// The lines between one heading and the next heading of the same or higher level.
function section(text, heading) {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l === heading)
  assert.notEqual(start, -1, 'missing heading: ' + heading)
  const level = heading.match(/^#+/)[0].length
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => {
    const m = l.match(/^(#+) /)
    return m && m[1].length <= level
  })
  return (end === -1 ? rest : rest.slice(0, end)).join('\n')
}

const ROADMAP_ID = /\b[EFST]-\d+\b/

test('every P and D rule carries a universal or code tag right after its id', () => {
  const text = read('skills/brigade/DECOMPOSE.md')
  const ids = []
  for (let i = 1; i <= 8; i++) ids.push('P' + i)
  for (let i = 1; i <= 13; i++) ids.push('D' + i)
  for (const id of ids) {
    const tagged = new RegExp('^- \\*\\*' + id + ' \\((universal|code)\\) ' + EM_DASH + ' ', 'm')
    assert.match(text, tagged, id + ' is missing or untagged')
  }
})

test('every haiku bar bullet carries a tag', () => {
  const bar = section(read('skills/brigade/DECOMPOSE.md'), '## The haiku bar')
  const bullets = bar.split('\n').filter((l) => l.startsWith('- '))
  assert.equal(bullets.length, 5)
  for (const b of bullets) assert.match(b, /^- \((universal|code)\) /, b)
})

test('DECOMPOSE says a station adds rules under its own prefix and size bar', () => {
  const text = read('skills/brigade/DECOMPOSE.md')
  assert.ok(text.includes(code('packet.rulePrefix')))
  assert.ok(text.includes(code('packet.sizeBar')))
})

test('TIERS and DECOMPOSE name the station heavy and triggers fields', () => {
  const tiers = section(read('skills/brigade/TIERS.md'), '## Station floors and triggers')
  assert.ok(tiers.includes(code('heavy: true')))
  assert.ok(tiers.includes(code('triggers')))
  const heavy = section(read('skills/brigade/DECOMPOSE.md'), '## Heavy flags')
  assert.ok(heavy.includes(code('heavy: true')))
  assert.match(heavy.replace(/\s+/g, ' '), new RegExp(escape('matches any of its kind' + "'" + 's ' + code('triggers') + ', set ' + code('heavy: true'))))
})

test('HANDOFF section 4 keeps apply human and the gate on every station', () => {
  const s4 = section(read('skills/brigade/HANDOFF.md'), '## 4. Hand off the branch')
  const flat = s4.replace(/\s+/g, ' ')
  assert.match(s4, /^The fleet never runs the apply command/m)
  assert.ok(flat.includes('no station may skip the acceptance pass or the evidence requirement'))
  assert.ok(flat.includes('second checkpoint with no further pause'))
  assert.ok(flat.includes(code('effects: physical')))
  assert.ok(flat.includes(code('handoff.apply')))
})

test('the packet template marks its code-only sections and names the station template', () => {
  const text = read('skills/brigade/templates/work-packet.md')
  for (const h of ['### Contracts you code against', '### Preconditions & hazards', '### Conventions']) {
    assert.ok(text.includes('\n' + h + '\n\n(code)\n'), h)
  }
  assert.ok(text.includes(code('packet.template')))
})

test('cook, heavy cook and inspector label code-only steps', () => {
  for (const f of ['agents/brigade-cook.md', 'agents/brigade-cook-heavy.md', 'agents/brigade-inspector.md']) {
    assert.match(read(f).replace(/\s+/g, ' '), /marked \(code\) apply to code work only/, f)
  }
})

test('the inspector hunt list reads exactly as before', () => {
  const lines = read('agents/brigade-inspector.md').split('\n')
  for (const line of [
    '   - **Correctness** ' + EM_DASH + ' logic bugs, edge cases, off-by-one, broken async, swallowed errors.',
    '   - **Maintainability** ' + EM_DASH + ' dead code, needless complexity, misleading names. Usually',
    '   - **Escalation honesty** ' + EM_DASH + ' a packet step that turned out impossible must come back as',
  ]) {
    assert.ok(lines.includes(line), line)
  }
})

test('STATIONS.md links the packet template and the agents', () => {
  const text = read('skills/brigade/STATIONS.md')
  for (const l of ['templates/work-packet.md', 'agents/brigade-cook.md', 'agents/brigade-cook-heavy.md', 'agents/brigade-inspector.md']) {
    assert.ok(text.includes(l), l)
  }
})

test('no skill or doc says worktrees always live in .brigade/worktrees', () => {
  let out = ''
  try {
    out = execFileSync('grep', ['-rn', '\\.brigade/worktrees', 'skills', 'docs'], { cwd: root, encoding: 'utf8' })
  } catch (e) {
    if (e.status !== 1) throw e
  }
  const bad = out.split('\n').filter((l) => l && !/worktreeRoot|default/.test(l))
  assert.deepEqual(bad, [])
})

// The field names doctor accepts. Taken from brigade-config when it can list them, so the
// table cannot fall behind the checker; this list covers a tree whose config script cannot.
const FALLBACK_FIELDS = [
  'kinds', 'evidence', 'packet', 'handoff', 'resources', 'storage', 'review', 'knowledge',
  'corrections', 'settings', 'overrides', 'stationSettings',
]

function profileFields() {
  try {
    const out = execFileSync(path.join(root, 'scripts/brigade-config'), ['profile-fields'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    })
    const names = out.split('\n').map((l) => l.trim()).filter(Boolean)
    if (names.length) return names
  } catch {}
  return FALLBACK_FIELDS
}

test('every profile field is in the STATIONS.md table with a description', () => {
  const fields = section(read('skills/brigade/STATIONS.md'), '## Profile fields')
  const rows = fields.split('\n').filter((l) => l.startsWith('| ' + BT))
  assert.ok(rows.length > 0)
  for (const r of rows) {
    const cells = r.split('|').map((c) => c.trim())
    assert.ok(cells[2] && cells[2].length > 0, cells[1] + ' has no description')
    assert.doesNotMatch(r, ROADMAP_ID, cells[1] + ' names a roadmap id')
  }
  for (const name of profileFields()) {
    const plain = name.replace(/\[\]/g, '')
    assert.ok(fields.includes(code(plain)), name + ' is not documented')
  }
})

test('STATIONS.md explains station settings and says Brigade declares none', () => {
  const s = section(read('skills/brigade/STATIONS.md'), '## Station settings')
  for (const k of ['settings', 'overrides', 'stationSettings']) assert.ok(s.includes(code(k)), k)
  assert.match(s, /^station, and Brigade itself declares none\./m)
  assert.ok(s.includes(BT.repeat(3) + 'json'))
})

test('the configuration page links STATIONS.md from its station section', () => {
  const s = section(read('docs/configuration.md'), '### Stations')
  assert.ok(s.includes('(../skills/brigade/STATIONS.md)'))
})

test('station docs are reachable and carry no roadmap ids or em dashes', () => {
  assert.ok(read('skills/brigade/SKILL.md').includes('| ' + code('STATIONS.md') + ' |'))
  assert.ok(read('docs/index.md').includes('(stations.md)'))
  const nav = JSON.parse(read('docs/docs.json')).navigation.groups.flatMap((g) => g.pages)
  assert.ok(nav.includes('stations'))
  for (const f of ['skills/brigade/STATIONS.md', 'docs/stations.md']) {
    assert.doesNotMatch(read(f), ROADMAP_ID, f)
    assert.ok(!read(f).includes(EM_DASH), f + ' has an em dash')
  }
})

test('the java and python stations only add to code and verify with their toolchains', () => {
  const java = JSON.parse(read('config/config-java.json'))
  const python = JSON.parse(read('config/config-python.json'))
  for (const [name, s] of [['java', java], ['python', python]]) {
    for (const key of ['station', 'kinds', 'tier', 'models', 'maxParallel']) {
      assert.ok(!(key in s), name + ' must not set ' + key)
    }
    assert.ok(Array.isArray(s.gate) && s.gate.length > 0, name + ' gate')
    assert.ok(s.prompts.cook.append.length > 0, name + ' cook guidance')
    assert.ok(read('config/config-' + name + '.md').startsWith('# '), name + ' guidance file')
  }
  assert.deepEqual(java.gate, ['if [ -x ./mvnw ]; then ./mvnw -B verify; else mvn -B verify; fi'])
  assert.deepEqual(java.evidence.kinds.map((k) => k.id), ['maven', 'surefire', 'checkstyle'])
  assert.deepEqual(python.gate, ['uv run ruff check .', 'uv run ruff format --check .', 'uv run pytest'])
  const match = (s, id, cmd) => s.evidence.kinds.find((k) => k.id === id).patterns.some((p) => new RegExp(p).test(cmd))
  assert.ok(match(java, 'surefire', './mvnw -B verify'))
  assert.ok(match(java, 'surefire', 'mvn -B verify'))
  assert.ok(match(java, 'checkstyle', 'mvn checkstyle:check'))
  assert.ok(match(python, 'pytest', 'uv run pytest'))
  assert.ok(match(python, 'ruff', 'uv run ruff check .'))
  assert.ok(!match(python, 'pytest', 'uv run ruff check .'))
  for (const f of ['config/config-java.md', 'config/config-python.md']) {
    assert.doesNotMatch(read(f), ROADMAP_ID, f)
    assert.ok(!read(f).includes(EM_DASH), f + ' has an em dash')
  }
})

test('STATIONS.md documents per-item stations', () => {
  const s = section(read('skills/brigade/STATIONS.md'), '### Per-item stations')
  assert.ok(s.includes(code('station: java')))
  assert.ok(read('docs/stations.md').includes(code('station: java')))
})
