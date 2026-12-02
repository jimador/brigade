// The plain functions behind the hooks module's station features: the guide, the tool guard,
// the job watcher, the status line, blind reports, the lesson proposal, inline agents and open
// dishes. The module itself is tested through the engine's events in hooks/stations/tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { agentSpecsFrom, registrySpec } from '../../hooks/stations/lib/agents.mjs'
import { blindPrompt, blindReport, isComparative, packsFrom } from '../../hooks/stations/lib/blind.mjs'
import { dishPhase, newestOpen, OPEN_IDLE_MS, planStation } from '../../hooks/stations/lib/dishes.mjs'
import { GUIDE_HEADING, guidanceText, withStationGuide } from '../../hooks/stations/lib/guide.mjs'
import { jobNotice, jobStateFrom, noticeKey, runDirsFrom, STATUS_MAX, statusLine } from '../../hooks/stations/lib/jobs.mjs'
import { costLine, isNone, lessonPrompt, proposalMarkdown } from '../../hooks/stations/lib/lesson.mjs'
import { combineGuards, FALLBACK_GUARD, guardFromResolve, guardVerdict } from '../../hooks/stations/lib/tool-guard.mjs'

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// ---- the station guide ----

function stationRepo(files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'station-guide-')))
  const root = path.join(base, 'repo')
  const home = path.join(base, 'home')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text)
  const env = { ...process.env, HOME: home, BRIGADE_HOME: path.join(home, '.brigade'), BRIGADE_PROJECT_DIR: root }
  delete env.BRIGADE_STATION
  delete env.BRIGADE_USER_STATION
  const config = (...args) => spawnSync('node', [path.join(PLUGIN, 'scripts', 'brigade-config'), ...args], { cwd: root, env, encoding: 'utf8' })
  return { root, config }
}

const SKILL_TEXT = '---\nname: brigade\n---\n\n# Brigade\n\nThe router.\n'

test('the code station leaves the skill text byte for byte as it was', () => {
  const fx = stationRepo({})
  const printed = fx.config('station', 'guidance').stdout
  assert.equal(withStationGuide(SKILL_TEXT, 'code', printed), SKILL_TEXT)
  assert.equal(withStationGuide(SKILL_TEXT, 'code', '# Anything\n'), SKILL_TEXT)
  assert.equal(withStationGuide(SKILL_TEXT, 'java', ''), SKILL_TEXT)
})

// A made-up station, since the plugin ships its own media station with a guidance file.
test('a made-up station fixture appends its guide, as brigade-config prints it, after the skill text', () => {
  const fx = stationRepo({
    'brigade.config.json': JSON.stringify({ station: 'reel' }),
    'brigade.config-reel.json': JSON.stringify({ maxParallel: 2 }),
    'brigade.config-reel.md': '# Reel station\n\nCut on the beat. Never read frames into a hosted model.\n',
  })
  const resolved = JSON.parse(fx.config('resolve', '--json').stdout)
  assert.equal(resolved.station.id, 'reel')
  assert.equal(resolved.station.guidance.length, 1)
  const printed = fx.config('station', 'guidance', 'reel').stdout
  const text = withStationGuide(SKILL_TEXT, 'reel', printed)
  assert.ok(text.startsWith(SKILL_TEXT))
  const added = text.slice(SKILL_TEXT.length)
  assert.ok(added.startsWith('\n\n' + GUIDE_HEADING + '\n'))
  assert.match(added, /brigade-config station guidance reel/)
  assert.match(added, /Cut on the beat\./)
  assert.doesNotMatch(added, /<!-- brigade station guidance/)
  assert.ok(!added.includes(fx.root))
})

test('guidance markers naming each file are dropped, the words kept', () => {
  assert.equal(guidanceText('<!-- brigade station guidance: team:x /path/to/repo/brigade.config-x.md -->\n# X\n\nWords.\n'), '# X\n\nWords.')
})

test('the brigade skill stays under 500 lines', () => {
  const lines = fs.readFileSync(path.join(PLUGIN, 'skills', 'brigade', 'SKILL.md'), 'utf8').split('\n').length
  assert.ok(lines < 500, 'SKILL.md has ' + lines + ' lines')
})

// ---- the tool guard ----

const resolveRun = (config) => ({ exitCode: 0, stdout: JSON.stringify({ config }) })
const MEDIA = { reason: 'local only', denyReads: ['\\.(png|mp4)$'], denyTools: ['^mcp__.*upload'] }

test('a station with no toolGuard is off, one with it is on, and a broken read is unknown', () => {
  assert.deepEqual(guardFromResolve(resolveRun({ station: 'code' })), { state: 'off' })
  assert.equal(guardFromResolve(resolveRun({ toolGuard: MEDIA })).state, 'on')
  assert.equal(guardFromResolve({ exitCode: 2, stdout: '', stderr: 'x' }).state, 'unknown')
  assert.equal(guardFromResolve({ exitCode: 0, stdout: 'not json' }).state, 'unknown')
  assert.equal(guardFromResolve(resolveRun({ toolGuard: { reason: 'x', denyReads: ['('] } })).state, 'unknown')
  assert.equal(guardFromResolve(resolveRun({ toolGuard: 'yes' })).state, 'unknown')
})

test('the guard refuses matching reads and tools, case-insensitively, and nothing else', () => {
  const guard = combineGuards([guardFromResolve(resolveRun({ toolGuard: MEDIA }))])
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/a.PNG' }), 'local only')
  assert.equal(guardVerdict(guard, { tool: 'mcp__drive__upload_file' }), 'local only')
  assert.equal(guardVerdict(guard, { tool: 'Read', file_path: '/path/to/repo/a.ts' }), null)
  assert.equal(guardVerdict(guard, { tool: 'Edit', file_path: '/path/to/repo/a.png' }), null)
  assert.equal(guardVerdict(null, { tool: 'Read', file_path: 'a.png' }), null)
})

test('only off answers mean no guard; any unknown answer brings the fallback', () => {
  assert.equal(combineGuards([{ state: 'off' }, { state: 'off' }]), null)
  const fallback = combineGuards([{ state: 'off' }, { state: 'unknown', why: 'x' }])
  assert.equal(guardVerdict(fallback, { tool: 'Read', file_path: 'take.mov' }), FALLBACK_GUARD.reason)
  assert.equal(guardVerdict(fallback, { tool: 'Artifact' }), FALLBACK_GUARD.reason)
  assert.equal(guardVerdict(fallback, { tool: 'Read', file_path: 'src/main.py' }), null)
})

// ---- jobs and the status line ----

test('run folders come from launch lines only, once each', () => {
  const text = [
    JSON.stringify({ run_dir: '/r/a', pid: 1, dish: 'd' }),
    'not json',
    JSON.stringify({ rex_tab: 'x', title: 't', dish: 'd' }),
    JSON.stringify({ run_dir: '/r/a', pid: 1, dish: 'd' }),
    JSON.stringify({ run_dir: '/r/b', pid: 2 }),
    '',
  ].join('\n')
  assert.deepEqual(runDirsFrom(text), [{ runDir: '/r/a', dish: 'd' }, { runDir: '/r/b', dish: null }])
})

test('a status answer is read from brigade-job JSON, with exit_code for the number', () => {
  assert.deepEqual(jobStateFrom({ exitCode: 0, stdout: JSON.stringify({ state: 'done', exit: '3', exit_code: 3 }) }), { state: 'done', exitCode: 3 })
  assert.deepEqual(jobStateFrom({ exitCode: 0, stdout: JSON.stringify({ state: 'timed-out', exit: 'timed-out', exit_code: null }) }), { state: 'timed-out', exitCode: null })
  assert.deepEqual(jobStateFrom({ exitCode: 0, stdout: 'running since 10:00' }), { state: 'running', exitCode: null })
  assert.equal(jobStateFrom({ exitCode: 2, stdout: '' }).state, 'unknown')
})

test('notices name the job and say what to do next', () => {
  const done = jobNotice('clip-cut', '/path/to/repo/.brigade/dishes/clip-cut/runs/r1/', 'done', 0)
  assert.equal(done.short, 'Job clip-cut/r1 finished with exit 0')
  assert.match(done.note, /Resume execute for dish clip-cut/)
  assert.match(jobNotice('d', '/x/r2', 'stalled', null).note, /brigade-job status/)
  assert.notEqual(noticeKey('/x/r2', 'stalled'), noticeKey('/x/r2', 'done'))
  assert.equal(noticeKey('/x/r2', 'dead'), noticeKey('/x/r2', 'done'))
})

test('the status line says the station and the jobs, and stays under 60 columns', () => {
  assert.equal(statusLine('media', 2), 'station: media, 2 jobs')
  assert.equal(statusLine('code', 1), 'station: code, 1 job')
  assert.equal(statusLine(null, 0), 'station: code, 0 jobs')
  const long = statusLine('x'.repeat(200), 12345)
  assert.ok(long.length <= STATUS_MAX && long.length < 60, long)
  assert.match(long, /~, 12345 jobs$/)
  assert.equal(statusLine('a' + String.fromCharCode(27) + '[31mb', 1), 'station: a31mb, 1 job')
})

// ---- dishes ----

test('a dish is open until its acceptance verdict, its abandonment, or three idle days', () => {
  const now = 10 * OPEN_IDLE_MS
  assert.equal(dishPhase({ hasPlan: false }, now), 'none')
  assert.equal(dishPhase({ hasPlan: true, newest: now }, now), 'open')
  assert.equal(dishPhase({ hasPlan: true, hasVerdict: true, newest: now }, now), 'handed-off')
  assert.equal(dishPhase({ hasPlan: true, isAbandoned: true, newest: now }, now), 'abandoned')
  assert.equal(dishPhase({ hasPlan: true, newest: now - OPEN_IDLE_MS - 1 }, now), 'idle')
  assert.equal(newestOpen([{ phase: 'open', newest: 1, slug: 'a' }, { phase: 'open', newest: 3, slug: 'b' }, { phase: 'idle', newest: 9, slug: 'c' }]).slug, 'b')
  assert.equal(newestOpen([{ phase: 'handed-off', newest: 1 }]), null)
})

test('a plan names its station in frontmatter, or none', () => {
  assert.equal(planStation('---\ndoc: plan\nstation: media\n---\nbody station: java\n'), 'media')
  assert.equal(planStation('---\nstation: "lights"\n---\n'), 'lights')
  assert.equal(planStation('---\ndoc: plan\n---\n'), null)
  assert.equal(planStation('no frontmatter'), null)
})

// ---- blind comparative reports ----

const PROMPT = '## Mode 5 Comparative\nBar: /path/to/repo/bar.md\nPack A: /path/to/repo/store/champion-7\nPack B: /path/to/repo/store/take-12\nThe champion is pack A.\nScore each dimension for both.\n'

test('only a critic or inspector in comparative mode is blinded', () => {
  assert.equal(isComparative('brigade:brigade-inspector', PROMPT), true)
  assert.equal(isComparative('brigade:media-critic', 'A comparative review of two packs.'), true)
  assert.equal(isComparative('brigade:brigade-cook', PROMPT), false)
  assert.equal(isComparative('brigade:brigade-inspector', 'Review this diff.'), false)
})

test('the prompt loses any line that names a side, and keeps the packs', () => {
  const blind = blindPrompt(PROMPT)
  assert.doesNotMatch(blind.prompt, /The champion is/)
  assert.equal(blind.champion, 'A')
  assert.deepEqual(blind.removed, ['The champion is pack A.'])
  assert.deepEqual(packsFrom(blind.prompt), { a: '/path/to/repo/store/champion-7', b: '/path/to/repo/store/take-12' })
  assert.equal(blindPrompt('Pack A: x\nPack B: y\nB is the incumbent.').champion, 'B')
})

test('the report loses the real pack paths and the side words', () => {
  const packs = packsFrom(PROMPT)
  const out = blindReport('A at /path/to/repo/store/champion-7 holds; Challenger B (/path/to/repo/store/take-12) is weaker than the champions. LOSE', packs)
  assert.equal(out.text, 'A at pack A holds; [side] B (pack B) is weaker than the [side]. LOSE')
  assert.ok(out.removed.includes('/path/to/repo/store/champion-7'))
  assert.doesNotMatch(out.text, /champion|challenger/i)
})

// ---- the lesson proposal ----

test('the lesson prompt names the dish and asks for one lesson or NONE', () => {
  assert.equal(lessonPrompt('tidy-docs'), 'One reusable lesson from this dish (tidy-docs), or NONE. Answer in one or two plain sentences, with no tools and no preamble.')
  assert.equal(isNone('NONE'), true)
  assert.equal(isNone(' none. '), true)
  assert.equal(isNone(''), true)
  assert.equal(isNone('Name the gate.'), false)
})

test('the proposal shows its cost and says nothing was filed', () => {
  const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5000, cache_creation_input_tokens: 7 }
  assert.equal(costLine(usage), 'Cost: 5107 input tokens (5000 read from cache), 20 output tokens.')
  const md = proposalMarkdown({ dish: 'tidy-docs', text: 'Name the gate\nin the packet.', usage, effort: 'low', at: 0 })
  assert.match(md, /^---\ndoc: lesson-proposal\ndish: tidy-docs\nstatus: proposed\n/)
  assert.match(md, /output_tokens: 20/)
  assert.match(md, /Nothing has been filed\./)
  assert.match(md, /> Name the gate in the packet\./)
})

// ---- inline station agents ----

test('inline agents come from kinds with a spec; shipped ones and switched-off kinds do not', () => {
  const configs = [
    { kinds: [
      { id: 'edit', agent: 'brigade:media-cook', agentSpec: { description: 'Cuts.', prompt: '/p/cook.md', tools: ['Read'], effort: 'low' } },
      { id: 'old', agent: 'brigade:media-old', enabled: false, agentSpec: { description: 'x', prompt: '/p/x.md' } },
      { id: 'run', agent: 'brigade:media-runner', agentSpec: { description: 'Runs.', prompt: '/p/run.md', offered: false } },
      { id: 'code', agent: 'brigade:brigade-cook' },
      { id: 'bad', agent: 'someone:else', agentSpec: { description: 'x', prompt: '/p/x.md' } },
      { id: 'empty', agent: 'brigade:media-empty', agentSpec: { description: ' ', prompt: '/p/x.md' } },
    ] },
    null,
    { kinds: [{ id: 'edit', agent: 'brigade:media-cook', agentSpec: { description: 'Later.', prompt: '/p/later.md' } }] },
  ]
  const specs = agentSpecsFrom(configs)
  assert.deepEqual([...specs.keys()], ['media-cook', 'media-runner'])
  assert.equal(specs.get('media-cook').description, 'Cuts.')
  assert.equal(specs.get('media-runner').offered, false)
  assert.deepEqual(registrySpec(specs.get('media-cook'), 'You cut.'), { name: 'media-cook', description: 'Cuts.', prompt: 'You cut.', tools: ['Read'], effort: 'low' })
})
