// The media station's two corrections: sync-offset slides the picture against the sound, and
// beat-align stretches music so its beats land on given marks. Both are measured (they take
// their numbers from a JSON file, never from a guess), deterministic (fixed encoder settings,
// no timestamps or tool banners in the output) and bounded (they refuse, exit 2 and write
// nothing when the change would be larger than the caller allowed).
//
// Each prints one JSON line describing the plan it applied, then writes the output file. The
// file is written to a temporary name beside the target and renamed at the end, so a failed
// run never leaves a half-written output behind.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { EXIT, UsageError, parseFlags, printLine, unavailableLine, which } from './media-metrics.mjs'

// Flags that make ffmpeg leave out its version banner, creation times and random ids, so the
// same input always gives the same bytes.
const BITEXACT = ['-map_metadata', '-1', '-fflags', '+bitexact']

export async function run(command, argv) {
  try {
    if (command === 'sync-offset') return syncOffset(argv)
    if (command === 'beat-align') return beatAlign(argv)
    return fail('unknown correction ' + JSON.stringify(command))
  } catch (err) {
    if (err instanceof UsageError) return fail(err.message)
    throw err
  }
}

function fail(message) {
  process.stderr.write('brigade-media-check: ' + message + '\n')
  return EXIT.usage
}

// ---------------------------------------------------------------------------------------------
// sync-offset

function syncOffset(argv) {
  const { flags, positional } = parseFlags(argv)
  if (positional.length !== 2) throw new UsageError('usage: sync-offset <clip> <measurements.json> --max-ms <n> --out <file>')
  const [clip, measurementsFile] = positional
  const maxMs = nonNegative(flags['max-ms'], '--max-ms')
  const out = requireOut(flags.out)
  const windows = readWindows(measurementsFile)
  readableFile(clip, 'clip')

  const ffmpeg = which('ffmpeg')
  if (!ffmpeg) return unavailable('sync-offset')

  const info = probe(clip)
  if (!info.video) throw new UsageError('no picture stream in ' + clip)
  if (!(info.duration > 0)) throw new UsageError('could not read the duration of ' + clip)
  if (!(info.video.fps > 0)) throw new UsageError('could not read the frame rate of ' + clip)

  // offset(t) = a + b*t, in seconds, fitted by least squares over the measured windows.
  const { a, b } = fitLine(windows.map((w) => w.t_s), windows.map((w) => w.offset_ms / 1000))
  // A straight line is largest at one of its ends, so the two ends bound the whole clip.
  const atStart = a
  const atEnd = a + b * info.duration
  const maxCorrectionMs = Math.max(Math.abs(atStart), Math.abs(atEnd)) * 1000
  if (maxCorrectionMs > maxMs) {
    return fail('sync-offset needs up to ' + round(maxCorrectionMs, 3) + ' ms of correction, over --max-ms ' + maxMs + '; wrote nothing')
  }

  // A negative offset would push early frames before zero. Instead, delay the sound by the
  // most negative amount and the picture by that much more, which keeps them lined up.
  const lead = Math.max(0, -Math.min(atStart, atEnd))
  const shift = a + lead
  const videoFilter = "setpts='PTS+(" + num(shift) + '+(' + num(b) + ")*T)/TB',fps=" + info.video.rate
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', clip, ...BITEXACT,
    '-map', '0:v:0', '-filter:v', videoFilter,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-flags:v', '+bitexact']
  if (info.audio) {
    args.push('-map', '0:a:0')
    if (lead > 0) {
      const ms = round(lead * 1000, 3)
      args.push('-filter:a', 'adelay=delays=' + ms + ':all=1', '-flags:a', '+bitexact')
      if (/\.(mp4|m4v|mov)$/i.test(out)) args.push('-c:a', 'aac')
    } else args.push('-c:a', 'copy')
  }
  writeWith(ffmpeg, args, out)

  printLine({
    correction: 'sync-offset',
    offset_ms_at_start: round(atStart * 1000, 3),
    drift_ms_per_s: round(b * 1000, 3),
    max_correction_ms: round(maxCorrectionMs, 3),
    max_ms: maxMs,
    out,
  })
  return EXIT.ok
}

function readWindows(file) {
  const data = readJson(file)
  const windows = data && data.windows
  if (!Array.isArray(windows) || windows.length === 0) throw new UsageError(file + ' needs a non-empty "windows" list')
  for (const w of windows) {
    if (!w || !isNum(w.t_s) || !isNum(w.offset_ms) || w.t_s < 0) {
      throw new UsageError(file + ': each window needs a t_s of zero or more and a numeric offset_ms')
    }
  }
  return windows
}

// Least squares line through the points. One point, or points all at the same time, gives
// a flat line at their average.
export function fitLine(xs, ys) {
  const n = xs.length
  const mx = xs.reduce((s, x) => s + x, 0) / n
  const my = ys.reduce((s, y) => s + y, 0) / n
  let sxx = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2
    sxy += (xs[i] - mx) * (ys[i] - my)
  }
  const b = sxx > 1e-12 ? sxy / sxx : 0
  return { a: my - b * mx, b }
}

// ---------------------------------------------------------------------------------------------
// beat-align

function beatAlign(argv) {
  const { flags, positional } = parseFlags(argv)
  if (positional.length !== 3) throw new UsageError('usage: beat-align <music> <beats.json> <marks.json> --max-stretch <percent> --out <file>')
  const [music, beatsFile, marksFile] = positional
  const maxStretch = nonNegative(flags['max-stretch'], '--max-stretch')
  const out = requireOut(flags.out)
  const beats = readTimes(beatsFile)
  const marks = readTimes(marksFile)
  if (beats.length !== marks.length) throw new UsageError('beats has ' + beats.length + ' times but marks has ' + marks.length)
  readableFile(music, 'music')

  const ffmpeg = which('ffmpeg')
  if (!ffmpeg) return unavailable('beat-align')

  const info = probe(music)
  if (!info.audio) throw new UsageError('no sound stream in ' + music)
  if (!(info.duration > 0)) throw new UsageError('could not read the duration of ' + music)
  const end = info.duration
  if (beats[beats.length - 1] >= end) throw new UsageError('a beat sits at or past the end of the music (' + round(end, 3) + ' s)')

  // Segment i runs from one beat to the next in the music and from one mark to the next in
  // the output. The last segment, after the final beat, keeps its tempo.
  const src = [0, ...beats, end]
  const dst = [0, ...marks, marks[marks.length - 1] + (end - beats[beats.length - 1])]
  const segments = []
  for (let i = 0; i + 1 < src.length; i++) {
    const srcDur = src[i + 1] - src[i]
    const dstDur = dst[i + 1] - dst[i]
    segments.push({ src: [src[i], src[i + 1]], dst: [dst[i], dst[i + 1]], ratio: dstDur / srcDur, stretch: Math.abs(dstDur / srcDur - 1) * 100 })
  }
  const worst = segments.reduce((m, s) => Math.max(m, s.stretch), 0)
  if (worst > maxStretch) {
    return fail('beat-align needs a ' + round(worst, 3) + '% stretch, over --max-stretch ' + maxStretch + '; wrote nothing')
  }

  // Trim each segment by sample number, change its tempo, then pad or cut it to the exact
  // sample count its marks call for. The tempo filter is close but not sample exact, and
  // without that last step its small errors would add up from segment to segment.
  const rate = info.audio.sampleRate
  const parts = []
  const labels = []
  segments.forEach((s, i) => {
    const from = Math.round(s.src[0] * rate)
    const to = Math.round(s.src[1] * rate)
    const want = Math.round(s.dst[1] * rate) - Math.round(s.dst[0] * rate)
    const chain = ['atrim=start_sample=' + from + ':end_sample=' + to, 'asetpts=PTS-STARTPTS']
    if (Math.abs(s.ratio - 1) > 1e-9) chain.push(...tempoChain(1 / s.ratio))
    chain.push('apad=whole_len=' + want, 'atrim=end_sample=' + want, 'asetpts=PTS-STARTPTS')
    parts.push('[s' + i + ']' + chain.join(',') + '[o' + i + ']')
    labels.push('[o' + i + ']')
  })
  const graph = '[0:a:0]asplit=' + segments.length + segments.map((_, i) => '[s' + i + ']').join('') + ';' +
    parts.join(';') + ';' + labels.join('') + 'concat=n=' + segments.length + ':v=0:a=1[out]'
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', music, ...BITEXACT,
    '-filter_complex', graph, '-map', '[out]', '-flags:a', '+bitexact', '-ar', String(rate)]
  if (/\.wav$/i.test(out)) args.push('-c:a', 'pcm_s16le')
  writeWith(ffmpeg, args, out)

  printLine({
    correction: 'beat-align',
    // from_s and to_s are the segment's span in the music; dst_from_s and dst_to_s are where it
    // lands in the output.
    segments: segments.map((s) => ({
      from_s: round(s.src[0], 6), to_s: round(s.src[1], 6),
      dst_from_s: round(s.dst[0], 6), dst_to_s: round(s.dst[1], 6),
      stretch_percent: round(s.stretch, 3),
    })),
    max_stretch: maxStretch,
    out,
  })
  return EXIT.ok
}

function readTimes(file) {
  const data = readJson(file)
  const times = data && data.times_s
  if (!Array.isArray(times) || times.length === 0) throw new UsageError(file + ' needs a non-empty "times_s" list')
  if (!times.every(isNum)) throw new UsageError(file + ': every time must be a number')
  if (times[0] <= 0) throw new UsageError(file + ': times must be after zero')
  for (let i = 1; i < times.length; i++) {
    if (!(times[i] > times[i - 1])) throw new UsageError(file + ': times must be strictly increasing')
  }
  return times
}

// atempo takes factors from 0.5 to 100, so a slower tempo than half speed is split into a
// chain of halvings. Anything that slow is far past a sane bound, but it should still work.
function tempoChain(factor) {
  const chain = []
  let f = factor
  while (f < 0.5) {
    chain.push('atempo=0.5')
    f /= 0.5
  }
  while (f > 100) {
    chain.push('atempo=100')
    f /= 100
  }
  chain.push('atempo=' + num(f))
  return chain
}

// ---------------------------------------------------------------------------------------------
// Shared pieces

function unavailable(name) {
  printLine(unavailableLine(name, 'ffmpeg not found on PATH'))
  return EXIT.unavailable
}

// Duration, frame rate and sample rate of a file. Uses ffprobe when it is there and falls
// back to reading the stream summary ffmpeg prints for a bare -i.
function probe(file) {
  const ffprobe = which('ffprobe')
  if (ffprobe) {
    const r = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,r_frame_rate,sample_rate', '-of', 'json', file], { encoding: 'utf8', timeout: 60000 })
    if (r.status !== 0) throw new UsageError('could not read ' + file + ': ' + String(r.stderr || '').trim().split('\n')[0])
    let data
    try {
      data = JSON.parse(r.stdout)
    } catch {
      throw new UsageError('could not read the ffprobe answer for ' + file)
    }
    const streams = data.streams || []
    const v = streams.find((s) => s.codec_type === 'video')
    const a = streams.find((s) => s.codec_type === 'audio')
    return {
      duration: Number(data.format && data.format.duration),
      video: v ? { rate: v.r_frame_rate, fps: rateValue(v.r_frame_rate) } : null,
      audio: a ? { sampleRate: Number(a.sample_rate) } : null,
    }
  }
  const r = spawnSync(which('ffmpeg'), ['-hide_banner', '-nostdin', '-i', file], { encoding: 'utf8', timeout: 60000 })
  const text = String(r.stderr || '')
  const d = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(text)
  const v = /Stream #[^\n]*Video:[^\n]*?([\d.]+) fps/.exec(text)
  const a = /Stream #[^\n]*Audio:[^\n]*?(\d+) Hz/.exec(text)
  if (!d) throw new UsageError('could not read ' + file)
  return {
    duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    video: /Stream #[^\n]*Video:/.test(text) ? { rate: v ? v[1] : '', fps: v ? Number(v[1]) : 0 } : null,
    audio: /Stream #[^\n]*Audio:/.test(text) ? { sampleRate: a ? Number(a[1]) : 0 } : null,
  }
}

function rateValue(rate) {
  const m = /^(\d+)\/(\d+)$/.exec(String(rate || ''))
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : 0
  return Number(rate) || 0
}

// Runs ffmpeg into a temporary file beside the target, then renames it into place. On a
// failure the temporary file goes and the target is left as it was.
function writeWith(ffmpeg, args, out) {
  const dir = path.dirname(path.resolve(out))
  if (!fs.existsSync(dir)) throw new UsageError('the folder for --out does not exist: ' + dir)
  const ext = path.extname(out)
  const tmp = path.join(dir, '.' + path.basename(out, ext) + '.partial-' + process.pid + ext)
  const r = spawnSync(ffmpeg, [...args, tmp], { encoding: 'utf8', timeout: 600000, maxBuffer: 16 * 1024 * 1024 })
  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true })
    throw new UsageError('ffmpeg could not write ' + out + ': ' + String(r.stderr || r.error || '').trim().split('\n').slice(-3).join(' | '))
  }
  fs.renameSync(tmp, out)
}

function readJson(file) {
  readableFile(file, 'JSON file')
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    throw new UsageError('could not parse ' + file + ': ' + err.message)
  }
}

function readableFile(file, what) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new UsageError(what + ' not found: ' + file)
}

function nonNegative(value, flag) {
  if (value === undefined) throw new UsageError(flag + ' is required')
  const n = Number(value)
  if (value === '' || !Number.isFinite(n) || n < 0) throw new UsageError(flag + ' must be a number of zero or more')
  return n
}

function requireOut(out) {
  if (!out) throw new UsageError('--out is required')
  return out
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v)
}

function round(v, places) {
  const f = 10 ** places
  return Math.round(v * f) / f
}

// A plain decimal for a filter expression: no exponent, enough digits to be exact here.
function num(v) {
  return (Math.abs(v) < 1e-12 ? 0 : v).toFixed(9)
}
