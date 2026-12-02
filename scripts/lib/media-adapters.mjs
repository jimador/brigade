// Optional checks that lean on a local model: word error rate from a local Whisper, lip sync
// offset from a lip sync model, and identity similarity from an image embedding model. Each
// one runs a program on this machine and never calls a hosted service. When the program is
// missing, the check prints an unavailable line and exits 3 so the station can carry on.
//
//   brigade-media-check wer <clip or audio> --script <text file> [--transcript <text file>]
//   brigade-media-check syncnet <clip>
//   brigade-media-check identity <reference image> <image or clip>
//
// Exit codes: 0 measured, 2 usage error or output that could not be read, 3 unavailable.
// These checks print values only; the thresholds live in the station config.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  EXIT, UsageError, parseFlags, metricLine, unavailableLine, which, mediaSetting, printLine,
} from './media-metrics.mjs'
import { expandPluginRoot } from './plugin-root.mjs'

const WHISPER_MODEL = 'mlx-community/whisper-large-v3-turbo'
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi'])

export async function run(command, argv) {
  if (command === 'wer') return runWer(argv)
  if (command === 'syncnet') return runSyncnet(argv)
  if (command === 'identity') return runIdentity(argv)
  throw new UsageError('unknown adapter command ' + command)
}

// Word error rate: how many word edits (swaps, insertions, deletions) turn the reference into
// the hypothesis, divided by the number of reference words. Both sides are lowercased and
// stripped of punctuation first, so "Mat." and "mat" count as the same word. Returns null
// when the reference has no words, since the rate means nothing then.
export function wer(reference, hypothesis) {
  const ref = words(reference)
  const hyp = words(hypothesis)
  if (ref.length === 0) return null
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j)
  for (let i = 1; i <= ref.length; i++) {
    const cur = [i]
    for (let j = 1; j <= hyp.length; j++) {
      const swap = prev[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)
      cur[j] = Math.min(swap, prev[j] + 1, cur[j - 1] + 1)
    }
    prev = cur
  }
  return prev[hyp.length] / ref.length
}

function words(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter(Boolean)
}

function runWer(argv) {
  const { flags, positional } = parseFlags(argv)
  onlyFlags('wer', flags, ['script', 'transcript'])
  if (positional.length !== 1) throw new UsageError('usage: wer <clip or audio> --script <text file> [--transcript <text file>]')
  if (flags.script === undefined) throw new UsageError('wer needs --script <text file>')
  const reference = readText(flags.script, 'script')
  if (words(reference).length === 0) throw new UsageError('the script has no words to compare against')

  if (flags.transcript !== undefined) {
    const hypothesis = readText(flags.transcript, 'transcript')
    printLine(metricLine('wer', wer(reference, hypothesis), { tool: 'brigade-media-check' }))
    return EXIT.ok
  }

  const clip = existingFile(positional[0], 'clip')
  const program = process.env.BRIGADE_MEDIA_WHISPER || 'mlx_whisper'
  const resolved = which(program)
  if (!resolved) {
    printLine(unavailableLine('wer', program + ' not found on PATH'))
    return EXIT.unavailable
  }

  // Whisper writes its transcript to <output dir>/<clip name without extension>.txt.
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-wer-'))
  try {
    const r = spawnSync(resolved, [clip, '--model', WHISPER_MODEL, '--output-format', 'txt', '--output-dir', outDir], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    })
    if (r.error || r.status !== 0) {
      return unreadable('wer', program + ' failed' + tail(r))
    }
    const txt = path.join(outDir, path.parse(clip).name + '.txt')
    if (!fs.existsSync(txt)) return unreadable('wer', program + ' wrote no transcript at ' + txt)
    const hypothesis = fs.readFileSync(txt, 'utf8')
    // mlx_whisper has no version flag; the model id is what decides the transcript, so the
    // line records that instead.
    printLine(metricLine('wer', wer(reference, hypothesis), { tool: path.basename(program), toolVersion: WHISPER_MODEL }))
    return EXIT.ok
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true })
  }
}

function runSyncnet(argv) {
  const { flags, positional } = parseFlags(argv)
  onlyFlags('syncnet', flags, [])
  if (positional.length !== 1) throw new UsageError('usage: syncnet <clip>')
  const clip = existingFile(positional[0], 'clip')

  const cmd = adapterCommand('syncnet', 'BRIGADE_MEDIA_SYNCNET_CMD', 'sync_offset_ms', 'lip sync')
  if (!cmd.ok) return EXIT.unavailable

  const r = spawnSync('/bin/sh', ['-c', cmd.command], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MEDIA_CLIP: clip },
  })
  if (r.error || r.status !== 0) return unreadable('syncnet', 'the lip sync command failed' + tail(r))

  // syncnet_python prints "AV offset: 3" (in frames) and "Confidence: 7.2".
  const text = String(r.stdout || '') + '\n' + String(r.stderr || '')
  const offset = /AV offset:\s*(-?\d+(?:\.\d+)?)/i.exec(text)
  const confidence = /Confidence:\s*(-?\d+(?:\.\d+)?)/i.exec(text)
  if (!offset || !confidence) {
    return unreadable('syncnet', 'could not find "AV offset:" and "Confidence:" in the lip sync output')
  }
  const fps = clipFps(clip)
  const offsetMs = Math.round((Number(offset[1]) * 1000 / fps) * 100) / 100
  printLine(metricLine('sync_offset_ms', offsetMs, { tool: cmd.tool }))
  printLine(metricLine('sync_confidence', Number(confidence[1]), { tool: cmd.tool }))
  return EXIT.ok
}

function runIdentity(argv) {
  const { flags, positional } = parseFlags(argv)
  onlyFlags('identity', flags, [])
  if (positional.length !== 2) throw new UsageError('usage: identity <reference image> <image or clip>')
  const reference = existingFile(positional[0], 'reference image')
  const candidate = existingFile(positional[1], 'image or clip')

  const cmd = adapterCommand('identity', 'BRIGADE_MEDIA_IDENTITY_CMD', 'identity_similarity', 'identity')
  if (!cmd.ok) return EXIT.unavailable

  let work = null
  try {
    let image = candidate
    if (VIDEO_EXTENSIONS.has(path.extname(candidate).toLowerCase())) {
      // A clip is judged by its middle frame.
      const ffmpeg = which('ffmpeg')
      if (!ffmpeg) {
        printLine(unavailableLine('identity_similarity', 'ffmpeg not found on PATH'))
        return EXIT.unavailable
      }
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-identity-'))
      image = path.join(work, 'middle.png')
      const middle = (clipDuration(candidate) || 0) / 2
      const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', String(middle), '-i', candidate, '-frames:v', '1', image], {
        encoding: 'utf8',
      })
      if (r.status !== 0 || !fs.existsSync(image)) return unreadable('identity', 'ffmpeg could not take a frame from the clip' + tail(r))
    }

    const r = spawnSync('/bin/sh', ['-c', cmd.command], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, IMAGE_A: reference, IMAGE_B: image },
    })
    if (r.error || r.status !== 0) return unreadable('identity', 'the identity command failed' + tail(r))
    const value = parseSimilarity(r.stdout)
    if (value === null) {
      return unreadable('identity', 'the identity command must print a number from -1 to 1 or {"similarity": n}, got ' + JSON.stringify(String(r.stdout).trim().slice(0, 200)))
    }
    printLine(metricLine('identity_similarity', value, { tool: cmd.tool }))
    return EXIT.ok
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true })
  }
}

// A bare number or { "similarity": n }, inside [-1, 1]. Anything else is null.
function parseSimilarity(stdout) {
  const text = String(stdout || '').trim()
  let value = null
  if (/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(text)) value = Number(text)
  else {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && typeof parsed.similarity === 'number') value = parsed.similarity
    } catch {
      value = null
    }
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -1 || value > 1) return null
  return value
}

// The configured command for an adapter. An empty setting, or a command whose program is not
// on PATH, prints the unavailable line and reports not ok.
function adapterCommand(setting, envName, metric, label) {
  // The setting may name the plugin's own scripts through ${CLAUDE_PLUGIN_ROOT}, which is often
  // unset when this runs from an agent's shell, so it is swapped for the plugin folder here.
  const command = expandPluginRoot(String(mediaSetting('adapters.' + setting, envName) || '').trim())
  if (!command) {
    printLine(unavailableLine(metric, 'no ' + label + ' command set in stationSettings.media.adapters.' + setting))
    return { ok: false }
  }
  const first = command.split(/\s+/)[0].replace(/^["']|["']$/g, '')
  if (!which(first)) {
    printLine(unavailableLine(metric, first + ' not found on PATH'))
    return { ok: false }
  }
  return { ok: true, command, tool: first }
}

// Frame rate from ffprobe, or 25 when ffprobe is missing or cannot say.
function clipFps(clip) {
  const ffprobe = which('ffprobe')
  if (!ffprobe) return 25
  const r = spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate', '-of', 'json', clip], { encoding: 'utf8' })
  try {
    const stream = JSON.parse(r.stdout).streams[0]
    for (const text of [stream.avg_frame_rate, stream.r_frame_rate]) {
      const [a, b] = String(text).split('/').map(Number)
      const fps = b === undefined ? a : a / b
      if (Number.isFinite(fps) && fps > 0) return fps
    }
  } catch {
    // falls through to the default
  }
  return 25
}

function clipDuration(clip) {
  const ffprobe = which('ffprobe')
  if (!ffprobe) return null
  const r = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', clip], { encoding: 'utf8' })
  const n = Number(String(r.stdout || '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

function onlyFlags(command, flags, allowed) {
  for (const key of Object.keys(flags)) {
    if (!allowed.includes(key)) throw new UsageError(command + ' does not take --' + key)
  }
}

function existingFile(given, label) {
  const full = path.resolve(given)
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new UsageError('no ' + label + ' at ' + given)
  return full
}

function readText(given, label) {
  try {
    return fs.readFileSync(path.resolve(given), 'utf8')
  } catch {
    throw new UsageError('cannot read the ' + label + ' file ' + given)
  }
}

// Output a check could not read: say why on stderr, print no value, exit 2.
function unreadable(command, message) {
  process.stderr.write('brigade-media-check ' + command + ': ' + message + '\n')
  return EXIT.usage
}

function tail(r) {
  if (r.error) return ': ' + r.error.message
  const last = String(r.stderr || r.stdout || '').trim().split('\n').pop()
  return last ? ': ' + last : ' (exit ' + r.status + ')'
}
