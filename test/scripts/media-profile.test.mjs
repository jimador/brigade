// Pins for the media station profile: it passes doctor, routes each kind to the right agent,
// names metrics only from the media metric table, and its privacy setting switches judging,
// review reads, the qa rubric, evidence and the tool guard the way the docs say.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { METRIC_IDS, thresholdProblem } from '../../scripts/lib/media-metrics.mjs'
import { CLASSES } from '../../scripts/lib/store.mjs'

const run = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = path.join(ROOT, 'scripts', 'brigade-config')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const GENERATION = ['identity', 'keyframe', 'i2v', 'v2v-insert', 'restore', 'audio']
const SCRIPTING = ['plate', 'asset3d', 'layout', 'comp', 'assembly']
const ALL_KINDS = ['identity', 'plate', 'keyframe', 'i2v', 'v2v-insert', 'asset3d', 'layout', 'comp', 'restore', 'audio', 'assembly', 'qa']
const OVERLAYS = ['assembly', 'comp', 'asset3d', 'layout', 'audio']
const COMP_SHORTCUTS = [/moving, scaling or warping the subject/i, /sprites/i, /frozen frames/i, /dropped frames/i]

// A scratch repo and home, so only the plugin's own files and the value under test count.
function scratch(value) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'media-profile-'))
  fs.mkdirSync(path.join(base, 'repo', '.brigade'), { recursive: true })
  fs.mkdirSync(path.join(base, 'home'))
  if (value !== undefined) {
    const cfg = { stationSettings: { media: { privacy: { hostedJudging: value } } } }
    fs.writeFileSync(path.join(base, 'repo', 'brigade.config.json'), JSON.stringify(cfg))
  }
  return base
}
function env(base) {
  const e = { ...process.env, BRIGADE_PROJECT_DIR: path.join(base, 'repo'), BRIGADE_HOME: path.join(base, 'home') }
  for (const k of ['BRIGADE_STATION', 'CLAUDE_PROJECT_DIR', 'CODEX_PROJECT_DIR', 'BRIGADE_USER_STATION']) delete e[k]
  return e
}
async function resolve(value, station = 'media') {
  const base = scratch(value)
  try {
    const { stdout } = await run(process.execPath, [CONFIG, 'resolve', '--station', station, '--json'], { env: env(base), maxBuffer: 1 << 24 })
    return JSON.parse(stdout)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
}

// Resolve every case once, in parallel, and share the results.
const cases = Promise.all([resolve(undefined), resolve('local-only'), resolve('people-free-only'), resolve('allowed'), resolve('everyone'), resolve(undefined, 'code')])
  .then(([unset, local, peopleFree, allowed, unknown, code]) => ({ unset, local, peopleFree, allowed, unknown, code }))
const kind = (r, id) => r.config.kinds.find((k) => k.id === id)
const judgeCommand = (c) => typeof c === 'object' && typeof c.command === 'string' && /brigade-media-check"? judge$/.test(c.command)

test('doctor passes the media station', () => {
  const base = scratch()
  try {
    execFileSync(process.execPath, [CONFIG, 'doctor', '--station', 'media'], { env: env(base), stdio: 'pipe' })
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('the local judge settings default to separate mode with a 0.5 tie margin, and doctor checks them', () => {
  const doctor = (judge) => {
    const base = scratch()
    try {
      fs.writeFileSync(path.join(base, 'repo', 'brigade.config.json'), JSON.stringify({ stationSettings: { media: { judge } } }))
      const e = env(base)
      const r = { ok: true, out: '' }
      try {
        r.out = execFileSync(process.execPath, [CONFIG, 'doctor', '--station', 'media'], { env: e, encoding: 'utf8', stdio: 'pipe' })
      } catch (err) {
        r.ok = false
        r.out = String(err.stdout) + String(err.stderr)
      }
      const get = (name) => JSON.parse(execFileSync(process.execPath, [CONFIG, 'get', 'stationSettings.media.judge.' + name, '--station', 'media', '--json'], { env: e, encoding: 'utf8' })).value
      return { ...r, mode: get('mode'), tieMargin: get('tieMargin') }
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  }
  const plain = doctor({})
  assert.equal(plain.ok, true, plain.out)
  assert.equal(plain.mode, 'separate')
  assert.equal(plain.tieMargin, 0.5)
  const chosen = doctor({ mode: 'pairwise', tieMargin: 1 })
  assert.equal(chosen.ok, true, chosen.out)
  assert.deepEqual([chosen.mode, chosen.tieMargin], ['pairwise', 1])
  const badMode = doctor({ mode: 'vote' })
  assert.equal(badMode.ok, false)
  assert.match(badMode.out, /stationSettings\.media\.judge\.mode is "vote", not one of separate, pairwise/)
  const badMargin = doctor({ tieMargin: 'wide' })
  assert.equal(badMargin.ok, false)
  assert.match(badMargin.out, /stationSettings\.media\.judge\.tieMargin is "wide", not a number/)
})

test('the media station has its twelve kinds, routed to the proxies and the media cook', async () => {
  const { allowed } = await cases
  assert.equal(allowed.valid, true, JSON.stringify(allowed.problems))
  assert.deepEqual(allowed.config.kinds.map((k) => k.id).sort(), [...ALL_KINDS].sort())
  for (const id of GENERATION) {
    assert.equal(kind(allowed, id).agent, 'brigade:brigade-proxy', id)
    assert.equal(kind(allowed, id).heavyAgent, 'brigade:brigade-proxy-heavy', id)
  }
  for (const id of [...SCRIPTING, 'qa']) assert.equal(kind(allowed, id).agent, 'brigade:brigade-media-cook', id)
  assert.equal(kind(allowed, 'qa').rubric, true)
})

test('every generation kind is judged champion against challenger and gates on a media metric', async () => {
  const { unset, allowed } = await cases
  for (const r of [unset, allowed]) {
    for (const id of GENERATION) {
      const k = kind(r, id)
      const mode = typeof k.compare === 'string' ? k.compare : k.compare.mode
      assert.equal(mode, 'champion', id)
      assert.ok(k.metrics.some((m) => METRIC_IDS.includes(m.name)), id + ' has no media metric')
    }
  }
})

test('every metric a kind names is a media metric id with a threshold of the right shape', async () => {
  const { unset } = await cases
  for (const k of unset.config.kinds) {
    for (const m of k.metrics || []) {
      assert.ok(METRIC_IDS.includes(m.name), k.id + ' names ' + m.name)
      assert.equal(thresholdProblem(m.name, m.threshold), null, k.id + '.' + m.name)
      assert.match(m.command, /brigade-media-check"? (qa|wer|syncnet|identity) /, k.id + '.' + m.name)
    }
  }
  // The adapter metrics are advisory everywhere except where the kind exists to measure them.
  assert.equal(kind(unset, 'identity').metrics.find((m) => m.name === 'identity_similarity').required, true)
  assert.equal(kind(unset, 'i2v').metrics.find((m) => m.name === 'identity_similarity').required, false)
  assert.equal(kind(unset, 'audio').metrics.find((m) => m.name === 'wer').required, false)
  assert.equal(kind(unset, 'assembly').metrics.find((m) => m.name === 'sync_offset_ms').required, false)
})

test('comp forbids the four shortcuts, in its kind and in its overlay', async () => {
  const { unset } = await cases
  const comp = kind(unset, 'comp')
  const overlay = fs.readFileSync(comp.prompt, 'utf8')
  for (const re of COMP_SHORTCUTS) {
    assert.ok(comp.forbid.some((f) => re.test(f)), 'forbid misses ' + re)
    assert.match(overlay, re)
  }
})

test('the storage classes are the artifact store retention classes', async () => {
  const { unset } = await cases
  assert.deepEqual(unset.config.storage.classes.map((c) => c.id), CLASSES)
})

test('the kind overlays exist and their kinds point at them', async () => {
  const { unset } = await cases
  for (const id of OVERLAYS) {
    const p = kind(unset, id).prompt
    assert.equal(p, path.join(ROOT, 'skills', 'brigade', 'templates', 'media-overlay-' + id + '.md'))
    assert.ok(fs.existsSync(p), p)
  }
})

test('unset privacy resolves as local-only: local judge, metadata reads, no qa rubric, tool guard on', async () => {
  const { unset, local } = await cases
  for (const r of [unset, local]) {
    assert.equal(r.valid, true)
    assert.equal(r.config.stationSettings.media.privacy.hostedJudging, 'local-only')
    for (const id of GENERATION) {
      const c = kind(r, id).compare
      assert.ok(judgeCommand(c), id + ' should use the local judge: ' + JSON.stringify(c))
      assert.equal(c.agent, undefined, id + ' names an agent under local-only')
    }
    assert.equal(r.config.review.outputsRead, 'metadata')
    assert.equal(kind(r, 'qa').rubric, false)
    assert.deepEqual(r.config.evidence.kinds.map((e) => e.id), ['media-metrics', 'media-text'])
    assert.ok(r.config.toolGuard, 'local-only should turn the tool guard on')
  }
})

test('people-free-only sends labelled outputs to the critic and falls back to the local judge', async () => {
  const { peopleFree: r } = await cases
  assert.equal(r.valid, true)
  for (const id of GENERATION) {
    const c = kind(r, id).compare
    assert.equal(c.agent, 'brigade:brigade-media-critic')
    assert.deepEqual(c.requireLabels, ['people-free'])
    assert.ok(judgeCommand(c.fallback), JSON.stringify(c.fallback))
  }
  assert.equal(r.config.review.outputsRead, 'metadata')
  assert.equal(kind(r, 'qa').rubric, false)
  assert.equal(r.config.toolGuard, undefined)
  assert.ok(!r.config.evidence.kinds.some((e) => e.id === 'media-contact-sheet'))
})

test('allowed uses the hosted critic, full reads, the qa rubric and contact sheets as evidence', async () => {
  const { allowed: r } = await cases
  for (const id of GENERATION) assert.deepEqual(kind(r, id).compare, { mode: 'champion', agent: 'brigade:brigade-media-critic' })
  assert.equal(r.config.review.outputsRead, 'full')
  assert.equal(kind(r, 'qa').rubric, true)
  const ids = r.config.evidence.kinds.map((e) => e.id)
  assert.deepEqual(ids, ['media-metrics', 'media-text', 'media-contact-sheet'])
  assert.equal(r.config.toolGuard, undefined)
})

test('an unknown privacy value fails the resolved config', async () => {
  const { unknown } = await cases
  assert.equal(unknown.valid, false)
  assert.ok(unknown.problems.some((p) => /hostedJudging is "everyone", not one of local-only, people-free-only, allowed/.test(p.problem)))
})

test('the tool guard refuses picture and sound reads and upload tools, and compiles as JS patterns', async () => {
  const { local } = await cases
  const g = local.config.toolGuard
  assert.ok(g.reason.length > 20)
  const reads = g.denyReads.map((p) => new RegExp(p, 'i'))
  const toolsRe = g.denyTools.map((p) => new RegExp(p, 'i'))
  for (const f of ['/w/clip.mp4', '/w/frame_0001.PNG', '/w/sheet.jpg', '/w/mix.wav', '/w/take.mov']) assert.ok(reads.some((r) => r.test(f)), f)
  for (const f of ['/w/metrics.json', '/w/recipe.md', '/w/qa.txt', '/w/mp4-notes.md']) assert.ok(!reads.some((r) => r.test(f)), f)
  assert.ok(toolsRe.some((r) => r.test('mcp__files__upload_file')))
  assert.ok(!toolsRe.some((r) => r.test('Bash')) && !toolsRe.some((r) => r.test('Read')))
})

test('the code station is untouched: no tool guard and no media settings', async () => {
  const { code } = await cases
  assert.equal(code.valid, true)
  assert.equal(code.config.toolGuard, undefined)
  assert.equal(code.config.stationSettings, undefined)
  assert.ok(!(code.config.kinds || []).length)
})

test('packet template, rules V1 to V6 and the size bar are set', async () => {
  const { unset } = await cases
  const p = unset.config.packet
  assert.equal(p.rulePrefix, 'V')
  assert.deepEqual(p.sizeBar, { files: 3, lines: 120 })
  assert.ok(fs.existsSync(p.template))
  const rules = fs.readFileSync(p.rules, 'utf8')
  for (let i = 1; i <= 6; i++) assert.match(rules, new RegExp('^## V' + i + '\\. ', 'm'))
  assert.match(read('skills/brigade/STATIONS.md'), /Planner reads the media rules V1 to V6/)
})

test('the quality bar has seven dimensions, four blockers and gates named from the media metrics', async () => {
  const { unset } = await cases
  const bar = fs.readFileSync(unset.config.review.bar, 'utf8')
  const front = bar.split(/^---$/m)[1]
  assert.match(front, /^doc: quality_bar$/m)
  assert.match(front, /^station: media$/m)
  assert.match(front, /^references: \[\]$/m)
  const dims = [...front.matchAll(/^ {2}- id: (\S+)$/gm)].map((m) => m[1])
  assert.deepEqual(dims, ['integration', 'contact', 'motion', 'character', 'framing', 'story', 'sound'])
  for (let n = 1; n <= 5; n++) assert.equal([...front.matchAll(new RegExp('^ {6}' + n + ': "', 'gm'))].length, 7, 'anchor ' + n)
  const blockers = front.split(/^blockers:$/m)[1].split(/^metric_gates:$/m)[0]
  for (const re of [/subject is missing in any frame/i, /matte edge or halo/i, /forbidden list/i, /identity break/i]) assert.match(blockers, re)
  const kindMetrics = new Set(unset.config.kinds.flatMap((k) => (k.metrics || []).map((m) => m.name)))
  const gates = [...front.matchAll(/\{ name: (\w+), threshold:/g)].map((m) => m[1])
  assert.ok(gates.length >= 4)
  for (const g of gates) {
    assert.ok(METRIC_IDS.includes(g), g)
    assert.ok(kindMetrics.has(g), g + ' is not a metric on any media kind')
  }
  for (const g of ['wer', 'sync_offset_ms', 'identity_similarity', 'loudness_lufs']) assert.ok(gates.includes(g), g)
})

test('the notes carry one heading per lesson the rules leave out and cite V1 to V6', () => {
  const notes = read('skills/brigade/templates/media-notes.md')
  const headings = notes.match(/^## .+$/gm)
  assert.equal(headings.length, 4)
  for (const re of [/subject big and keep the camera calm/i, /16 to 24 fps by frame interpolation, never minterpolate/i, /restraint in sound/i, /check disk before downloads/i]) {
    assert.ok(headings.some((h) => re.test(h)), String(re))
  }
  for (let i = 1; i <= 6; i++) assert.match(notes, new RegExp('\\(V' + i + '\\)'))
})

test('the media agents say what they never do', () => {
  const cook = read('agents/brigade-media-cook.md')
  const critic = read('agents/brigade-media-critic.md')
  assert.match(cook, /^model: haiku$/m)
  assert.match(critic, /^model: sonnet$/m)
  assert.match(cook, /never open an image or video file/)
  assert.match(cook, /work only from scripts, recipes, edit lists and the text that scripts and metric checks print/)
  assert.match(cook, /tool guard/)
  assert.ok(critic.includes('You never know which side is the champion.'))
})

test('the metric table the script prints matches the ids the docs list', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'brigade-media-check'), 'metrics', '--json'], { encoding: 'utf8' })
  const table = JSON.parse(out)
  assert.deepEqual(Object.keys(table), METRIC_IDS)
  const stations = read('skills/brigade/STATIONS.md')
  const guidance = read('config/config-media.md')
  for (const id of METRIC_IDS) {
    assert.ok(stations.includes('`' + id + '`'), 'STATIONS.md misses ' + id)
    assert.ok(guidance.includes(id), 'config-media.md misses ' + id)
  }
})

test('docs/stations.md has a heading for each media agent and command', () => {
  const docs = read('docs/stations.md')
  for (const h of ['## Media station', '### media-cook', '### media-critic', '### media-qa', '### media adapters', '### sync-offset', '### beat-align', '### media-local-judge']) {
    assert.match(docs, new RegExp('^' + h + '$', 'm'), h)
  }
})
