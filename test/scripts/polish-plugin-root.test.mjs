// Station commands name the plugin's own scripts as "${CLAUDE_PLUGIN_ROOT}/scripts/...", and the
// variable is often unset in a workflow agent's shell or a subagent's Bash. These tests check that
// every place that runs a station command, or hands one to an agent, fills in the real plugin
// folder first, and leaves a command that does not name the variable exactly as written.
//   W1  a compare.command judge reaches the steward with the plugin folder, CLAUDE_PLUGIN_ROOT unset
//   W2  so does the compare.fallback.command judge after a missing label
//   W3  a judge command without the variable is byte-identical; with no validator the folder is
//       unknown and the shipped command is left to the shell as before
//   W4  a station kind's gate is filled in; a dish with no station keeps its gate as written
//   W5  a proxy's correction commands are filled in, and it is told the plugin folder for the
//       recipe's metric commands only when the kind's commands name the variable
//   N1  the node helper replaces both spellings, skips escaped and longer names, and refuses a
//       folder the shell would read as more than text; the workflow helper agrees with it
//   N2  brigade-media-check runs an adapter command written with the variable, with it unset
//   N3  brigade-media-check judge runs a local judge command written with the variable
//   N4  brigade-rehearse probes a station kind's verify command written with the variable
// Run with node --test test/scripts/polish-plugin-root.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expandPluginRoot } from '../../scripts/lib/plugin-root.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = fs.readFileSync(path.join(ROOT, 'workflows', 'brigade-execute.js'), 'utf8').replace('export const meta', 'const meta')
const CONFIG = fs.readFileSync(path.join(ROOT, 'workflows', 'config.js'), 'utf8')
// The workflow copy of the helper, or null when config.js has none.
const workflowExpand = (() => {
  try {
    return new Function('log', CONFIG + '; return expandPluginRoot')(() => {})
  } catch {
    return null
  }
})()

const VAR = '$' + '{CLAUDE_PLUGIN_ROOT}'
const PLUGIN = '/path/to/plugin'
const VALIDATOR = PLUGIN + '/scripts/brigade-validate'

// The judge command the media station ships, read from its config so the test follows it.
const MEDIA = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config-media.json'), 'utf8'))
const SHIPPED_JUDGE = MEDIA.overrides
  .flatMap((o) => o.set.kinds || [])
  .map((k) => k.compare && k.compare.command)
  .find((c) => typeof c === 'string')
const FILLED_JUDGE = '"' + PLUGIN + '/scripts/brigade-media-check" judge'

// Runs execute with a stub agent and CLAUDE_PLUGIN_ROOT removed from the environment.
async function execute(args, answers = {}) {
  const saved = process.env.CLAUDE_PLUGIN_ROOT
  delete process.env.CLAUDE_PLUGIN_ROOT
  try {
    const calls = []
    const agent = async (prompt, opts) => {
      calls.push({ label: opts.label, prompt })
      for (const prefix of Object.keys(answers)) if (opts.label.startsWith(prefix)) return answers[prefix]
      const label = opts.label
      if (label.startsWith('steward-create:')) return { ok: true, detail: 'created' }
      if (label.startsWith('steward-land:')) return { ok: true, detail: 'landed', landedRange: 'a..b', reconstructed: [] }
      if (label.startsWith('cook:')) return { status: 'done', attempt: 1, branch: 'wip/d/a', reportPath: '/r.md', filesChanged: [], summary: 's' }
      if (label.startsWith('commit:')) return { ok: true, detail: 'nothing to commit' }
      if (label.startsWith('inspect:')) return { verdict: 'PASS', verdictPath: '/v.md', trivialOnly: false, findings: [] }
      if (label.startsWith('probe:')) return { exists: true, valid: true, detail: 'ok' }
      if (label.startsWith('champion-prepare:')) return { ok: true, gates: 'pass', gateDetail: 'ok', champion: 'old', pairing: '/p.json', pairs: [{ pair_id: 'q1', a_pack: '/packs/q1-A', b_pack: '/packs/q1-B' }], missingLabel: null, detail: 'sealed' }
      if (label.startsWith('judge-command:')) return { exitCode: 0, valid: true, outcome: 'WIN', detail: 'ok' }
      if (label.startsWith('compare:')) return { verdict: 'PASS', verdictPath: '/c.md', trivialOnly: false, findings: [], comparison: { a: 'A', b: 'B', scores: [], blockers: [], outcome: 'WIN' } }
      if (label.startsWith('champion-promote:')) return { ok: true, outcome: 'WIN', champion: 'new', previous: 'old', detail: 'promoted' }
      if (label.startsWith('proxy-launch:')) return { status: 'running', runDir: 'x', detail: 'started' }
      throw new Error('unexpected agent call ' + label)
    }
    const all = {
      dishDir: '/path/to/repo/.brigade/dishes/dish', repoRoot: '/path/to/repo', now: '2026-01-01T00:00:00Z', tier: 'two-star',
      deliverySlug: 'd', deliveryBranch: 'feat/d', gate: ['repo-gate'], maxParallel: 1, promptOverrides: {},
      ...args,
    }
    const fn = new Function('args', 'phase', 'log', 'agent', 'parallel', 'pipeline', 'workflow', SRC)
    const ledger = await fn(all, () => {}, () => {}, agent, async (t) => Promise.all(t.map((f) => f())), undefined, undefined)
    return { ledger, calls }
  } finally {
    if (saved !== undefined) process.env.CLAUDE_PLUGIN_ROOT = saved
  }
}

const champion = { target: 'look', bar: '/bars/acme.md', challenger: 'new', challengerPack: '/out/new', metrics: '/out/new/proxy.md', seed: 1 }
const compareStation = (compare, extra = {}) => ({
  station: 'media',
  overrides: { config: { station: 'media', kinds: [{ id: 'clip', enabled: true, agent: 'acme:clip-cook', compare, ...extra }], review: { lenses: [{ id: 'look', title: 'Look', lens: 'How it looks' }] } } },
  items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'clip', champion }],
})

const judgeLines = (calls) => calls.filter((c) => c.label.startsWith('judge-command:'))
  .map((c) => c.prompt.split('\n').find((l) => l.includes(' --bar ')).trim())

test('W1: a compare.command judge reaches the steward with the plugin folder in place of the variable', async () => {
  assert.ok(SHIPPED_JUDGE.includes(VAR), 'the media station still writes its judge with the variable')
  const { calls, ledger } = await execute({ validator: VALIDATOR, ...compareStation({ mode: 'champion', command: SHIPPED_JUDGE }) })
  const lines = judgeLines(calls)
  assert.equal(lines.length, 1)
  assert.ok(lines[0].startsWith(FILLED_JUDGE + ' --bar '), lines[0])
  assert.ok(!lines[0].includes('CLAUDE_PLUGIN_ROOT'), lines[0])
  assert.equal(ledger.items[0].status, 'done')
})

test('W2: the compare.fallback.command judge gets the plugin folder too', async () => {
  const compare = { mode: 'champion', agent: 'brigade:brigade-media-critic', requireLabels: ['people-free'], fallback: { command: SHIPPED_JUDGE } }
  const prepared = { ok: true, gates: 'pass', gateDetail: 'ok', champion: 'old', pairing: '/p.json', pairs: [{ pair_id: 'q1', a_pack: '/packs/q1-A', b_pack: '/packs/q1-B' }], missingLabel: 'people-free', detail: 'sealed' }
  const { calls } = await execute({ validator: VALIDATOR, ...compareStation(compare) }, { 'champion-prepare:': prepared })
  assert.ok(!calls.some((c) => c.label.startsWith('compare:')), 'the agent judge is skipped for a missing label')
  const lines = judgeLines(calls)
  assert.equal(lines.length, 1)
  assert.ok(lines[0].startsWith(FILLED_JUDGE + ' --bar '), lines[0])
})

test('W3: a judge without the variable reads as written; with no validator the variable is left to the shell', async () => {
  const plain = await execute({ validator: VALIDATOR, ...compareStation({ mode: 'champion', command: 'acme-judge  --strict' }) })
  assert.ok(judgeLines(plain.calls)[0].startsWith('acme-judge  --strict --bar '))
  const unknown = await execute(compareStation({ mode: 'champion', command: SHIPPED_JUDGE }))
  assert.ok(judgeLines(unknown.calls)[0].startsWith(SHIPPED_JUDGE + ' --bar '))
})

test('W4: a station kind gate is filled in, and a dish with no station keeps its gate as written', async () => {
  const gate = ['"' + VAR + '/scripts/brigade-media-check" metrics']
  const station = await execute({
    validator: VALIDATOR, station: 'media', gate: ['repo-gate'],
    overrides: { config: { station: 'media', kinds: [{ id: 'plate', enabled: true, agent: 'acme:plate-cook', gate }] } },
    items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P', kind: 'plate' }],
  })
  const cook = station.calls.find((c) => c.label.startsWith('cook:')).prompt
  assert.ok(cook.includes('  "' + PLUGIN + '/scripts/brigade-media-check" metrics\n'), cook)
  assert.ok(cook.includes('Plugin root: ' + PLUGIN + '\n'), 'the cook is told the plugin folder')
  const inspect = station.calls.find((c) => c.label.startsWith('inspect:')).prompt
  assert.ok(inspect.includes('  "' + PLUGIN + '/scripts/brigade-media-check" metrics\n'))

  const bare = await execute({ validator: VALIDATOR, gate, items: [{ slug: 'a', status: 'todo', dependsOn: [], heavy: false, packet: 'P ' + VAR }] })
  const bareCook = bare.calls.find((c) => c.label.startsWith('cook:')).prompt
  assert.ok(bareCook.includes('  ' + gate[0] + '\n'), 'a dish with no station keeps its gate exactly')
  assert.ok(!bareCook.includes('Plugin root:'))
})

test('W5: a proxy gets filled-in corrections, and the plugin folder only when its kind names the variable', async () => {
  const proxyArgs = (metricCommand) => ({
    validator: VALIDATOR, station: 'media',
    overrides: { config: {
      station: 'media',
      kinds: [{ id: 'render', agent: 'brigade:brigade-proxy', heavyAgent: 'brigade:brigade-proxy-heavy', metrics: [{ name: 'm', command: metricCommand, threshold: 0 }] }],
      corrections: [{ name: 'sync-offset', command: '"' + VAR + '/scripts/brigade-media-check" sync-offset {clip}', bounds: { maxMs: 120 } }],
    } },
    items: [{ slug: 'clip', status: 'todo', dependsOn: [], heavy: false, kind: 'render', packet: 'Render it.', recipe: '/path/to/repo/r.md', recipe_sha256: 'a'.repeat(64) }],
  })
  const named = (await execute(proxyArgs('"' + VAR + '/scripts/brigade-media-check" qa {clip}'))).calls[0].prompt
  assert.ok(named.includes('  sync-offset: "' + PLUGIN + '/scripts/brigade-media-check" sync-offset {clip} (bounds'), named)
  assert.ok(named.includes('Plugin root: ' + PLUGIN + '\n'), named)
  const plain = (await execute(proxyArgs('acme-measure {clip}'))).calls[0].prompt
  assert.ok(plain.includes('  sync-offset: "' + PLUGIN + '/scripts/brigade-media-check" sync-offset {clip} (bounds'))
  assert.ok(!plain.includes('Plugin root:'), 'a kind that never names the variable gets no note')
})

test('N1: the helpers replace both spellings and leave everything else alone', () => {
  const cases = [
    ['"' + VAR + '/scripts/x" judge', '/p', '"/p/scripts/x" judge'],
    ['$CLAUDE_PLUGIN_ROOT/scripts/x', '/p/', '/p/scripts/x'],
    ['$CLAUDE_PLUGIN_ROOTS/x \\$CLAUDE_PLUGIN_ROOT', '/p', '$CLAUDE_PLUGIN_ROOTS/x \\$CLAUDE_PLUGIN_ROOT'],
    ['acme-check --strict', '/p', 'acme-check --strict'],
    [VAR + '/x', '/a b/plugin', '/a b/plugin/x'],
    [VAR + '/x', '/a$b', VAR + '/x'],
    [VAR + '/x', "/it's", VAR + '/x'],
    [VAR + '/x', 'relative/p', VAR + '/x'],
    [VAR + '/x', null, VAR + '/x'],
  ]
  assert.equal(typeof workflowExpand, 'function', 'workflows/config.js defines expandPluginRoot')
  for (const [command, root, want] of cases) {
    assert.equal(expandPluginRoot(command, root), want, command + ' with ' + root)
    assert.equal(workflowExpand(command, root), want, 'workflow: ' + command + ' with ' + root)
  }
  assert.equal(expandPluginRoot(VAR + '/x'), ROOT + '/x', 'by default the folder is the one this script sits in')
})

// A copy of the scripts folder inside a throwaway plugin folder, with a bin/ for stub programs.
function pluginCopy() {
  const plugin = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-plugin-root-'))
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(plugin, 'scripts'), { recursive: true })
  fs.mkdirSync(path.join(plugin, 'bin'))
  return fs.realpathSync(plugin)
}
function stub(plugin, name, body) {
  const file = path.join(plugin, 'bin', name)
  fs.writeFileSync(file, '#!/bin/sh\n' + body + '\n')
  fs.chmodSync(file, 0o755)
}
function envWithout(extra) {
  const env = { ...process.env, ...extra }
  delete env.CLAUDE_PLUGIN_ROOT
  return env
}

test('N2: an adapter command written with the variable runs with CLAUDE_PLUGIN_ROOT unset', () => {
  const plugin = pluginCopy()
  try {
    stub(plugin, 'stub-sync', 'echo "AV offset: 3"; echo "Confidence: 7.5"')
    const clip = path.join(plugin, 'clip.txt')
    fs.writeFileSync(clip, 'not a video')
    const r = spawnSync(process.execPath, [path.join(plugin, 'scripts', 'brigade-media-check'), 'syncnet', clip], {
      encoding: 'utf8', env: envWithout({ BRIGADE_MEDIA_SYNCNET_CMD: '"' + VAR + '/bin/stub-sync" --quiet' }),
    })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    const lines = r.stdout.trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines.find((l) => l.name === 'sync_confidence').value, 7.5)
  } finally {
    fs.rmSync(plugin, { recursive: true, force: true })
  }
})

test('N3: a local judge command written with the variable runs with CLAUDE_PLUGIN_ROOT unset', () => {
  const plugin = pluginCopy()
  try {
    const answer = { outcome: 'A', scores: ['integration', 'motion', 'framing'].map((d) => ({ dimension: d, a: 4, b: 3 })), blockers: [] }
    stub(plugin, 'stub-judge', "cat <<'EOF'\n" + JSON.stringify(answer) + '\nEOF')
    for (const side of ['a', 'b']) {
      fs.mkdirSync(path.join(plugin, 'pack-' + side))
      fs.writeFileSync(path.join(plugin, 'pack-' + side, 'frame.png'), 'not really a picture')
    }
    const out = path.join(plugin, 'verdict.md')
    const r = spawnSync(process.execPath, [path.join(plugin, 'scripts', 'brigade-media-check'), 'judge', '--mode', 'pairwise',
      '--bar', path.join(ROOT, 'test', 'fixtures', 'stations', 'media-judge', 'bar.md'),
      '--a', path.join(plugin, 'pack-a'), '--b', path.join(plugin, 'pack-b'), '--lens', 'realism', '--out', out], {
      encoding: 'utf8', env: envWithout({ BRIGADE_JUDGE_LOCAL_CMD: '"' + VAR + '/bin/stub-judge"' }), timeout: 20000,
    })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(fs.readFileSync(out, 'utf8'), /outcome: WIN/)
  } finally {
    fs.rmSync(plugin, { recursive: true, force: true })
  }
})

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } })
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr)
}

test('N4: brigade-rehearse probes a station verify command written with the variable', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-plugin-root-repo-'))
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-plugin-root-home-'))
  try {
    git(repo, ['init', '-q', '-b', 'main'])
    fs.mkdirSync(path.join(repo, 'src'))
    fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'x\n')
    git(repo, ['add', '--', 'src/a.js'])
    git(repo, ['commit', '-q', '-m', 'base'])
    const kinds = [{ id: 'metric', agent: 'cook', verify: { runner: 'sh', probe: '"' + VAR + '/scripts/brigade-media-check" metrics' } }]
    fs.writeFileSync(path.join(repo, 'brigade.config-demo.json'), JSON.stringify({ kinds }))
    const plan = path.join(repo, 'PLAN.md')
    fs.writeFileSync(plan, ['---', 'doc: plan', 'schema: 1', 'dish: rehearse-test', 'ticket: rehearse-test', 'source: local',
      'delivery_branch: main', 'items:',
      '  - { slug: one, kind: metric, status: todo, depends_on: [], heavy: false, contract: false, files: [src/a.js] }',
      '---', '', '## Dish', '', 'Fixture plan.', '', '## Packet: one', '',
      '- **files:** the ONLY files you may touch', '  - src/a.js (edit)', ''].join('\n'))
    const env = envWithout({ BRIGADE_HOME: home, CLAUDE_PROJECT_DIR: repo })
    for (const k of ['NODE_TEST_CONTEXT', 'BRIGADE_PROJECT_DIR', 'CODEX_PROJECT_DIR']) delete env[k]
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-rehearse'), plan, '--station', 'demo', '--base', 'main'], { cwd: repo, encoding: 'utf8', env })
    assert.match(r.stdout, /^OK one$/m, r.stdout + r.stderr)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
    fs.rmSync(home, { recursive: true, force: true })
  }
})
