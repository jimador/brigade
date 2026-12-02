// A station kind can define its agent inline with agentSpec. These tests build throwaway repos
// with a lab station and check what brigade-config makes of it: the prompt path resolves
// against the station file's folder, a good spec passes doctor, and each kind of bad spec
// fails doctor with the key path that is wrong.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CONFIG = path.join(root, 'scripts', 'brigade-config')

const GOOD_SPEC = {
  description: 'Runs one lab experiment packet and reports the measurements.',
  prompt: 'agents/lab-cook.md',
  tools: ['Read', 'Bash', 'Write'],
  model: 'sonnet',
  offered: false,
}

// A fresh git repo whose team station file lab defines one kind. kind overrides the kind's
// fields; promptText is what the prompt file holds, or null for no file at all.
function labRepo(t, { kind = {}, promptText = 'You run one lab experiment.\n' } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-agent-spec-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  spawnSync('git', ['init', '-q'], { cwd: dir })
  const station = { kinds: [{ id: 'experiment', agent: 'brigade:lab-cook', agentSpec: GOOD_SPEC, ...kind }] }
  fs.writeFileSync(path.join(dir, 'brigade.config.json'), JSON.stringify({ station: 'lab' }, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, 'brigade.config-lab.json'), JSON.stringify(station, null, 2) + '\n')
  if (promptText !== null) {
    fs.mkdirSync(path.join(dir, 'agents'))
    fs.writeFileSync(path.join(dir, 'agents', 'lab-cook.md'), promptText)
  }
  return dir
}

// Runs brigade-config against the temp repo only: no personal config, no stray station pick.
function run(dir, args) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('BRIGADE_') || key === 'CLAUDE_PROJECT_DIR' || key === 'CODEX_PROJECT_DIR') delete env[key]
  }
  Object.assign(env, { BRIGADE_PROJECT_DIR: dir, HOME: path.join(dir, 'home'), BRIGADE_HOME: path.join(dir, 'home', '.brigade') })
  return spawnSync(process.execPath, [CONFIG, ...args], { cwd: dir, env, encoding: 'utf8' })
}

// doctor's verdict, with each problem on its own line followed by the file it names.
const doctor = (dir) => {
  const r = run(dir, ['doctor', '--json'])
  let problems
  try {
    problems = JSON.parse(r.stdout).problems
  } catch {
    return { status: r.status, text: r.stdout + r.stderr }
  }
  return { status: r.status, text: problems.map((p) => p.problem + ' (in ' + p.file + ')').join('\n') }
}

test('profile-fields lists agentSpec and each of its fields', () => {
  const r = spawnSync(process.execPath, [CONFIG, 'profile-fields'], { encoding: 'utf8' })
  const names = r.stdout.split('\n')
  for (const name of ['kinds.agentSpec', 'kinds.agentSpec.description', 'kinds.agentSpec.prompt', 'kinds.agentSpec.tools',
    'kinds.agentSpec.disallowedTools', 'kinds.agentSpec.model', 'kinds.agentSpec.effort', 'kinds.agentSpec.offered']) {
    assert.ok(names.includes(name), name)
  }
})

test('resolve --json shows the prompt path made absolute against the station file folder', (t) => {
  const dir = labRepo(t)
  const r = run(dir, ['resolve', '--json'])
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  const kind = out.config.kinds.find((k) => k.id === 'experiment')
  assert.equal(kind.agentSpec.prompt, path.join(dir, 'agents', 'lab-cook.md'))
  assert.equal(kind.agentSpec.offered, false)
  assert.equal(out.valid, true, JSON.stringify(out.problems))
})

test('doctor passes a good agentSpec', (t) => {
  const d = doctor(labRepo(t))
  assert.equal(d.status, 0, d.text)
  assert.doesNotMatch(d.text, /agentSpec/)
})

test('doctor refuses an agent name that is not brigade:<name>', (t) => {
  for (const agent of ['lab-cook', 'brigade:lab cook', 'brigade:' + 'x'.repeat(65), 'acme:lab-cook']) {
    const d = doctor(labRepo(t, { kind: { agent } }))
    assert.notEqual(d.status, 0, agent)
    assert.match(d.text, /kinds\[experiment\]\.agent must be brigade:<name>/, agent)
    assert.match(d.text, /brigade\.config-lab\.json/, agent)
  }
})

test('doctor refuses an agentSpec that would redefine a shipped agent', (t) => {
  const d = doctor(labRepo(t, { kind: { agent: 'brigade:brigade-cook' } }))
  assert.notEqual(d.status, 0)
  assert.match(d.text, /kinds\[experiment\]\.agent "brigade:brigade-cook" is a shipped agent.*brigade\.config-lab\.json/)
})

test('doctor refuses a missing or empty prompt file', (t) => {
  const missing = doctor(labRepo(t, { promptText: null }))
  assert.notEqual(missing.status, 0)
  assert.match(missing.text, /kinds\[experiment\]\.agentSpec\.prompt names a file that does not exist.*brigade\.config-lab\.json/)
  const empty = doctor(labRepo(t, { promptText: '  \n' }))
  assert.notEqual(empty.status, 0)
  assert.match(empty.text, /kinds\[experiment\]\.agentSpec\.prompt names an empty file/)
})

test('doctor refuses an empty or missing description', (t) => {
  const empty = doctor(labRepo(t, { kind: { agentSpec: { ...GOOD_SPEC, description: '' } } }))
  assert.notEqual(empty.status, 0)
  assert.match(empty.text, /kinds\[experiment\]\.agentSpec\.description must be a non-empty string/)
  const { description: _d, ...rest } = GOOD_SPEC
  const missing = doctor(labRepo(t, { kind: { agentSpec: rest } }))
  assert.notEqual(missing.status, 0)
  assert.match(missing.text, /kinds\[experiment\]\.agentSpec\.description is required/)
})

test('doctor refuses a haiku-class model for an inspector agent, and allows it for a cook', (t) => {
  const inspector = doctor(labRepo(t, { kind: { agent: 'brigade:lab-inspector', agentSpec: { ...GOOD_SPEC, model: 'haiku' } } }))
  assert.notEqual(inspector.status, 0)
  assert.match(inspector.text, /kinds\[experiment\]\.agentSpec\.model is a haiku-class model \(haiku\) for a reviewer/)
  const cook = doctor(labRepo(t, { kind: { agentSpec: { ...GOOD_SPEC, model: 'haiku' } } }))
  assert.equal(cook.status, 0, cook.text)
})

test('doctor refuses an unknown agentSpec field and a bad effort', (t) => {
  const d = doctor(labRepo(t, { kind: { agentSpec: { ...GOOD_SPEC, effort: 'huge', color: 'red' } } }))
  assert.notEqual(d.status, 0)
  assert.match(d.text, /kinds\[experiment\]\.agentSpec\.effort must be one of low, medium, high, xhigh, max/)
  assert.match(d.text, /kinds\[experiment\]\.agentSpec\.color is not a known field/)
})
