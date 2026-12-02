// The judge command: compares two evidence packs through one lens, using a vision runner that
// lives on this machine, and writes a comparative verdict. Brigade ships no model, so the runner
// is whatever command the media station's judge.localCommand setting (or the
// BRIGADE_JUDGE_LOCAL_CMD environment variable) names.
//
// It judges in one of two modes (judge.mode, or --mode). In pairwise mode the runner sees both
// images at once, labelled only "A" and "B", and picks a side. In separate mode, the default,
// the runner is called once per image and only ever sees that one image: it scores it from 1 to
// 5 on each bar dimension, and this file compares the two sets of scores. A small local model
// tends to favour whichever image it is shown first, and separate mode cannot be tipped by that,
// because neither call knows there is another image.
//
// Either way the runner gets its image or images and a prompt file through environment
// variables, and must answer with one JSON object. An answer that cannot be read is an error
// with no verdict, never a guessed outcome.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { EXIT, UsageError, parseFlags, which, mediaSetting, mediaSettingValue, printLine } from './media-metrics.mjs'
import { parseYaml } from './quality.mjs'
import { expandPluginRoot } from './plugin-root.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_SCRIPT = path.resolve(HERE, '..', 'brigade-config')
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const RUNNER_TIMEOUT_MS = 10 * 60 * 1000
const OUTCOMES = { A: 'WIN', B: 'LOSE', TIE: 'TIE' }
const MODES = ['separate', 'pairwise']
const DEFAULT_MODE = 'separate'
const DEFAULT_TIE_MARGIN = 0.5

// A problem with the inputs or the runner's answer. It ends the run with exit 2 and no verdict.
class JudgeError extends Error {}

export async function run(command, argv) {
  const { flags, positional } = parseFlags(argv)
  if (positional.length) throw new UsageError('judge takes no positional arguments, got ' + JSON.stringify(positional[0]))
  for (const name of ['bar', 'a', 'b', 'lens', 'out']) {
    if (!flags[name]) throw new UsageError('judge needs --' + name)
  }
  const mode = judgeMode(flags)
  const tieMargin = mode === 'separate' ? judgeTieMargin(flags) : null
  try {
    return mode === 'separate' ? judgeSeparately(flags, tieMargin) : judge(flags)
  } catch (err) {
    if (err instanceof JudgeError) {
      process.stderr.write('judge: ' + err.message + '\n')
      return EXIT.usage
    }
    throw err
  }
}

function judge(flags) {
  const dimensions = readBar(flags.bar)
  const imageA = packImage(flags.a, 'A')
  const imageB = packImage(flags.b, 'B')

  const runner = runnerCommand()
  if (runner.unavailable) {
    const line = 'judge unavailable: ' + runner.unavailable + '\n'
    process.stderr.write(line)
    process.stdout.write(line)
    return EXIT.unavailable
  }

  const lens = lensText(flags.lens)
  const prompt = buildPrompt(dimensions, lens, [flags.a, flags.b, imageA, imageB])
  const answer = askRunner(runner.command, prompt, { JUDGE_IMAGE_A: imageA, JUDGE_IMAGE_B: imageB })
  const result = readAnswer(answer, dimensions)

  const outcome = OUTCOMES[result.outcome]
  const losing = result.scores.filter((s) => s.a < s.b)
  if (outcome === 'LOSE' && losing.length === 0) {
    throw new JudgeError('runner chose B but scored B above A on no dimension, so there is nothing to report')
  }

  const model = 'local:' + path.basename(runner.program)
  const text = verdictText({ flags, dimensions, result, outcome, losing, model, program: runner.program })
  fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true })
  fs.writeFileSync(flags.out, text)
  printLine({ judge: 'local', model, outcome, out: flags.out })
  return EXIT.ok
}

// Separate mode: one runner call per side, each with only that side's image and a prompt that
// is the same, byte for byte, for both calls. The verdict compares the two sets of scores.
function judgeSeparately(flags, tieMargin) {
  const dimensions = readBar(flags.bar)
  const written = barWording(flags.bar)
  const imageA = packImage(flags.a, 'A')
  const imageB = packImage(flags.b, 'B')

  const runner = runnerCommand()
  if (runner.unavailable) {
    const line = 'judge unavailable: ' + runner.unavailable + '\n'
    process.stderr.write(line)
    process.stdout.write(line)
    return EXIT.unavailable
  }

  const lens = lensText(flags.lens)
  const prompt = buildSinglePrompt(dimensions, written, lens, [flags.a, flags.b, imageA, imageB])
  const score = (image, side) => {
    try {
      return readSingleAnswer(askRunner(runner.command, prompt, { JUDGE_MODE: 'single', JUDGE_IMAGE: image }, ['JUDGE_IMAGE_A', 'JUDGE_IMAGE_B']), dimensions)
    } catch (err) {
      if (err instanceof JudgeError) throw new JudgeError('scoring pack ' + side + ': ' + err.message)
      throw err
    }
  }
  const result = combineScores(dimensions, score(imageA, 'A'), score(imageB, 'B'), tieMargin)

  const outcome = OUTCOMES[result.outcome]
  const losing = result.scores.filter((s) => s.a < s.b)
  const model = 'local:' + path.basename(runner.program)
  const separate = { tieMargin, meanDifference: result.meanDifference }
  const text = verdictText({ flags, dimensions, result, outcome, losing, model, program: runner.program, separate })
  fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true })
  fs.writeFileSync(flags.out, text)
  printLine({ judge: 'local', model, mode: 'separate', outcome, out: flags.out })
  return EXIT.ok
}

// The mode from --mode, else the judge.mode setting, else separate.
function judgeMode(flags) {
  const picked = flags.mode !== undefined ? flags.mode : mediaSettingValue('judge.mode')
  if (picked === undefined || picked === null || picked === '') return DEFAULT_MODE
  if (!MODES.includes(picked)) throw new UsageError('judge mode must be separate or pairwise, got ' + JSON.stringify(picked))
  return picked
}

// The tie margin from --tie-margin, else the judge.tieMargin setting, else 0.5.
function judgeTieMargin(flags) {
  const picked = flags['tie-margin'] !== undefined ? flags['tie-margin'] : mediaSettingValue('judge.tieMargin')
  if (picked === undefined || picked === null || picked === '') return DEFAULT_TIE_MARGIN
  const margin = typeof picked === 'string' && picked.trim() !== '' ? Number(picked) : picked
  if (typeof margin !== 'number' || !Number.isFinite(margin) || margin < 0) {
    throw new UsageError('judge tie margin must be a number of at least 0, got ' + JSON.stringify(picked))
  }
  return margin
}

// Puts two separate answers side by side. Per dimension, a is A's score and b is B's. A wins
// when the mean of a - b is at least the tie margin, B wins when it is at most minus the
// margin, and anything between is a tie. A zero difference is always a tie, so swapping the
// packs always gives the mirrored outcome. Blockers keep the side they were seen on.
export function combineScores(dimensions, a, b, tieMargin) {
  const scores = dimensions.map((d) => ({ dimension: d.id, a: a.scores.get(d.id), b: b.scores.get(d.id) }))
  // The sum of whole-number differences is exact, so A and B are treated exactly alike.
  const sum = scores.reduce((t, s) => t + (s.a - s.b), 0)
  const needed = tieMargin * scores.length
  let outcome = 'TIE'
  if (sum > 0 && sum >= needed) outcome = 'A'
  else if (sum < 0 && -sum >= needed) outcome = 'B'
  const blockers = [...a.blockers.map((t) => 'A: ' + t), ...b.blockers.map((t) => 'B: ' + t)]
  return { outcome, scores, blockers, meanDifference: sum / scores.length }
}

// --- the quality bar ---------------------------------------------------------------------

// Reads the dimension ids and titles from a bar's frontmatter. Entries may be written block
// style (one key per line) or flow style ({ id: x, title: y }); anything past id and title,
// such as the anchors, is skipped.
export function readBar(file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    throw new JudgeError('cannot read the bar ' + file + ': ' + err.message)
  }
  const dims = barDimensions(text)
  if (dims.length === 0) throw new JudgeError('the bar ' + file + ' has no dimensions')
  const seen = new Set()
  for (const d of dims) {
    if (!d.id) throw new JudgeError('the bar ' + file + ' has a dimension with no id')
    if (seen.has(d.id)) throw new JudgeError('the bar ' + file + ' lists dimension ' + d.id + ' twice')
    seen.add(d.id)
  }
  return dims
}

export function barDimensions(text) {
  const lines = text.split(/\r?\n/)
  if ((lines[0] || '').trim() !== '---') return []
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (end < 0) return []
  const fm = lines.slice(1, end)
  const at = fm.findIndex((l) => /^dimensions\s*:/.test(l))
  if (at < 0) return []

  // dimensions: [ { id: a }, { id: b } ] on one line, or an empty list.
  const inline = stripComment(fm[at].replace(/^dimensions\s*:/, '')).trim()
  if (inline) {
    if (!inline.startsWith('[')) return []
    return splitTopLevel(inline.slice(1, inline.lastIndexOf(']'))).map(flowEntry).filter(Boolean)
  }

  // The block below the key: everything indented, or list dashes at the left edge.
  const block = []
  for (const l of fm.slice(at + 1)) {
    if (l.trim() === '' || /^\s/.test(l) || /^-(\s|$)/.test(l)) block.push(l)
    else break
  }
  const dashIndents = block.map((l) => /^(\s*)-(\s|$)/.exec(l)).filter(Boolean).map((m) => m[1].length)
  if (dashIndents.length === 0) return []
  const dashIndent = Math.min(...dashIndents)

  // Group the block into entries, each starting at a dash with the list's own indent.
  const entries = []
  for (const l of block) {
    const m = /^(\s*)-(\s+|$)(.*)$/.exec(l)
    if (m && m[1].length === dashIndent) entries.push([m[3]])
    else if (entries.length) entries[entries.length - 1].push(l)
  }

  return entries.map((entry) => {
    const first = entry[0].trim()
    if (first.startsWith('{')) return flowEntry([first, ...entry.slice(1).map((l) => l.trim())].join(' '))
    const keyIndent = dashIndent + 2
    const fields = {}
    const take = (s) => {
      const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(s)
      if (kv && !(kv[1] in fields)) fields[kv[1]] = scalar(kv[2])
    }
    take(first)
    for (const l of entry.slice(1)) {
      const indent = /^(\s*)/.exec(l)[1].length
      if (indent === keyIndent) take(l.trim())
    }
    return pick(fields)
  }).filter(Boolean)
}

// The words a single-image judge scores against: each dimension's anchors, by score, and the
// bar's blockers. Read with the same YAML reader brigade-validate uses for bars.
export function barWording(file) {
  let fm
  try {
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/)
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
    fm = parseYaml(lines.slice(1, end).join('\n')) || {}
  } catch (err) {
    throw new JudgeError('cannot read the anchors and blockers in the bar ' + file + ': ' + err.message)
  }
  const anchors = new Map()
  for (const d of Array.isArray(fm.dimensions) ? fm.dimensions : []) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string') continue
    const written = d.anchors && typeof d.anchors === 'object' && !Array.isArray(d.anchors) ? d.anchors : {}
    const list = Object.keys(written)
      .filter((k) => /^[1-5]$/.test(k) && typeof written[k] === 'string' && written[k].trim())
      .sort()
      .map((k) => [Number(k), written[k].trim()])
    anchors.set(d.id, list)
  }
  const blockers = (Array.isArray(fm.blockers) ? fm.blockers : []).filter((b) => typeof b === 'string' && b.trim()).map((b) => b.trim())
  return { anchors, blockers }
}

function flowEntry(raw) {
  const s = raw.trim()
  if (!s.startsWith('{')) return null
  const close = matchingClose(s)
  if (close < 0) return null
  const fields = {}
  for (const part of splitTopLevel(s.slice(1, close))) {
    const colon = topLevelColon(part)
    if (colon < 0) continue
    const key = part.slice(0, colon).trim()
    if (!(key in fields)) fields[key] = scalar(part.slice(colon + 1))
  }
  return pick(fields)
}

function pick(fields) {
  const id = typeof fields.id === 'string' ? fields.id : ''
  const title = typeof fields.title === 'string' && fields.title ? fields.title : id
  return { id, title }
}

// A plain or quoted scalar, without a trailing comment. Nested maps come back as raw text.
function scalar(raw) {
  const s = raw.trim()
  if (s.startsWith('"')) {
    const end = closingQuote(s, 0)
    const body = s.slice(0, end + 1)
    try { return JSON.parse(body) } catch { return body.slice(1, -1) }
  }
  if (s.startsWith("'")) {
    const end = closingQuote(s, 0)
    return s.slice(1, end).replace(/''/g, "'")
  }
  return stripComment(s).trim()
}

function stripComment(s) {
  return s.replace(/(^|\s+)#.*$/, '')
}

// The index of the quote that closes the one at start, honouring backslash escapes in double
// quotes and doubled quotes in single quotes.
function closingQuote(s, start) {
  const q = s[start]
  for (let i = start + 1; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') { i++; continue }
    if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") { i++; continue }
      return i
    }
  }
  return s.length - 1
}

// Walks a flow string and calls visit(i, ch, depth) for each character outside quotes.
function walk(s, visit) {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '"' || ch === "'") { i = closingQuote(s, i); continue }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
    if (visit(i, ch, depth) === false) return
  }
}

function matchingClose(s) {
  let found = -1
  walk(s, (i, ch, depth) => {
    if (ch === '}' && depth === 0) { found = i; return false }
  })
  return found
}

function splitTopLevel(s) {
  const parts = []
  let from = 0
  walk(s, (i, ch, depth) => {
    if (ch === ',' && depth === 0) { parts.push(s.slice(from, i)); from = i + 1 }
  })
  parts.push(s.slice(from))
  return parts.filter((p) => p.trim() !== '')
}

function topLevelColon(s) {
  let found = -1
  walk(s, (i, ch, depth) => {
    if (ch === ':' && depth === 0) { found = i; return false }
  })
  return found
}

// --- the packs and the runner ------------------------------------------------------------

// The one image that stands for a pack: the pack itself when it is an image file, else the
// folder's contact sheet, else its first image by name.
export function packImage(pack, side) {
  let st
  try {
    st = fs.statSync(pack)
  } catch {
    throw new JudgeError('pack ' + side + ' does not exist: ' + pack)
  }
  const isImage = (name) => IMAGE_EXT.has(path.extname(name).toLowerCase())
  if (st.isFile()) {
    if (!isImage(pack)) throw new JudgeError('pack ' + side + ' is not a png, jpg, jpeg or webp image: ' + pack)
    return path.resolve(pack)
  }
  const images = fs.readdirSync(pack, { withFileTypes: true })
    .filter((e) => e.isFile() && isImage(e.name))
    .map((e) => e.name)
    .sort()
  if (images.length === 0) throw new JudgeError('pack ' + side + ' has no image in it: ' + pack)
  const sheet = images.find((n) => /^(contact-sheet|sheet)/i.test(n))
  return path.resolve(pack, sheet || images[0])
}

// The runner command and its program, or the reason there is none to run.
function runnerCommand() {
  // The plugin's own folder stands in for ${CLAUDE_PLUGIN_ROOT}, which is often unset here.
  const command = expandPluginRoot(mediaSetting('judge.localCommand', 'BRIGADE_JUDGE_LOCAL_CMD').trim())
  if (!command) return { unavailable: 'no local judge command is set (judge.localCommand, or BRIGADE_JUDGE_LOCAL_CMD)' }
  const program = firstWord(command)
  if (!which(program)) return { unavailable: program + ' is not on PATH and is not an executable file' }
  return { command, program }
}

function firstWord(command) {
  const m = /^\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(command)
  return m ? (m[1] ?? m[2] ?? m[3]) : ''
}

// The lens's wording from the media station's review lenses, when the config has one with
// this id; otherwise just the id.
function lensText(id) {
  try {
    const out = execFileSync(process.execPath, [CONFIG_SCRIPT, 'get', 'review.lenses', '--station', 'media', '--json'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000,
    })
    const parsed = JSON.parse(out)
    const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.value) ? parsed.value : []
    const entry = list.find((e) => e && e.id === id)
    if (entry) {
      const words = [entry.title, entry.lens || entry.text || entry.description].filter((w) => typeof w === 'string' && w.trim())
      if (words.length) return { id, text: words.join(': ') }
    }
  } catch {
    // No config, or no lenses for this station: name the lens by id alone.
  }
  return { id, text: '' }
}

// The prompt the runner reads. It calls the sides A and B and nothing else: words that say
// which side is the incumbent, and the pack paths, are kept out so the runner cannot lean on
// them.
export function buildPrompt(dimensions, lens, paths) {
  const lines = [
    'You are comparing two pictures, side A and side B, against a quality bar.',
    'Image A is the file named by JUDGE_IMAGE_A. Image B is the file named by JUDGE_IMAGE_B.',
    '',
    'Lens: ' + lens.id + (lens.text ? ' (' + lens.text + ')' : ''),
    'Judge both sides through this lens.',
    '',
    'Dimensions. Score each side from 1 (worst) to 5 (best) on every one of these, as whole numbers:',
    ...dimensions.map((d) => '- ' + d.id + ': ' + d.title),
    '',
    'Blockers: list anything on either side that should stop it from shipping whatever its scores,',
    'each as { "side": "A", "text": "<what you saw>" } or { "side": "B", "text": "<what you saw>" }.',
    'Use an empty list when there are none.',
    '',
    'Outcome: "A" when A is better overall, "B" when B is better, "TIE" when neither is.',
    '',
    'Answer with exactly one JSON object and no other text, in this shape:',
    JSON.stringify({
      outcome: 'A | B | TIE',
      scores: dimensions.map((d) => ({ dimension: d.id, a: '<1-5>', b: '<1-5>' })),
      blockers: [{ side: 'A | B', text: '<what you saw>' }],
    }),
    '',
  ]
  let text = lines.join('\n').replace(/champion|challenger/gi, 'side')
  for (const p of paths) {
    if (p && p.length > 3) text = text.split(p).join('[path withheld]')
  }
  return text
}

// The prompt for one image in separate mode. Both calls get exactly this text. It speaks of one
// picture only: no other image, no sides and no roles, so the runner has nothing to lean on but
// the picture and the bar. Pack and image paths are withheld as in the pairwise prompt.
export function buildSinglePrompt(dimensions, written, lens, paths) {
  const lines = [
    'You are scoring one picture against a quality bar.',
    'The picture is the file named by JUDGE_IMAGE.',
    '',
    'Lens: ' + lens.id + (lens.text ? ' (' + lens.text + ')' : ''),
    'Judge the picture through this lens.',
    '',
    'Dimensions. Score the picture from 1 (worst) to 5 (best) on every one of these, as whole numbers.',
    'Each score means what the anchor written for it says; pick the anchor that best describes what you see.',
  ]
  for (const d of dimensions) {
    lines.push('- ' + d.id + ': ' + d.title)
    for (const [n, text] of written.anchors.get(d.id) || []) lines.push('  ' + n + ': ' + text)
  }
  lines.push(
    '',
    'Blockers: list anything in the picture that should stop it from shipping whatever its scores,',
    'each as a short sentence saying what you saw. Watch for these in particular:',
    ...(written.blockers.length ? written.blockers.map((b) => '- ' + b) : ['- (the bar names none)']),
    'Use an empty list when there are none.',
    '',
    'Answer with exactly one JSON object and nothing else, in this shape:',
    JSON.stringify({
      scores: dimensions.map((d) => ({ dimension: d.id, score: '<1-5>' })),
      blockers: ['<what you saw>'],
    }),
    '',
  )
  let text = lines.join('\n').replace(/champion|challenger/gi, 'output')
  for (const p of paths) {
    if (p && p.length > 3) text = text.split(p).join('[path withheld]')
  }
  return text
}

// Runs the runner once. images holds the image variables to set; unset names variables that
// must not reach the runner at all.
function askRunner(command, prompt, images, unset = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brigade-judge-'))
  try {
    const promptFile = path.join(tmp, 'prompt.md')
    fs.writeFileSync(promptFile, prompt)
    const r = spawnSync('/bin/sh', ['-c', command], {
      encoding: 'utf8',
      timeout: RUNNER_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: runnerEnv(images, unset, promptFile),
    })
    if (r.error) throw new JudgeError('runner failed to run: ' + r.error.message)
    if (r.signal) throw new JudgeError('runner was stopped by ' + r.signal)
    if (r.status !== 0) {
      const tail = String(r.stderr || '').trim().split('\n').slice(-3).join(' | ')
      throw new JudgeError('runner exited ' + r.status + (tail ? ': ' + tail : ''))
    }
    return String(r.stdout || '')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

function runnerEnv(images, unset, promptFile) {
  const env = { ...process.env, ...images, JUDGE_PROMPT_FILE: promptFile }
  for (const name of unset) delete env[name]
  return env
}

// Checks a separate-mode answer, {"scores":[{"dimension","score"}],"blockers":[...]}, against
// the bar. Like the pairwise reader it refuses every problem and fills nothing in. Returns the
// scores by dimension id and the blockers as plain text.
export function readSingleAnswer(stdout, dimensions) {
  const text = stdout.trim()
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    throw new JudgeError('runner answer is not one JSON object: ' + JSON.stringify(text.slice(0, 120)))
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) throw new JudgeError('runner answer is not a JSON object')
  for (const key of Object.keys(answer)) {
    if (!['scores', 'blockers'].includes(key)) throw new JudgeError('runner answer has an unexpected key: ' + key)
  }
  if (!Array.isArray(answer.scores)) throw new JudgeError('runner answer has no scores list')
  const ids = new Set(dimensions.map((d) => d.id))
  const scores = new Map()
  for (const s of answer.scores) {
    if (!s || typeof s !== 'object') throw new JudgeError('runner score is not an object')
    if (!ids.has(s.dimension)) throw new JudgeError('runner scored an unknown dimension: ' + JSON.stringify(s.dimension))
    if (scores.has(s.dimension)) throw new JudgeError('runner scored ' + s.dimension + ' twice')
    if (!Number.isInteger(s.score) || s.score < 1 || s.score > 5) {
      throw new JudgeError('runner score for ' + s.dimension + ' must be a whole number from 1 to 5, got ' + JSON.stringify(s.score))
    }
    scores.set(s.dimension, s.score)
  }
  const missing = dimensions.filter((d) => !scores.has(d.id)).map((d) => d.id)
  if (missing.length) throw new JudgeError('runner left out dimension ' + missing.join(', '))
  if (!Array.isArray(answer.blockers)) throw new JudgeError('runner answer has no blockers list')
  const blockers = answer.blockers.map((b) => {
    if (typeof b === 'string' && b.trim()) return b.trim()
    throw new JudgeError('runner blocker must be some text: ' + JSON.stringify(b))
  })
  return { scores, blockers }
}

// Checks the runner's answer against the shape the prompt asked for. Every problem is an
// error; nothing is filled in or guessed.
export function readAnswer(stdout, dimensions) {
  const text = stdout.trim()
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    throw new JudgeError('runner answer is not one JSON object: ' + JSON.stringify(text.slice(0, 120)))
  }
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    throw new JudgeError('runner answer is not a JSON object')
  }
  for (const key of Object.keys(answer)) {
    if (!['outcome', 'scores', 'blockers'].includes(key)) throw new JudgeError('runner answer has an unexpected key: ' + key)
  }
  if (!Object.hasOwn(OUTCOMES, answer.outcome)) {
    throw new JudgeError('runner outcome must be "A", "B" or "TIE", got ' + JSON.stringify(answer.outcome))
  }
  if (!Array.isArray(answer.scores)) throw new JudgeError('runner answer has no scores list')
  const ids = new Set(dimensions.map((d) => d.id))
  const byId = new Map()
  for (const s of answer.scores) {
    if (!s || typeof s !== 'object') throw new JudgeError('runner score is not an object')
    if (!ids.has(s.dimension)) throw new JudgeError('runner scored an unknown dimension: ' + JSON.stringify(s.dimension))
    if (byId.has(s.dimension)) throw new JudgeError('runner scored ' + s.dimension + ' twice')
    for (const side of ['a', 'b']) {
      const n = s[side]
      if (!Number.isInteger(n) || n < 1 || n > 5) {
        throw new JudgeError('runner score for ' + s.dimension + ' side ' + side.toUpperCase() + ' must be a whole number from 1 to 5, got ' + JSON.stringify(n))
      }
    }
    byId.set(s.dimension, { dimension: s.dimension, a: s.a, b: s.b })
  }
  const missing = dimensions.filter((d) => !byId.has(d.id)).map((d) => d.id)
  if (missing.length) throw new JudgeError('runner left out dimension ' + missing.join(', '))
  if (!Array.isArray(answer.blockers)) throw new JudgeError('runner answer has no blockers list')
  const blockers = answer.blockers.map(blockerLine)
  return { outcome: answer.outcome, scores: dimensions.map((d) => byId.get(d.id)), blockers }
}

// One blocker as "A: <text>" or "B: <text>". The runner may send { side, text } or a string
// that already carries the side; anything else is refused.
function blockerLine(b) {
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    if ((b.side === 'A' || b.side === 'B') && typeof b.text === 'string' && b.text.trim()) return b.side + ': ' + b.text.trim()
    throw new JudgeError('runner blocker needs side "A" or "B" and some text: ' + JSON.stringify(b))
  }
  if (typeof b === 'string' && /^[AB]: \S/.test(b.trim())) return b.trim()
  throw new JudgeError('runner blocker must be { side, text } or start with "A: " or "B: ": ' + JSON.stringify(b))
}

// --- the verdict -------------------------------------------------------------------------

// A value written bare when YAML would read it back unchanged, otherwise double quoted.
function yamlValue(s) {
  const plain = /^[A-Za-z0-9_./@+-][A-Za-z0-9_./@+: -]*$/.test(s) && !/:(\s|$)/.test(s) && !/\s$/.test(s)
  return plain ? s : JSON.stringify(s)
}

// separate is set only in separate mode, with the tie margin and the mean score difference.
function verdictText({ flags, dimensions, result, outcome, losing, model, program, separate = null }) {
  const verdict = outcome === 'LOSE' ? 'FAIL' : 'PASS'
  const created = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  const title = new Map(dimensions.map((d) => [d.id, d.title]))
  const findings = losing.map((s, i) => ({
    id: 'F' + (i + 1),
    location: flags.b,
    summary: 'B scored higher on ' + s.dimension + ': A ' + s.a + ', B ' + s.b,
    score: s,
  }))

  const fm = [
    '---',
    'doc: verdict',
    'schema: 1',
    'dish: ' + yamlValue(flags.dish || 'media'),
    'item: ' + yamlValue(flags.item || 'judge-' + flags.lens),
    'role: inspector',
    'model: ' + yamlValue(model),
    'created: ' + created,
    'verdict: ' + verdict,
    'attempt_reviewed: 0',
    'reran_gate: false',
  ]
  if (findings.length === 0) fm.push('findings: []')
  else {
    fm.push('findings:')
    for (const f of findings) {
      fm.push('  - { id: ' + f.id + ', severity: high, location: ' + JSON.stringify(f.location) + ', summary: ' + JSON.stringify(f.summary) + ' }')
    }
  }
  fm.push(
    'trivial_only: false',
    'comparison:',
    '  bar: ' + yamlValue(flags.bar),
    '  a: ' + yamlValue(flags.a),
    '  b: ' + yamlValue(flags.b),
    '  lens: ' + yamlValue(flags.lens),
    ...(separate ? ['  mode: separate'] : []),
    '  scores:',
    ...result.scores.map((s) => '    - { dimension: ' + yamlValue(s.dimension) + ', a: ' + s.a + ', b: ' + s.b + ' }'),
  )
  if (result.blockers.length === 0) fm.push('  blockers: []')
  else fm.push('  blockers:', ...result.blockers.map((b) => '    - ' + JSON.stringify(b)))
  fm.push('  outcome: ' + outcome, '---', '')

  const said = { WIN: 'A wins against B', LOSE: 'A loses to B', TIE: 'A and B tie' }[outcome]
  const body = [
    '## Verdict',
    '',
    verdict + ': ' + said + ' through the ' + flags.lens + ' lens.',
    '',
    '## Findings',
    '',
  ]
  if (findings.length === 0) body.push('None: B scored above A on no dimension.')
  for (const f of findings) {
    body.push(f.id + ': B scored higher on ' + f.score.dimension + ' (' + title.get(f.score.dimension) + '): A ' + f.score.a + ', B ' + f.score.b + '. Bring A up to B on this dimension.')
  }
  if (result.blockers.length) {
    body.push('', 'Blockers the runner named:', ...result.blockers.map((b) => '- ' + b))
  }
  body.push(
    '',
    '## Evidence check',
    '',
    'No gate was re-run: this is a picture judgment by a local runner (' + program + '), which is why reran_gate is false.',
  )
  if (separate) {
    const mean = separate.meanDifference
    body.push(
      'Mode separate: the runner scored A and B in two calls, each shown only its own image and the same prompt.',
      'The outcome comes from the mean score difference, A minus B, against a tie margin of ' + separate.tieMargin +
        ': here ' + (mean > 0 ? '+' : '') + Number(mean.toFixed(2)) + '.',
      'The scores below are the runner\'s two JSON answers, checked against the bar\'s dimensions:',
    )
  } else body.push('The scores below are the runner\'s JSON answer, checked against the bar\'s dimensions:')
  body.push(
    '',
    ...result.scores.map((s) => '- ' + s.dimension + ': A ' + s.a + ', B ' + s.b),
    '',
  )
  return fm.join('\n') + '\n' + body.join('\n')
}
