// Tests for brigade-media-check judge: a stub runner stands in for the local vision model, so
// these cover how the command reads the bar and the packs, what it tells the runner, how it
// reads the answer and the verdict it writes, without any real model. The pairwise tests pin
// today's behaviour; the separate mode tests pin that swapping the packs mirrors the verdict.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { combineScores } from '../../scripts/lib/media-judge.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHECK = path.join(ROOT, 'scripts', 'brigade-media-check')
const VALIDATE = path.join(ROOT, 'scripts', 'brigade-validate')
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'stations', 'media-judge')
const BAR = path.join(FIXTURES, 'bar.md')
const DIMENSIONS = ['integration', 'motion', 'framing']

// The station's tests need ffmpeg and ffprobe; this one uses ffmpeg to draw the pack images.
function onPath(program) {
  return (process.env.PATH || '').split(path.delimiter).some((dir) => dir && fs.existsSync(path.join(dir, program)))
}
const missingTools = ['ffmpeg', 'ffprobe'].filter((p) => !onPath(p))
const skip = missingTools.length > 0 && process.env.STATIONS_ALLOW_SKIP === '1' ? 'needs ' + missingTools.join(' and ') : false

let tmp, stub, packA, packB, extraPacks

before(() => {
  if (skip) return
  assert.deepEqual(missingTools, [], 'ffmpeg and ffprobe must be on PATH (set STATIONS_ALLOW_SKIP=1 to skip)')
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'media-judge-test-'))
  const bin = path.join(tmp, 'bin')
  fs.mkdirSync(bin)
  stub = path.join(bin, 'stub-judge')
  fs.copyFileSync(path.join(FIXTURES, 'stub-judge.sh'), stub)
  fs.chmodSync(stub, 0o755)

  // Pack A is a folder holding a frame and a contact sheet; pack B is a single image.
  packA = path.join(tmp, 'pack-a')
  fs.mkdirSync(packA)
  const draw = (source, out) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-frames:v', '1', out], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
  }
  draw('testsrc=size=64x48:rate=1', path.join(packA, 'a-frame-01.png'))
  draw('color=c=blue:size=64x48:rate=1', path.join(packA, 'contact-sheet.png'))
  fs.writeFileSync(path.join(packA, 'notes.txt'), 'not an image')
  packB = path.join(tmp, 'b.png')
  draw('color=c=red:size=64x48:rate=1', packB)
  // More single images for the swap test, so it sees several different score sets.
  extraPacks = []
  for (const [name, source] of [['pattern', 'testsrc=size=64x48:rate=1'], ['green', 'color=c=green:size=64x48:rate=1'], ['bars', 'smptebars=size=64x48:rate=1']]) {
    const file = path.join(tmp, name + '.png')
    draw(source, file)
    extraPacks.push(file)
  }
})

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
})

// Runs the judge with the stub as its runner. Returns the result plus the verdict path. The
// mode is pairwise unless the caller names another; mode null leaves --mode off.
function judge(answer, { cmd, extra = [], capture, mode = 'pairwise', a = packA, b = packB, env: more = {} } = {}) {
  const out = path.join(tmp, 'out-' + Math.random().toString(36).slice(2), 'verdict.md')
  const env = { ...process.env, BRIGADE_JUDGE_LOCAL_CMD: cmd ?? stub, STUB_ANSWER: answer, ...more }
  if (capture) env.STUB_CAPTURE = capture
  else delete env.STUB_CAPTURE
  delete env.JUDGE_MODE
  const modeFlag = mode === null ? [] : ['--mode', mode]
  const r = spawnSync(process.execPath, [CHECK, 'judge', ...modeFlag, '--bar', BAR, '--a', a, '--b', b, '--lens', 'realism', '--out', out, ...extra], {
    cwd: ROOT, env, encoding: 'utf8', timeout: 20000,
  })
  return { ...r, out }
}

function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith('---\n'), 'the verdict opens with its frontmatter')
  return text.slice(4, text.indexOf('\n---\n', 4))
}

function validates(file) {
  const r = spawnSync(process.execPath, [VALIDATE, file], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, 'brigade-validate rejected the verdict:\n' + r.stdout + r.stderr)
}

function scoresOf(fm) {
  return [...fm.matchAll(/^ {4}- \{ dimension: (\S+), a: (\d), b: (\d) \}$/gm)].map((m) => ({ dimension: m[1], a: Number(m[2]), b: Number(m[3]) }))
}

test('an A answer is a WIN and a PASS verdict that validates', { skip }, () => {
  const r = judge('A', { extra: ['--dish', 'acme-promo', '--item', 'hero-shot'] })
  assert.equal(r.status, 0, r.stderr)
  const summary = JSON.parse(r.stdout.trim())
  assert.deepEqual(summary, { judge: 'local', model: 'local:stub-judge', outcome: 'WIN', out: r.out })
  const fm = frontmatter(r.out)
  assert.match(fm, /^verdict: PASS$/m)
  assert.match(fm, /^dish: acme-promo$/m)
  assert.match(fm, /^item: hero-shot$/m)
  assert.match(fm, /^model: local:stub-judge$/m)
  assert.match(fm, /^created: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/m)
  assert.match(fm, /^reran_gate: false$/m)
  assert.match(fm, /^findings: \[\]$/m)
  assert.match(fm, /^ {2}outcome: WIN$/m)
  assert.ok(fm.includes('\n  bar: ' + BAR + '\n') || fm.includes('\n  bar: ' + JSON.stringify(BAR) + '\n'), 'comparison names the bar as given')
  assert.deepEqual(scoresOf(fm).map((s) => s.dimension), DIMENSIONS)
  validates(r.out)
})

test('a B answer is a LOSE and a FAIL with one finding per dimension B won', { skip }, () => {
  const r = judge('B')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout.trim()).outcome, 'LOSE')
  const fm = frontmatter(r.out)
  assert.match(fm, /^verdict: FAIL$/m)
  assert.match(fm, /^dish: media$/m)
  assert.match(fm, /^item: judge-realism$/m)
  const findings = [...fm.matchAll(/^ {2}- \{ id: (F\d+), severity: high, location: "([^"]+)", summary: "([^"]+)" \}$/gm)]
  assert.deepEqual(findings.map((m) => m[1]), ['F1', 'F2'])
  assert.ok(findings.every((m) => m[2] === packB))
  assert.equal(findings[0][3], 'B scored higher on integration: A 2, B 4')
  assert.equal(findings[1][3], 'B scored higher on motion: A 3, B 5')
  assert.match(fm, /^ {4}- "A: A visible seam at the cut"$/m)
  assert.match(fm, /^ {2}outcome: LOSE$/m)
  validates(r.out)
})

test('a TIE answer is a TIE and a PASS, with side prefixed blockers', { skip }, () => {
  const r = judge('TIE')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout.trim()).outcome, 'TIE')
  const fm = frontmatter(r.out)
  assert.match(fm, /^verdict: PASS$/m)
  assert.match(fm, /^findings: \[\]$/m)
  assert.match(fm, /^ {4}- "B: Audio drifts late in the second shot"$/m)
  const scores = scoresOf(fm)
  assert.deepEqual(scores.map((s) => s.dimension), DIMENSIONS)
  assert.ok(scores.every((s) => s.a >= 1 && s.a <= 5 && s.b >= 1 && s.b <= 5))
  const text = fs.readFileSync(r.out, 'utf8')
  assert.match(text, /## Verdict[\s\S]*## Findings[\s\S]*## Evidence check/)
  assert.match(text, /No gate was re-run: this is a picture judgment by a local runner \(.*stub-judge\)/)
  validates(r.out)
})

test('the prompt names A, B and every dimension, and never the roles or the pack paths', { skip }, () => {
  const capture = path.join(tmp, 'prompt-capture.md')
  const r = judge('A', { capture })
  assert.equal(r.status, 0, r.stderr)
  const prompt = fs.readFileSync(capture, 'utf8')
  assert.match(prompt, /\bA\b/)
  assert.match(prompt, /\bB\b/)
  for (const id of DIMENSIONS) assert.ok(prompt.includes(id), 'prompt names ' + id)
  assert.ok(prompt.includes('Motion reads as natural'))
  assert.ok(prompt.includes('realism'))
  assert.doesNotMatch(prompt, /champion|challenger/i)
  assert.ok(!prompt.includes(packA) && !prompt.includes(packB) && !prompt.includes(tmp))
  // The folder pack is judged by its contact sheet, the file pack by itself.
  const [imageA, imageB] = fs.readFileSync(capture + '.images', 'utf8').trim().split('\n')
  assert.equal(imageA, path.join(packA, 'contact-sheet.png'))
  assert.equal(imageB, packB)
})

for (const [name, cmd] of [['an empty command', ''], ['a missing program', 'no-such-judge-runner-here --fast']]) {
  test(name + ' is unavailable: exit 3, no verdict', { skip }, () => {
    const r = judge('A', { cmd })
    assert.equal(r.status, 3, r.stderr)
    assert.match(r.stdout, /^judge unavailable: /)
    assert.match(r.stderr, /judge unavailable: /)
    assert.equal(fs.existsSync(r.out), false)
  })
}

for (const [answer, message] of [
  ['garbage', /not one JSON object/],
  ['six', /whole number from 1 to 5, got 6/],
  ['unknown', /unknown dimension: "lighting"/],
  ['unprefixed', /blocker must be/],
]) {
  test('an answer the judge cannot read (' + answer + ') is exit 2 with no verdict', { skip }, () => {
    const r = judge(answer)
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, message)
    assert.equal(fs.existsSync(r.out), false)
    assert.equal(r.stdout, '')
  })
}

test('a pack folder with no image and a bar with no dimensions are exit 2', { skip }, () => {
  const empty = path.join(tmp, 'empty-pack')
  fs.mkdirSync(empty, { recursive: true })
  const out = path.join(tmp, 'never.md')
  const run = (bar, a) => spawnSync(process.execPath, [CHECK, 'judge', '--mode', 'pairwise', '--bar', bar, '--a', a, '--b', packB, '--lens', 'realism', '--out', out], {
    cwd: ROOT, env: { ...process.env, BRIGADE_JUDGE_LOCAL_CMD: stub, STUB_ANSWER: 'A' }, encoding: 'utf8',
  })
  let r = run(BAR, empty)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /no image/)
  const bare = path.join(tmp, 'bare-bar.md')
  fs.writeFileSync(bare, '---\ndoc: quality_bar\nschema: 1\n---\n\nNo dimensions here.\n')
  r = run(bare, packA)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /no dimensions/)
  assert.equal(fs.existsSync(out), false)
})

// --- separate mode ---------------------------------------------------------------------------

const MIRROR = { WIN: 'LOSE', LOSE: 'WIN', TIE: 'TIE' }
const blockersOf = (fm) => [...fm.matchAll(/^ {4}- "([AB]): (.*)"$/gm)].map((m) => m[1] + ': ' + m[2])
const swapSide = (line) => (line.startsWith('A: ') ? 'B: ' : 'A: ') + line.slice(3)

test('separate mode: swapping A and B gives the mirrored outcome, scores and blockers exactly', { skip }, () => {
  const packs = [packA, packB, ...extraPacks]
  const outcomes = []
  for (let i = 0; i < packs.length; i++) {
    for (let j = i + 1; j < packs.length; j++) {
      const ab = judge('', { mode: 'separate', a: packs[i], b: packs[j] })
      const ba = judge('', { mode: 'separate', a: packs[j], b: packs[i] })
      assert.equal(ab.status, 0, ab.stderr)
      assert.equal(ba.status, 0, ba.stderr)
      const one = JSON.parse(ab.stdout.trim())
      const two = JSON.parse(ba.stdout.trim())
      assert.equal(one.mode, 'separate')
      assert.equal(two.outcome, MIRROR[one.outcome], 'pair ' + i + ',' + j + ': ' + one.outcome + ' then ' + two.outcome)
      const fmOne = frontmatter(ab.out)
      const fmTwo = frontmatter(ba.out)
      assert.match(fmOne, /^ {2}mode: separate$/m)
      assert.deepEqual(scoresOf(fmTwo), scoresOf(fmOne).map((s) => ({ dimension: s.dimension, a: s.b, b: s.a })))
      assert.deepEqual(blockersOf(fmTwo).sort(), blockersOf(fmOne).map(swapSide).sort())
      validates(ab.out)
      validates(ba.out)
      outcomes.push(one.outcome)
    }
  }
  assert.ok(outcomes.some((o) => o !== 'TIE'), 'every pair tied, so the swap test proved nothing: ' + outcomes.join(' '))
})

test('separate mode: each call sees one image and the same prompt, which names no other side', { skip }, () => {
  const capture = path.join(tmp, 'single-capture')
  const r = judge('', { mode: 'separate', capture })
  assert.equal(r.status, 0, r.stderr)
  const calls = fs.readFileSync(capture + '.calls', 'utf8').trim().split('\n')
  assert.deepEqual(calls, [
    'image=' + path.join(packA, 'contact-sheet.png') + ' a=unset b=unset',
    'image=' + packB + ' a=unset b=unset',
  ])
  const first = fs.readFileSync(capture + '.prompt-1', 'utf8')
  const second = fs.readFileSync(capture + '.prompt-2', 'utf8')
  assert.equal(second, first, 'both calls get the same prompt')
  // It scores one picture against the bar's own words...
  assert.match(first, /JUDGE_IMAGE\b/)
  for (const id of DIMENSIONS) assert.ok(first.includes(id), 'prompt names ' + id)
  for (const words of ['Limbs pop or slide.', 'Reads as one shot.', 'Every frame composed, on purpose.', 'A visible seam or flash at a cut', '"score":"<1-5>"']) {
    assert.ok(first.includes(words), 'prompt carries ' + words)
  }
  // ...and never hints that there is another one.
  assert.doesNotMatch(first, /JUDGE_IMAGE_[AB]/)
  assert.doesNotMatch(first, /\bB\b/)
  assert.doesNotMatch(first, /\b(side|sides|image|picture|pack|option)\s+[AB]\b/i)
  assert.doesNotMatch(first, /champion|challenger|compar|\bother\b|\bboth\b|\btwo\b|\bsecond\b|"a"|"b"/i)
  assert.ok(!first.includes(packA) && !first.includes(packB) && !first.includes(tmp))
})

test('separate mode: the outcome is the mean difference against the tie margin', () => {
  const dims = [{ id: 'x' }, { id: 'y' }]
  const side = (x, y, blockers = []) => ({ scores: new Map([['x', x], ['y', y]]), blockers })
  const pick = (a, b, margin) => combineScores(dims, a, b, margin).outcome
  assert.equal(pick(side(4, 3), side(3, 3), 0.5), 'A') // mean +0.5, exactly the margin
  assert.equal(pick(side(3, 3), side(4, 3), 0.5), 'B')
  assert.equal(pick(side(4, 3), side(3, 3), 0.6), 'TIE')
  assert.equal(pick(side(4, 3), side(3, 4), 0.5), 'TIE') // mean 0
  assert.equal(pick(side(3, 3), side(3, 3), 0), 'TIE') // no difference never picks a side
  assert.equal(pick(side(3, 4), side(3, 3), 0), 'A')
  const r = combineScores(dims, side(5, 2, ['a seam']), side(1, 2, ['a halo', 'a pop']), 0.5)
  assert.deepEqual(r.scores, [{ dimension: 'x', a: 5, b: 1 }, { dimension: 'y', a: 2, b: 2 }])
  assert.deepEqual(r.blockers, ['A: a seam', 'B: a halo', 'B: a pop'])
  assert.equal(r.meanDifference, 2)
})

test('separate mode: a wide tie margin ties, and a bad mode or margin is exit 2 with no verdict', { skip }, () => {
  const wide = judge('', { mode: 'separate', extra: ['--tie-margin', '5'] })
  assert.equal(wide.status, 0, wide.stderr)
  assert.equal(JSON.parse(wide.stdout.trim()).outcome, 'TIE')
  for (const [mode, extra, message] of [['vote', [], /mode must be separate or pairwise, got "vote"/], ['separate', ['--tie-margin', 'wide'], /tie margin must be a number of at least 0, got "wide"/], ['separate', ['--tie-margin', '-1'], /tie margin/]]) {
    const r = judge('', { mode, extra })
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, message)
    assert.equal(fs.existsSync(r.out), false)
  }
})

for (const [answer, message] of [['garbage', /scoring pack A: runner answer is not one JSON object/], ['six', /scoring pack A: runner score for integration must be a whole number from 1 to 5, got 6/]]) {
  test('separate mode: an answer the judge cannot read (' + answer + ') is exit 2 with no verdict', { skip }, () => {
    const r = judge(answer, { mode: 'separate' })
    assert.equal(r.status, 2, r.stdout + r.stderr)
    assert.match(r.stderr, message)
    assert.equal(fs.existsSync(r.out), false)
    assert.equal(r.stdout, '')
  })
}

test('with no --mode the station setting decides, and it defaults to separate', { skip }, () => {
  const project = (settings) => {
    const base = fs.mkdtempSync(path.join(tmp, 'project-'))
    fs.mkdirSync(path.join(base, 'repo', '.brigade'), { recursive: true })
    fs.mkdirSync(path.join(base, 'home'))
    if (settings) fs.writeFileSync(path.join(base, 'repo', 'brigade.config.json'), JSON.stringify({ stationSettings: { media: { judge: settings } } }))
    const env = { BRIGADE_PROJECT_DIR: path.join(base, 'repo'), BRIGADE_HOME: path.join(base, 'home') }
    return env
  }
  const plain = judge('', { mode: null, env: project() })
  assert.equal(plain.status, 0, plain.stderr)
  assert.equal(JSON.parse(plain.stdout.trim()).mode, 'separate')
  assert.match(fs.readFileSync(plain.out, 'utf8'), /tie margin of 0\.5:/)
  const pairwise = judge('A', { mode: null, env: project({ mode: 'pairwise' }) })
  assert.equal(pairwise.status, 0, pairwise.stderr)
  assert.deepEqual(Object.keys(JSON.parse(pairwise.stdout.trim())), ['judge', 'model', 'outcome', 'out'])
  assert.doesNotMatch(frontmatter(pairwise.out), /mode:/)
  const wide = judge('', { mode: null, env: project({ tieMargin: 5 }) })
  assert.equal(wide.status, 0, wide.stderr)
  assert.equal(JSON.parse(wide.stdout.trim()).outcome, 'TIE')
  assert.match(fs.readFileSync(wide.out, 'utf8'), /tie margin of 5:/)
})
