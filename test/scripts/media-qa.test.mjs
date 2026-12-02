// Tests for brigade-media-check qa. Each run spawns the real script against tiny synthetic
// clips that ffmpeg makes from its built in test sources, in a temp folder removed at the end.
// Run with: node --test test/scripts/media-qa.test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHECK = path.join(ROOT, 'scripts', 'brigade-media-check')
const ALLOW_SKIP = process.env.STATIONS_ALLOW_SKIP === '1'

function onPath(program) {
  return (process.env.PATH || '').split(path.delimiter).some((dir) => {
    try {
      fs.accessSync(path.join(dir, program), fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

const HAVE_TOOLS = onPath('ffmpeg') && onPath('ffprobe')

// Without ffmpeg the clip tests fail, unless the run says skipping is fine.
function needTools(t) {
  if (HAVE_TOOLS) return true
  if (ALLOW_SKIP) {
    t.skip('ffmpeg or ffprobe is not on PATH')
    return false
  }
  assert.fail('ffmpeg and ffprobe must be on PATH (set STATIONS_ALLOW_SKIP=1 to skip)')
}

let dir
const clips = {}

function ffmpeg(...args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
}

before(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'media-qa-')))
  if (!HAVE_TOOLS) return
  const x264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']
  // Two seconds of moving test picture at 24 fps with a tone at about -16 LUFS.
  clips.good = path.join(dir, 'good.mp4')
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=f=440:duration=2,volume=1.95', ...x264, '-c:a', 'aac', '-shortest', clips.good)
  // One second of black, then one second of test picture, no sound.
  clips.black = path.join(dir, 'black.mp4')
  ffmpeg('-f', 'lavfi', '-i', 'color=black:size=320x240:rate=24:duration=1',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', ...x264, clips.black)
  // The same picture with the tone pushed well past full scale.
  clips.loud = path.join(dir, 'loud.mp4')
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=f=440:duration=2,volume=8', ...x264, '-c:a', 'aac', '-shortest', clips.loud)
})

after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

function qa(args, { cwd = ROOT, env = process.env } = {}) {
  const r = spawnSync(process.execPath, [CHECK, 'qa', ...args], { cwd, env, encoding: 'utf8' })
  const lines = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return { code: r.status, lines, stderr: r.stderr, byName: Object.fromEntries(lines.map((l) => [l.name, l])) }
}

const GOOD_SPEC = {
  width: 320, height: 240, fps: 24, frames: 48, duration_s: [1.9, 2.1],
  black_frames: 0, frozen_frames: 0, cuts: 0, loudness_lufs: [-16, 1], true_peak_dbtp: -1,
}

test('a good clip passes a matching spec and every line carries the full shape', (t) => {
  if (!needTools(t)) return
  const r = qa([clips.good, '--spec', JSON.stringify(GOOD_SPEC)])
  assert.equal(r.code, 0, r.stderr + JSON.stringify(r.lines))
  assert.deepEqual(r.lines.map((l) => l.name), Object.keys(GOOD_SPEC))
  for (const line of r.lines) {
    for (const key of ['name', 'value', 'unit', 'tool', 'tool_version', 'pass']) assert.ok(key in line, line.name + ' lacks ' + key)
    assert.equal(line.pass, true, JSON.stringify(line))
    assert.ok(['ffprobe', 'ffmpeg'].includes(line.tool))
    assert.ok(line.tool_version)
  }
  assert.equal(r.byName.width.value, 320)
  assert.equal(r.byName.frames.value, 48)
})

test('a clip with black frames fails black_frames, and a clip with no audio fails loudness with null', (t) => {
  if (!needTools(t)) return
  const r = qa([clips.black, '--spec', JSON.stringify({ black_frames: 0, cuts: 0, loudness_lufs: [-16, 1] })])
  assert.equal(r.code, 1)
  assert.equal(r.byName.black_frames.pass, false)
  assert.ok(r.byName.black_frames.value >= 20 && r.byName.black_frames.value <= 26, String(r.byName.black_frames.value))
  assert.equal(r.byName.cuts.value, 1)
  assert.equal(r.byName.loudness_lufs.value, null)
  assert.equal(r.byName.loudness_lufs.pass, false)
})

test('a too loud clip fails true peak and loudness', (t) => {
  if (!needTools(t)) return
  const r = qa([clips.loud, '--spec', JSON.stringify({ loudness_lufs: [-16, 1], true_peak_dbtp: -1 })])
  assert.equal(r.code, 1)
  assert.equal(r.byName.true_peak_dbtp.pass, false)
  assert.ok(r.byName.true_peak_dbtp.value > -1)
  assert.equal(r.byName.loudness_lufs.pass, false)
})

test('--cmd refuses a minterpolate frame-rate chain and accepts the fps filter', (t) => {
  if (!needTools(t)) return
  const spec = JSON.stringify({ width: 320 })
  const bad = qa([clips.good, '--spec', spec, '--cmd', 'ffmpeg -i in.mp4 -vf minterpolate=fps=24 out.mp4'])
  assert.equal(bad.code, 1)
  assert.deepEqual(bad.byName.frame_rate_chain, {
    name: 'frame_rate_chain', value: 'minterpolate', unit: 'check', tool: 'brigade-media-check', tool_version: null, pass: false,
  })
  const good = qa([clips.good, '--spec', spec, '--cmd', 'ffmpeg -i in.mp4 -vf fps=24 out.mp4'])
  assert.equal(good.code, 0)
  assert.equal(good.byName.frame_rate_chain.value, 'ok')
  assert.equal(good.byName.frame_rate_chain.pass, true)
})

test('runs from another working directory with a spec file given by a relative path', (t) => {
  if (!needTools(t)) return
  const cwd = fs.mkdtempSync(path.join(dir, 'elsewhere-'))
  fs.writeFileSync(path.join(cwd, 'spec.json'), JSON.stringify({ width: 320, height: 240, fps: 24 }))
  fs.copyFileSync(clips.good, path.join(cwd, 'clip.mp4'))
  const r = qa(['clip.mp4', '--spec', 'spec.json'], { cwd })
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(r.lines.map((l) => l.pass), [true, true, true])
})

test('a spec naming wer is a usage error that points at the wer subcommand', () => {
  const clip = path.join(dir, 'any.mp4')
  fs.writeFileSync(clip, 'not really a clip')
  const r = qa([clip, '--spec', JSON.stringify({ width: 320, wer: 0.1 })])
  assert.equal(r.code, 2)
  assert.equal(r.lines.length, 0)
  assert.match(r.stderr, /brigade-media-check wer/)
})

test('an unknown metric, a bad threshold shape and a missing clip are usage errors', () => {
  const clip = path.join(dir, 'any.mp4')
  fs.writeFileSync(clip, 'not really a clip')
  assert.equal(qa([clip, '--spec', '{"sharpness": 1}']).code, 2)
  assert.equal(qa([clip, '--spec', '{"duration_s": 3}']).code, 2)
  assert.equal(qa([path.join(dir, 'missing.mp4'), '--spec', '{"width": 320}']).code, 2)
})

test('without ffmpeg on PATH qa prints an unavailable line and exits 3', () => {
  const clip = path.join(dir, 'any.mp4')
  fs.writeFileSync(clip, 'not really a clip')
  const r = qa([clip, '--spec', '{"width": 320}'], { env: { PATH: '/nonexistent' } })
  assert.equal(r.code, 3, r.stderr)
  assert.deepEqual(r.lines, [{ name: 'qa', unavailable: 'ffmpeg not found on PATH' }])
})
