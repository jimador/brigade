// Tests for the media station's two corrections, sync-offset and beat-align, run through
// the real scripts/brigade-media-check. Every clip is a tiny synthetic one made with ffmpeg's
// built-in sources inside a throwaway folder that the test removes.
// Run with: node --test test/scripts/media-corrections.test.mjs
// ffmpeg and ffprobe must be on PATH; set STATIONS_ALLOW_SKIP=1 to skip instead of failing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHECK = path.join(ROOT, 'scripts', 'brigade-media-check')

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

// Returns true when the test can go on. Without the tools the test fails, unless the caller
// said skipping is fine.
function needTools(t) {
  if (HAVE_TOOLS) return true
  if (process.env.STATIONS_ALLOW_SKIP === '1') {
    t.skip('ffmpeg or ffprobe not on PATH')
    return false
  }
  assert.fail('ffmpeg and ffprobe must be on PATH (set STATIONS_ALLOW_SKIP=1 to skip)')
}

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'media-corrections-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function check(args, env = process.env) {
  const r = spawnSync(process.execPath, [CHECK, ...args], { encoding: 'utf8', env, timeout: 60000 })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

function ffmpeg(args) {
  return execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(value))
  return file
}

// A 2 s, 160x120, 25 fps clip: black picture with white flashes for two frames at 0.4 s and
// 1.4 s, and 1 kHz beeps that start 40 ms and 120 ms after their flashes. That is a sound lag
// that grows by 80 ms a second, starting at 8 ms.
function makeDriftClip(dir) {
  const clip = path.join(dir, 'drift.mkv')
  ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=160x120:r=25:d=2',
    '-f', 'lavfi', '-i', "aevalsrc='if(between(t,0.44,0.5)+between(t,1.52,1.58),0.8*sin(2*PI*1000*t),0)':s=48000:d=2",
    '-vf', "drawbox=c=white:t=fill:enable='between(n,10,11)+between(n,35,36)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', clip,
  ])
  return clip
}

// Times when the picture turns bright after being dark, read per frame from signalstats.
function flashTimes(clip) {
  const text = ffmpeg(['-i', clip, '-map', '0:v:0', '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'])
  const times = []
  let pts = null
  let bright = false
  for (const line of text.split('\n')) {
    const p = /pts_time:([\d.]+)/.exec(line)
    if (p) pts = Number(p[1])
    const y = /YAVG=([\d.]+)/.exec(line)
    if (y) {
      const now = Number(y[1]) > 128
      if (now && !bright) times.push(pts)
      bright = now
    }
  }
  return times
}

// Decodes the sound to mono 16 bit samples and returns the onset of every burst: the first
// sample over the threshold after at least 50 ms of quiet.
function onsets(file, rate = 48000) {
  const raw = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { maxBuffer: 64 * 1024 * 1024 })
  const threshold = 0.1 * 32768
  const quiet = Math.round(0.05 * rate)
  const times = []
  let lastLoud = -Infinity
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const s = raw.readInt16LE(i)
    const n = i / 2
    if (Math.abs(s) > threshold) {
      if (n - lastLoud > quiet) times.push(n / rate)
      lastLoud = n
    }
  }
  return times
}

function syncMeasurements(clip) {
  const flashes = flashTimes(clip)
  const beeps = onsets(clip)
  assert.equal(flashes.length, 2, 'two flashes in ' + clip + ': ' + JSON.stringify(flashes))
  assert.equal(beeps.length, 2, 'two beeps in ' + clip + ': ' + JSON.stringify(beeps))
  return { flashes, beeps, windows: flashes.map((t, i) => ({ t_s: t, offset_ms: (beeps[i] - t) * 1000 })) }
}

test('sync-offset delays the picture by the fitted drift so every flash lands on its beep', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const clip = makeDriftClip(dir)
  const before = syncMeasurements(clip)
  // The input really is out of sync, by more than a frame at the second flash.
  assert.ok(before.windows[1].offset_ms > 80, JSON.stringify(before.windows))
  const measurements = writeJson(dir, 'measurements.json', { windows: before.windows })

  const out = path.join(dir, 'fixed.mkv')
  const r = check(['sync-offset', clip, measurements, '--max-ms', '250', '--out', out])
  assert.equal(r.code, 0, r.stderr)
  const summary = JSON.parse(r.stdout.trim())
  assert.equal(summary.correction, 'sync-offset')
  assert.equal(summary.out, out)
  assert.equal(summary.max_ms, 250)
  assert.ok(Math.abs(summary.drift_ms_per_s - 80) < 5, JSON.stringify(summary))
  assert.ok(Math.abs(summary.offset_ms_at_start - 8) < 5, JSON.stringify(summary))
  assert.ok(summary.max_correction_ms > 150 && summary.max_correction_ms < 200, JSON.stringify(summary))

  const after = syncMeasurements(out)
  after.flashes.forEach((f, i) => {
    assert.ok(Math.abs(f - after.beeps[i]) <= 0.040 + 1e-6, 'flash ' + f + ' vs beep ' + after.beeps[i])
  })
})

test('sync-offset refuses a correction past --max-ms and writes nothing', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const clip = makeDriftClip(dir)
  const measurements = writeJson(dir, 'measurements.json', { windows: syncMeasurements(clip).windows })
  const out = path.join(dir, 'fixed.mkv')
  const r = check(['sync-offset', clip, measurements, '--max-ms', '100', '--out', out])
  assert.equal(r.code, 2, r.stderr)
  assert.match(r.stderr, /max-ms/)
  assert.equal(fs.existsSync(out), false)
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('partial')), [])
})

test('sync-offset gives byte-identical output for the same input', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const clip = makeDriftClip(dir)
  const measurements = writeJson(dir, 'measurements.json', { windows: [{ t_s: 0.4, offset_ms: 40 }, { t_s: 1.4, offset_ms: 120 }] })
  const one = path.join(dir, 'one.mkv')
  const two = path.join(dir, 'two.mkv')
  assert.equal(check(['sync-offset', clip, measurements, '--max-ms', '250', '--out', one]).code, 0)
  assert.equal(check(['sync-offset', clip, measurements, '--max-ms', '250', '--out', two]).code, 0)
  assert.ok(fs.readFileSync(one).equals(fs.readFileSync(two)), 'the two runs differ')
})

test('sync-offset with one window shifts by a constant and rejects bad measurements', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const clip = makeDriftClip(dir)
  const out = path.join(dir, 'fixed.mkv')
  const one = writeJson(dir, 'one.json', { windows: [{ t_s: 1, offset_ms: 40 }] })
  const r = check(['sync-offset', clip, one, '--max-ms', '50', '--out', out])
  assert.equal(r.code, 0, r.stderr)
  const summary = JSON.parse(r.stdout.trim())
  assert.equal(summary.drift_ms_per_s, 0)
  assert.equal(summary.offset_ms_at_start, 40)
  assert.equal(summary.max_correction_ms, 40)

  const empty = writeJson(dir, 'empty.json', { windows: [] })
  const out2 = path.join(dir, 'never.mkv')
  assert.equal(check(['sync-offset', clip, empty, '--max-ms', '50', '--out', out2]).code, 2)
  assert.equal(check(['sync-offset', clip, one, '--out', out2]).code, 2)
  assert.equal(check(['sync-offset', clip, one, '--max-ms', '50']).code, 2)
  assert.equal(fs.existsSync(out2), false)
})

// About 2 s of 48 kHz sound with 10 ms, 2 kHz clicks at 0.3, 0.8 and 1.3 s.
function makeClicks(dir) {
  const music = path.join(dir, 'clicks.wav')
  ffmpeg([
    '-f', 'lavfi', '-i', "aevalsrc='if(between(t,0.3,0.31)+between(t,0.8,0.81)+between(t,1.3,1.31),0.8*sin(2*PI*2000*t),0)':s=48000:d=2",
    '-c:a', 'pcm_s16le', music,
  ])
  return music
}

test('beat-align stretches each segment so every beat lands on its mark', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const music = makeClicks(dir)
  const beatTimes = onsets(music)
  assert.equal(beatTimes.length, 3, JSON.stringify(beatTimes))
  const beats = writeJson(dir, 'beats.json', { times_s: [0.3, 0.8, 1.3] })
  const markTimes = [0.31, 0.83, 1.34]
  const marks = writeJson(dir, 'marks.json', { times_s: markTimes })
  const out = path.join(dir, 'aligned.wav')

  const r = check(['beat-align', music, beats, marks, '--max-stretch', '6', '--out', out])
  assert.equal(r.code, 0, r.stderr)
  const summary = JSON.parse(r.stdout.trim())
  assert.equal(summary.correction, 'beat-align')
  assert.equal(summary.max_stretch, 6)
  assert.equal(summary.out, out)
  assert.equal(summary.segments.length, 4)
  assert.deepEqual(summary.segments.map((s) => s.stretch_percent), [3.333, 4, 2, 0])

  const got = onsets(out)
  assert.equal(got.length, 3, JSON.stringify(got))
  got.forEach((g, i) => assert.ok(Math.abs(g - markTimes[i]) <= 0.010, 'click ' + g + ' vs mark ' + markTimes[i]))
})

test('beat-align refuses a stretch past --max-stretch and bad beat lists, writing nothing', (t) => {
  if (!needTools(t)) return
  const dir = tempDir(t)
  const music = makeClicks(dir)
  const beats = writeJson(dir, 'beats.json', { times_s: [0.3, 0.8, 1.3] })
  const marks = writeJson(dir, 'marks.json', { times_s: [0.31, 0.83, 1.34] })
  const out = path.join(dir, 'aligned.wav')

  const over = check(['beat-align', music, beats, marks, '--max-stretch', '1', '--out', out])
  assert.equal(over.code, 2, over.stderr)
  assert.match(over.stderr, /max-stretch/)

  const short = writeJson(dir, 'short.json', { times_s: [0.31, 0.83] })
  assert.equal(check(['beat-align', music, beats, short, '--max-stretch', '6', '--out', out]).code, 2)
  const backwards = writeJson(dir, 'backwards.json', { times_s: [0.31, 0.83, 0.83] })
  assert.equal(check(['beat-align', music, beats, backwards, '--max-stretch', '6', '--out', out]).code, 2)
  const pastEnd = writeJson(dir, 'past-end.json', { times_s: [0.3, 0.8, 2.5] })
  assert.equal(check(['beat-align', music, pastEnd, marks, '--max-stretch', '6', '--out', out]).code, 2)

  assert.equal(fs.existsSync(out), false)
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('partial')), [])
})

test('both corrections print an unavailable line and exit 3 when ffmpeg is not on PATH', (t) => {
  const dir = tempDir(t)
  const empty = path.join(dir, 'empty-bin')
  fs.mkdirSync(empty)
  const env = { ...process.env, PATH: empty }
  const clip = path.join(dir, 'clip.mkv')
  fs.writeFileSync(clip, 'not really a clip')
  const out = path.join(dir, 'out.mkv')

  const windows = writeJson(dir, 'm.json', { windows: [{ t_s: 0, offset_ms: 10 }] })
  const s = check(['sync-offset', clip, windows, '--max-ms', '50', '--out', out], env)
  assert.equal(s.code, 3, s.stderr)
  assert.deepEqual(JSON.parse(s.stdout.trim()), { name: 'sync-offset', unavailable: 'ffmpeg not found on PATH' })

  const times = writeJson(dir, 't.json', { times_s: [0.5] })
  const b = check(['beat-align', clip, times, times, '--max-stretch', '5', '--out', out], env)
  assert.equal(b.code, 3, b.stderr)
  assert.deepEqual(JSON.parse(b.stdout.trim()), { name: 'beat-align', unavailable: 'ffmpeg not found on PATH' })
  assert.equal(fs.existsSync(out), false)
})
