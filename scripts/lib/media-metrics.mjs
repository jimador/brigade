// The media station's metric table and the small helpers every media check shares.
//
// Each metric has a unit and a direction, which says how a threshold reads:
//   max     the value must be at or under the threshold
//   min     the value must be at or over the threshold
//   maxAbs  the value's size, ignoring its sign, must be at or under the threshold
//   equal   the value must match the threshold (fps within 0.01, everything else exactly)
//   range   the threshold is [low, high] and the value must sit inside it
//   target  the threshold is [target, tolerance] and the value must be within tolerance of target
//
// This table is the one place the ids, units and directions are written down. The media
// station's config, its quality bar and its docs all name metrics from it, and a test checks
// that they agree.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const METRICS = Object.freeze({
  wer: { unit: 'ratio', direction: 'max', about: 'word error rate of the transcript against the script' },
  sync_offset_ms: { unit: 'ms', direction: 'maxAbs', about: 'how far the sound sits from the lips' },
  sync_confidence: { unit: 'score', direction: 'min', about: 'how sure the lip sync model is about the offset' },
  identity_similarity: { unit: 'cosine', direction: 'min', about: 'how close the subject looks to its reference' },
  loudness_lufs: { unit: 'LUFS', direction: 'target', about: 'integrated loudness' },
  true_peak_dbtp: { unit: 'dBTP', direction: 'max', about: 'the highest true peak' },
  black_frames: { unit: 'count', direction: 'max', about: 'frames that are black' },
  frozen_frames: { unit: 'count', direction: 'max', about: 'frames that repeat the one before' },
  cuts: { unit: 'count', direction: 'max', about: 'scene cuts inside what should be one shot' },
  fps: { unit: 'fps', direction: 'equal', about: 'frame rate' },
  frames: { unit: 'count', direction: 'equal', about: 'frame count' },
  duration_s: { unit: 's', direction: 'range', about: 'duration' },
  width: { unit: 'px', direction: 'equal', about: 'picture width' },
  height: { unit: 'px', direction: 'equal', about: 'picture height' },
})

export const METRIC_IDS = Object.freeze(Object.keys(METRICS))

// Whether a threshold has the right shape for the metric's direction. Returns an error
// message, or null when the threshold is fine.
export function thresholdProblem(name, threshold) {
  const m = METRICS[name]
  if (!m) return 'unknown metric ' + JSON.stringify(name)
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
  if (typeof threshold === 'string') {
    return parseRange(threshold) ? null : name + ' threshold string must read low..high, like -17..-15'
  }
  // { min, max } works for every metric, the same form a quality bar's metric gates use.
  if (threshold && typeof threshold === 'object' && !Array.isArray(threshold)) {
    const keys = Object.keys(threshold)
    if (!keys.length || !keys.every((k) => (k === 'min' || k === 'max') && isNum(threshold[k]))) {
      return name + ' threshold object takes only numeric min and max'
    }
    if (keys.length === 2 && threshold.min > threshold.max) return name + ' threshold has min above max'
    return null
  }
  if (m.direction === 'range' || m.direction === 'target') {
    if (!Array.isArray(threshold) || threshold.length !== 2 || !threshold.every(isNum)) {
      return name + ' needs a threshold of two numbers, ' + (m.direction === 'range' ? '[low, high]' : '[target, tolerance]')
    }
    if (m.direction === 'range' && threshold[0] > threshold[1]) return name + ' range has low above high'
    if (m.direction === 'target' && threshold[1] < 0) return name + ' tolerance must not be negative'
    return null
  }
  if (!isNum(threshold)) return name + ' needs a number as its threshold'
  return null
}

// True when the value meets the threshold for that metric. A missing value never passes.
export function passes(name, value, threshold) {
  const m = METRICS[name]
  if (!m || thresholdProblem(name, threshold)) return false
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (typeof threshold === 'string') {
    const [low, high] = parseRange(threshold)
    return value >= low && value <= high
  }
  if (threshold && typeof threshold === 'object' && !Array.isArray(threshold)) {
    return (threshold.min === undefined || value >= threshold.min) && (threshold.max === undefined || value <= threshold.max)
  }
  switch (m.direction) {
    case 'max': return value <= threshold
    case 'min': return value >= threshold
    case 'maxAbs': return Math.abs(value) <= threshold
    case 'equal': return name === 'fps' ? Math.abs(value - threshold) < 0.01 : value === threshold
    case 'range': return value >= threshold[0] && value <= threshold[1]
    case 'target': return Math.abs(value - threshold[0]) <= threshold[1]
    default: return false
  }
}

// A threshold written as text, "low..high", which is how the station config spells a range
// (config thresholds are numbers or strings). Returns [low, high] or null.
export function parseRange(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(text))
  if (!m) return null
  const low = Number(m[1])
  const high = Number(m[2])
  return low <= high ? [low, high] : null
}

// One metric line, in the shape the recipe ledger and the proxies read.
export function metricLine(name, value, { tool, toolVersion, threshold } = {}) {
  const line = { name, value, unit: METRICS[name] ? METRICS[name].unit : null, tool: tool || null, tool_version: toolVersion || null }
  if (threshold !== undefined) line.pass = passes(name, value, threshold)
  return line
}

// The line a check prints when the local tool it needs is missing. Callers exit 3 after it.
export function unavailableLine(name, reason) {
  return { name, unavailable: reason }
}

export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2, unavailable: 3 })

// The full path of a program on PATH, or null. Never runs a shell.
export function which(program) {
  if (!program) return null
  if (program.includes('/')) return isExecutable(program) ? path.resolve(program) : null
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, program)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

function isExecutable(file) {
  try {
    const st = fs.statSync(file)
    if (!st.isFile()) return false
    fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

// The first line a tool prints for --version (or -version for ffmpeg-style tools), or
// "unknown" when it prints nothing useful.
export function toolVersion(program, flag = '--version') {
  try {
    const r = spawnSync(program, [flag], { encoding: 'utf8', timeout: 10000 })
    const first = String(r.stdout || r.stderr || '').split(/\r?\n/).find((l) => l.trim())
    return first ? first.trim().slice(0, 200) : 'unknown'
  } catch {
    return 'unknown'
  }
}

// The ffmpeg version number, like 9.0.2, read from the banner.
export function ffmpegVersion(program = 'ffmpeg') {
  const line = toolVersion(program, '-version')
  const m = /version\s+(\S+)/.exec(line)
  return m ? m[1] : line
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_SCRIPT = path.resolve(HERE, '..', 'brigade-config')

// Reads one media station setting through brigade-config, the only way Brigade reads config.
// An environment variable wins when it is set, so tests and one-off runs can point a check at
// a stub. Returns '' when the setting is empty or brigade-config cannot answer.
export function mediaSetting(name, envName) {
  if (envName && process.env[envName] !== undefined) return process.env[envName]
  const value = mediaSettingValue(name)
  return typeof value === 'string' ? value : ''
}

// Reads one media station setting as its JSON value (a number stays a number), or undefined
// when brigade-config cannot answer.
export function mediaSettingValue(name) {
  try {
    const out = execFileSync(process.execPath, [CONFIG_SCRIPT, 'get', 'stationSettings.media.' + name, '--station', 'media', '--json'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000,
    })
    return JSON.parse(out).value
  } catch {
    return undefined
  }
}

// A tiny flag reader: --name value pairs plus positional arguments. Flags listed in
// booleans take no value.
export function parseFlags(argv, booleans = []) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
      if (booleans.includes(key)) flags[key] = true
      else if (eq !== -1) flags[key] = arg.slice(eq + 1)
      else {
        if (i + 1 >= argv.length) throw new UsageError('--' + key + ' needs a value')
        flags[key] = argv[++i]
      }
    } else positional.push(arg)
  }
  return { flags, positional }
}

export class UsageError extends Error {}

export function printLine(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}
