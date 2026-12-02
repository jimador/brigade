// The qa check: measures a clip with ffprobe and ffmpeg and holds each measurement against
// the threshold the spec gives for it. It only measures; the model based checks (word error
// rate, lip sync, identity) live in their own subcommands.
//
//   brigade-media-check qa <clip> --spec <inline JSON or path to a JSON file> [--cmd <recipe command>]
//
// Prints one JSON metric line per spec entry, plus a frame_rate_chain line when --cmd is given.
// Exits 0 when every line passes, 1 when any fails, 2 on a usage error or a clip the tools
// cannot read, and 3 when ffmpeg or ffprobe is missing.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  EXIT, UsageError, parseFlags, thresholdProblem, metricLine, unavailableLine,
  which, ffmpegVersion, printLine,
} from './media-metrics.mjs'

// The metrics qa can measure, and which tool measures each one.
const QA_METRICS = {
  width: 'ffprobe',
  height: 'ffprobe',
  fps: 'ffprobe',
  frames: 'ffprobe',
  duration_s: 'ffprobe',
  black_frames: 'ffmpeg',
  frozen_frames: 'ffmpeg',
  cuts: 'ffmpeg',
  loudness_lufs: 'ffmpeg',
  true_peak_dbtp: 'ffmpeg',
}

// Metrics that need a local model rather than ffmpeg, and the subcommand that checks them.
const OTHER_SUBCOMMAND = {
  wer: 'wer',
  sync_offset_ms: 'syncnet',
  sync_confidence: 'syncnet',
  identity_similarity: 'identity',
}

// Detector settings. Black means at least two frames of near black picture; frozen means
// a tenth of a second with almost no change between frames; a cut is a frame whose scene
// change score is above 0.4.
const BLACK_FILTER = 'blackdetect=d=0.04:pix_th=0.10'
const FREEZE_FILTER = 'freezedetect=n=0.003:d=0.1'
const CUT_FILTER = "select='gt(scene,0.4)',showinfo"

const USAGE = 'qa <clip> --spec <json or file> [--cmd <recipe command>]'

export async function run(command, argv) {
  const { flags, positional } = parseFlags(argv)
  for (const key of Object.keys(flags)) {
    if (key !== 'spec' && key !== 'cmd') throw new UsageError('qa does not take --' + key + '; usage: ' + USAGE)
  }
  if (positional.length !== 1) throw new UsageError('qa needs exactly one clip; usage: ' + USAGE)
  if (flags.spec === undefined) throw new UsageError('qa needs --spec; usage: ' + USAGE)

  const spec = readSpec(flags.spec)
  const names = Object.keys(spec)
  if (names.length === 0 && flags.cmd === undefined) throw new UsageError('the spec names no metrics')
  for (const name of names) {
    if (OTHER_SUBCOMMAND[name]) {
      throw new UsageError(name + ' is not measured by qa; use brigade-media-check ' + OTHER_SUBCOMMAND[name])
    }
    if (!QA_METRICS[name]) {
      throw new UsageError('unknown metric ' + JSON.stringify(name) + '; qa measures ' + Object.keys(QA_METRICS).join(', '))
    }
    const problem = thresholdProblem(name, spec[name])
    if (problem) throw new UsageError(problem)
  }

  const clip = path.resolve(positional[0])
  if (!fs.existsSync(clip) || !fs.statSync(clip).isFile()) throw new UsageError('no clip at ' + positional[0])

  const ffmpeg = which('ffmpeg')
  const ffprobe = which('ffprobe')
  if (!ffmpeg || !ffprobe) {
    printLine(unavailableLine('qa', (ffmpeg ? 'ffprobe' : 'ffmpeg') + ' not found on PATH'))
    return EXIT.unavailable
  }

  const values = {}
  if (names.length > 0) {
    const info = probe(ffprobe, clip)
    Object.assign(values, info.values)
    const wanted = new Set(names)
    Object.assign(values, analyse(ffmpeg, clip, info, wanted))
  }

  const versions = {}
  const versionOf = (tool) => {
    if (!(tool in versions)) versions[tool] = ffmpegVersion(tool === 'ffprobe' ? ffprobe : ffmpeg)
    return versions[tool]
  }

  let failed = false
  for (const name of names) {
    const tool = QA_METRICS[name]
    const value = values[name] === undefined ? null : values[name]
    const line = metricLine(name, value, { tool, toolVersion: versionOf(tool), threshold: spec[name] })
    if (!line.pass) failed = true
    printLine(line)
  }

  if (flags.cmd !== undefined) {
    // Motion interpolation invents frames, so a recipe that changes frame rate with it is
    // refused. Dropping or repeating frames (the fps filter) is fine.
    const interpolates = /minterpolate/i.test(flags.cmd)
    const line = {
      name: 'frame_rate_chain',
      value: interpolates ? 'minterpolate' : 'ok',
      unit: 'check',
      tool: 'brigade-media-check',
      tool_version: null,
      pass: !interpolates,
    }
    if (!line.pass) failed = true
    printLine(line)
  }

  return failed ? EXIT.failed : EXIT.ok
}

// The spec is inline JSON when it looks like an object, otherwise a path to a JSON file.
function readSpec(raw) {
  let text = raw
  if (!raw.trim().startsWith('{')) {
    try {
      text = fs.readFileSync(path.resolve(raw), 'utf8')
    } catch {
      throw new UsageError('cannot read the spec file ' + raw)
    }
  }
  let spec
  try {
    spec = JSON.parse(text)
  } catch (err) {
    throw new UsageError('the spec is not valid JSON: ' + err.message)
  }
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new UsageError('the spec must be a JSON object of metric ids to thresholds')
  }
  return spec
}

// Picture size, frame rate, frame count and duration from ffprobe, plus whether the clip has
// video and audio at all.
function probe(ffprobe, clip) {
  const r = spawnSync(ffprobe, [
    '-v', 'error',
    '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,r_frame_rate,nb_frames,duration:format=duration',
    '-of', 'json', clip,
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  let data
  try {
    if (r.status !== 0) throw new Error('exit ' + r.status)
    data = JSON.parse(r.stdout)
  } catch {
    throw new UsageError('ffprobe could not read ' + clip + (r.stderr ? ': ' + r.stderr.trim().split('\n').pop() : ''))
  }
  const streams = Array.isArray(data.streams) ? data.streams : []
  const video = streams.find((s) => s.codec_type === 'video')
  const hasAudio = streams.some((s) => s.codec_type === 'audio')
  const duration = num((data.format && data.format.duration) || (video && video.duration))
  const values = { duration_s: duration === null ? null : round(duration, 3) }
  let fps = null
  if (video) {
    values.width = num(video.width)
    values.height = num(video.height)
    fps = rate(video.avg_frame_rate) || rate(video.r_frame_rate)
    values.fps = fps === null ? null : round(fps, 3)
    // Some containers (mkv, webm) do not record a frame count, so it falls back to
    // duration times frame rate.
    const counted = num(video.nb_frames)
    values.frames = counted !== null ? counted : (fps !== null && duration !== null ? Math.round(duration * fps) : null)
  }
  return { values, hasVideo: Boolean(video), hasAudio, fps, duration }
}

// One ffmpeg pass that runs only the detectors the spec asks for. The video detectors are
// chained, so black and freeze detection see every frame before the cut selector drops all
// but the cuts.
function analyse(ffmpeg, clip, info, wanted) {
  const out = {}
  const video = []
  if (info.hasVideo) {
    if (wanted.has('black_frames')) video.push(BLACK_FILTER)
    if (wanted.has('frozen_frames')) video.push(FREEZE_FILTER)
    if (wanted.has('cuts')) video.push(CUT_FILTER)
  }
  const audio = info.hasAudio && (wanted.has('loudness_lufs') || wanted.has('true_peak_dbtp'))
  if (video.length === 0 && !audio) return out

  const args = ['-hide_banner', '-nostats', '-nostdin', '-i', clip]
  if (video.length > 0) args.push('-map', '0:v:0', '-vf', video.join(','))
  if (audio) args.push('-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=verbose')
  args.push('-f', 'null', '-')
  const r = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (r.status !== 0) {
    throw new UsageError('ffmpeg could not analyse ' + clip + ': ' + String(r.stderr || '').trim().split('\n').pop())
  }
  const log = String(r.stderr || '')
  const fps = info.fps || 0

  if (video.includes(BLACK_FILTER)) {
    let seconds = 0
    for (const m of log.matchAll(/black_duration:\s*([\d.]+)/g)) seconds += Number(m[1])
    out.black_frames = Math.round(seconds * fps)
  }
  if (video.includes(FREEZE_FILTER)) out.frozen_frames = Math.round(frozenSeconds(log, info.duration) * fps)
  if (video.includes(CUT_FILTER)) {
    out.cuts = (log.match(/Parsed_showinfo_\d+ @ [^\]]*\]\s+n:\s*\d+/g) || []).length
  }
  if (audio) Object.assign(out, loudness(log))
  return out
}

// Adds up the frozen stretches. A freeze that runs to the end of the clip gets a start but
// no duration, so it lasts until the clip ends.
function frozenSeconds(log, clipDuration) {
  let total = 0
  let open = null
  for (const m of log.matchAll(/freezedetect\.freeze_(start|duration):\s*([\d.]+)/g)) {
    if (m[1] === 'start') open = Number(m[2])
    else {
      total += Number(m[2])
      open = null
    }
  }
  if (open !== null && clipDuration !== null) total += Math.max(0, clipDuration - open)
  return total
}

// Integrated loudness and true peak from the summary ebur128 prints when it finishes.
// Silence reads as -inf, which has no number, so it comes back as null.
function loudness(log) {
  const at = log.lastIndexOf('Summary:')
  const summary = at === -1 ? '' : log.slice(at)
  const integrated = /I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(summary)
  const peakAt = summary.indexOf('True peak:')
  const peak = peakAt === -1 ? null : /Peak:\s*(-?[\d.]+|-inf)\s*dB/.exec(summary.slice(peakAt))
  return {
    loudness_lufs: integrated ? num(integrated[1]) : null,
    true_peak_dbtp: peak ? num(peak[1]) : null,
  }
}

function num(v) {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// A frame rate written as a fraction, like 24000/1001.
function rate(text) {
  if (!text || typeof text !== 'string') return null
  const [a, b] = text.split('/').map(Number)
  const value = b === undefined ? a : a / b
  return Number.isFinite(value) && value > 0 ? value : null
}

function round(n, places) {
  const f = 10 ** places
  return Math.round(n * f) / f
}
