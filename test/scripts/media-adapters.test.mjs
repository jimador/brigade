// Tests for the local model checks in brigade-media-check: wer, syncnet and identity. The real
// models are never run; tiny shell stubs stand in for them, log that they ran, and print
// canned output. PATH holds only the stub folder plus /usr/bin and /bin, so nothing else can
// be picked up by accident.
// Run with: node --test test/scripts/media-adapters.test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { wer } from '../../scripts/lib/media-adapters.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHECK = path.join(ROOT, 'scripts', 'brigade-media-check')
const ADAPTERS = path.join(ROOT, 'scripts', 'lib', 'media-adapters.mjs')
const ALLOW_SKIP = process.env.STATIONS_ALLOW_SKIP === '1'

let dir

before(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'media-adapters-')))
})

after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

// A fresh folder with a bin of stubs and an empty log. Each stub is a shell script body that
// runs after a line appending the stub's name to the log.
function sandbox(stubs = {}) {
  const box = fs.mkdtempSync(path.join(dir, 'box-'))
  const bin = path.join(box, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(box, 'calls.log')
  fs.writeFileSync(log, '')
  for (const [name, body] of Object.entries(stubs)) {
    const file = path.join(bin, name)
    fs.writeFileSync(file, '#!/bin/sh\necho ' + name + ' >> "$STUB_LOG"\n' + body + '\n')
    fs.chmodSync(file, 0o755)
  }
  return { box, bin, log, calls: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) }
}

function check(sb, args, env = {}) {
  const r = spawnSync(process.execPath, [CHECK, ...args], {
    cwd: sb.box,
    encoding: 'utf8',
    env: { PATH: sb.bin + ':/usr/bin:/bin', STUB_LOG: sb.log, ...env },
  })
  const lines = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l))
  return { code: r.status, lines, stderr: r.stderr }
}

function write(sb, name, content) {
  const file = path.join(sb.box, name)
  fs.writeFileSync(file, content)
  return file
}

test('wer counts word edits over reference words after normalising both sides', () => {
  assert.equal(wer('The cat sat on the mat.', 'the cat sat on a mat'), 1 / 6)
  assert.equal(wer('Hello, world!', 'hello world'), 0)
  assert.equal(wer('one two three', 'one three'), 1 / 3)
  assert.equal(wer('one two', 'one two three four'), 1)
  assert.equal(wer('', 'anything'), null)
})

test('wer with --transcript compares the two files with no tool', () => {
  const sb = sandbox()
  const script = write(sb, 'script.txt', 'The cat sat on the mat.\n')
  const transcript = write(sb, 'heard.txt', 'the cat sat on a mat\n')
  const r = check(sb, ['wer', 'clip.mp4', '--script', script, '--transcript', transcript])
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(r.lines, [{ name: 'wer', value: 1 / 6, unit: 'ratio', tool: 'brigade-media-check', tool_version: null }])
  assert.deepEqual(sb.calls(), [])
})

test('wer without a transcript runs the local whisper stub and reads its txt output', () => {
  const sb = sandbox({
    // Finds --output-dir and writes <dir>/<clip name>.txt, the way mlx_whisper does.
    mlx_whisper: [
      'clip="$1"; out=""',
      'while [ $# -gt 0 ]; do [ "$1" = "--output-dir" ] && out="$2"; shift; done',
      'name=$(basename "$clip"); name="${name%.*}"',
      'echo "the cat sat on a mat" > "$out/$name.txt"',
    ].join('\n'),
  })
  const script = write(sb, 'script.txt', 'The cat sat on the mat.')
  const clip = write(sb, 'take.one.mp4', 'pretend clip')
  const r = check(sb, ['wer', clip, '--script', script])
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.lines.length, 1)
  assert.equal(r.lines[0].name, 'wer')
  assert.equal(r.lines[0].value, 1 / 6)
  assert.equal(r.lines[0].tool, 'mlx_whisper')
  assert.deepEqual(sb.calls(), ['mlx_whisper'])
})

test('wer without whisper on PATH is unavailable', () => {
  const sb = sandbox()
  const script = write(sb, 'script.txt', 'The cat sat on the mat.')
  const clip = write(sb, 'clip.mp4', 'pretend clip')
  const r = check(sb, ['wer', clip, '--script', script])
  assert.equal(r.code, 3)
  assert.deepEqual(r.lines, [{ name: 'wer', unavailable: 'mlx_whisper not found on PATH' }])
})

test('syncnet parses offset and confidence, at 25 fps when ffprobe is missing', () => {
  const sb = sandbox({
    syncstub: 'echo "clip=$MEDIA_CLIP" >> "$STUB_LOG"; printf "AV offset: \\t3 \\nMin dist: \\t6.1\\nConfidence: \\t7.2\\n"',
  })
  const clip = write(sb, 'clip.mp4', 'pretend clip')
  const r = check(sb, ['syncnet', 'clip.mp4'], { BRIGADE_MEDIA_SYNCNET_CMD: 'syncstub --fast' })
  assert.equal(r.code, 0, r.stderr)
  assert.deepEqual(r.lines, [
    { name: 'sync_offset_ms', value: 120, unit: 'ms', tool: 'syncstub', tool_version: null },
    { name: 'sync_confidence', value: 7.2, unit: 'score', tool: 'syncstub', tool_version: null },
  ])
  assert.deepEqual(sb.calls(), ['syncstub', 'clip=' + clip])
})

test('syncnet converts frames to ms with the frame rate ffprobe reports', () => {
  const sb = sandbox({
    syncstub: 'echo "AV offset: -2"; echo "Confidence: 5"',
    ffprobe: 'echo \'{"streams":[{"avg_frame_rate":"50/1","r_frame_rate":"50/1"}]}\'',
  })
  write(sb, 'clip.mp4', 'pretend clip')
  const r = check(sb, ['syncnet', 'clip.mp4'], { BRIGADE_MEDIA_SYNCNET_CMD: 'syncstub' })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.lines[0].value, -40)
  assert.deepEqual(sb.calls(), ['syncstub', 'ffprobe'])
})

test('syncnet output it cannot read exits 2 with no value', () => {
  const sb = sandbox({ syncstub: 'echo "something went sideways"' })
  write(sb, 'clip.mp4', 'pretend clip')
  const r = check(sb, ['syncnet', 'clip.mp4'], { BRIGADE_MEDIA_SYNCNET_CMD: 'syncstub' })
  assert.equal(r.code, 2)
  assert.deepEqual(r.lines, [])
  assert.match(r.stderr, /AV offset/)
})

test('syncnet with no command set, or a command not on PATH, is unavailable', () => {
  const sb = sandbox()
  write(sb, 'clip.mp4', 'pretend clip')
  const unset = check(sb, ['syncnet', 'clip.mp4'], { BRIGADE_MEDIA_SYNCNET_CMD: '' })
  assert.equal(unset.code, 3)
  assert.deepEqual(unset.lines, [{ name: 'sync_offset_ms', unavailable: 'no lip sync command set in stationSettings.media.adapters.syncnet' }])
  const missing = check(sb, ['syncnet', 'clip.mp4'], { BRIGADE_MEDIA_SYNCNET_CMD: 'no-such-syncnet --run' })
  assert.equal(missing.code, 3)
  assert.equal(missing.lines[0].name, 'sync_offset_ms')
  assert.match(missing.lines[0].unavailable, /no-such-syncnet/)
})

test('identity reads a bare number or a similarity object and passes both images', () => {
  const sb = sandbox({
    idnum: 'echo "a=$(basename "$IMAGE_A") b=$(basename "$IMAGE_B")" >> "$STUB_LOG"; echo 0.83',
    idjson: 'echo \'{"similarity": -0.25}\'',
  })
  write(sb, 'ref.png', 'pretend image')
  write(sb, 'cand.png', 'pretend image')
  const num = check(sb, ['identity', 'ref.png', 'cand.png'], { BRIGADE_MEDIA_IDENTITY_CMD: 'idnum' })
  assert.equal(num.code, 0, num.stderr)
  assert.deepEqual(num.lines, [{ name: 'identity_similarity', value: 0.83, unit: 'cosine', tool: 'idnum', tool_version: null }])
  assert.deepEqual(sb.calls(), ['idnum', 'a=ref.png b=cand.png'])
  const json = check(sb, ['identity', 'ref.png', 'cand.png'], { BRIGADE_MEDIA_IDENTITY_CMD: 'idjson' })
  assert.equal(json.code, 0, json.stderr)
  assert.equal(json.lines[0].value, -0.25)
})

test('identity refuses a value outside -1 to 1 or output it cannot read', () => {
  const sb = sandbox({ idhigh: 'echo 1.5', idtext: 'echo looks alike' })
  write(sb, 'ref.png', 'pretend image')
  write(sb, 'cand.png', 'pretend image')
  for (const cmd of ['idhigh', 'idtext']) {
    const r = check(sb, ['identity', 'ref.png', 'cand.png'], { BRIGADE_MEDIA_IDENTITY_CMD: cmd })
    assert.equal(r.code, 2, cmd)
    assert.deepEqual(r.lines, [])
  }
})

test('identity with no command set is unavailable', () => {
  const sb = sandbox()
  write(sb, 'ref.png', 'pretend image')
  write(sb, 'cand.png', 'pretend image')
  const r = check(sb, ['identity', 'ref.png', 'cand.png'], { BRIGADE_MEDIA_IDENTITY_CMD: '' })
  assert.equal(r.code, 3)
  assert.deepEqual(r.lines, [{ name: 'identity_similarity', unavailable: 'no identity command set in stationSettings.media.adapters.identity' }])
})

test('identity with a clip but no ffmpeg on PATH is unavailable', () => {
  const sb = sandbox({ idnum: 'echo 0.9' })
  write(sb, 'ref.png', 'pretend image')
  write(sb, 'take.mp4', 'pretend clip')
  const r = check(sb, ['identity', 'ref.png', 'take.mp4'], { BRIGADE_MEDIA_IDENTITY_CMD: 'idnum' })
  assert.equal(r.code, 3)
  assert.deepEqual(r.lines, [{ name: 'identity_similarity', unavailable: 'ffmpeg not found on PATH' }])
  assert.deepEqual(sb.calls(), [])
})

test('identity with a clip hands the command its middle frame as a png', (t) => {
  const find = (p) => (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, p)).find((f) => fs.existsSync(f))
  const ffmpeg = find('ffmpeg')
  const ffprobe = find('ffprobe')
  if (!ffmpeg || !ffprobe) {
    if (ALLOW_SKIP) return t.skip('ffmpeg or ffprobe is not on PATH')
    assert.fail('ffmpeg and ffprobe must be on PATH (set STATIONS_ALLOW_SKIP=1 to skip)')
  }
  const sb = sandbox({ idnum: '[ -s "$IMAGE_B" ] && echo "png=$(basename "$IMAGE_B")" >> "$STUB_LOG"; echo 0.9' })
  for (const tool of [ffmpeg, ffprobe]) fs.symlinkSync(tool, path.join(sb.bin, path.basename(tool)))
  write(sb, 'ref.png', 'pretend image')
  const clip = path.join(sb.box, 'take.mp4')
  const made = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip], { encoding: 'utf8' })
  assert.equal(made.status, 0, made.stderr)
  const r = check(sb, ['identity', 'ref.png', 'take.mp4'], { BRIGADE_MEDIA_IDENTITY_CMD: 'idnum' })
  assert.equal(r.code, 0, r.stderr)
  assert.equal(r.lines[0].value, 0.9)
  assert.deepEqual(sb.calls(), ['idnum', 'png=middle.png'])
})

test('the adapters module names no network or install words', () => {
  const source = fs.readFileSync(ADAPTERS, 'utf8')
  const hit = source.match(/\b(https?|net|dgram|fetch|curl|wget|download)\b|pip install/i)
  assert.equal(hit, null, 'found ' + (hit && hit[0]))
})
