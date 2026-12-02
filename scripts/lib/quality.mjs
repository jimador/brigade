// Quality bars and comparative verdicts: the small YAML reader they need, and the checks
// brigade-validate, brigade-champion and brigade-judge-score share.
//
// A quality bar is the rubric a station's work is judged against: dimensions with a written
// description for each score from 1 to 5, reference examples, blockers, and metric gates. A
// comparative verdict is what a blind judge writes after scoring two outputs labelled A and B
// against that bar. Both live in markdown frontmatter, which is nested enough that the
// line-by-line helpers in brigade-validate cannot read it, so this file carries a reader for the
// plain YAML subset these files use: maps, lists, quoted and bare scalars, and inline
// { } and [ ] collections. No anchors, tags or multi-line strings.
import fs from 'node:fs'
import path from 'node:path'

export const SCORE_MIN = 1
export const SCORE_MAX = 5
export const ANCHOR_KEYS = ['1', '2', '3', '4', '5']
export const OUTCOMES = ['WIN', 'LOSE', 'TIE']
export const SIDES = ['A', 'B']
export const QUALITY_BAR_BUDGET = 150

// ---- the YAML subset ----

// Drops a trailing comment, leaving # inside quotes alone.
function stripComment(line) {
  let quote = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && quote === '"') i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd()
  }
  return line.trimEnd()
}

function scalar(raw) {
  const text = raw.trim()
  if (text === '' || text === '~' || text === 'null') return null
  if (text === 'true') return true
  if (text === 'false') return false
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(text)) return Number(text)
  if (text.startsWith('"') && text.endsWith('"') && text.length > 1) {
    try { return JSON.parse(text) } catch { return text.slice(1, -1) }
  }
  if (text.startsWith("'") && text.endsWith("'") && text.length > 1) return text.slice(1, -1).replace(/''/g, "'")
  return text
}

// Reads one inline { } or [ ] collection, or a scalar, starting at text[i].
function flow(text, start = 0) {
  let i = start
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++ }
  const value = (stops) => {
    ws()
    if (text[i] === '{') return map()
    if (text[i] === '[') return list()
    if (text[i] === '"' || text[i] === "'") {
      const q = text[i]
      let j = i + 1
      while (j < text.length && text[j] !== q) j += text[j] === '\\' && q === '"' ? 2 : 1
      const raw = text.slice(i, j + 1)
      i = j + 1
      return scalar(raw)
    }
    let j = i
    while (j < text.length && !stops.includes(text[j])) j++
    const raw = text.slice(i, j)
    i = j
    return scalar(raw)
  }
  const map = () => {
    i++
    const out = {}
    for (;;) {
      ws()
      if (text[i] === '}') { i++; return out }
      if (i >= text.length) throw new Error('unclosed {')
      let j = i
      while (j < text.length && text[j] !== ':' && text[j] !== '}' && text[j] !== ',') j++
      if (text[j] !== ':') throw new Error('expected key: value inside { }')
      const key = String(scalar(text.slice(i, j)))
      i = j + 1
      out[key] = value([',', '}'])
      ws()
      if (text[i] === ',') i++
    }
  }
  const list = () => {
    i++
    const out = []
    for (;;) {
      ws()
      if (text[i] === ']') { i++; return out }
      if (i >= text.length) throw new Error('unclosed [')
      out.push(value([',', ']']))
      ws()
      if (text[i] === ',') i++
    }
  }
  const result = value([])
  return { value: result, end: i }
}

function inline(raw) {
  const text = raw.trim()
  if (text.startsWith('{') || text.startsWith('[')) {
    const { value, end } = flow(text)
    if (text.slice(end).trim() !== '') throw new Error('text after an inline collection: ' + text)
    return value
  }
  return scalar(text)
}

// Splits "key: value" on the first colon that is followed by a space or the line end.
function keyValue(text) {
  const m = text.match(/^("[^"]*"|'[^']*'|[^:{}\[\]]+?):(\s+(.*))?$/)
  if (!m) return null
  return { key: String(scalar(m[1])), rest: (m[3] || '').trim() }
}

// Parses the YAML subset into plain values. Throws with a line number on anything else.
export function parseYaml(text) {
  const lines = []
  const raw = String(text).split('\n')
  for (let n = 0; n < raw.length; n++) {
    const line = stripComment(raw[n])
    if (line.trim() === '') continue
    if (/^\t/.test(line)) throw new Error('line ' + (n + 1) + ': tabs are not allowed for indentation')
    lines.push({ n: n + 1, indent: line.match(/^ */)[0].length, text: line.trim() })
  }
  // An inline collection may run over several lines: join its continuation lines first.
  const joined = []
  for (let k = 0; k < lines.length; k++) {
    const line = { ...lines[k] }
    const open = () => {
      let depth = 0
      let quote = null
      for (let i = 0; i < line.text.length; i++) {
        const ch = line.text[i]
        if (quote) { if (ch === '\\' && quote === '"') i++; else if (ch === quote) quote = null; continue }
        if (ch === '"' || ch === "'") quote = ch
        else if (ch === '{' || ch === '[') depth++
        else if (ch === '}' || ch === ']') depth--
      }
      return depth
    }
    while (open() > 0 && k + 1 < lines.length) line.text += ' ' + lines[++k].text
    joined.push(line)
  }
  let pos = 0
  const block = (indent) => {
    const first = joined[pos]
    if (!first || first.indent < indent) return null
    if (first.text === '-' || first.text.startsWith('- ')) return seq(first.indent)
    return mapping(first.indent)
  }
  const seq = (indent) => {
    const out = []
    while (pos < joined.length && joined[pos].indent === indent && (joined[pos].text === '-' || joined[pos].text.startsWith('- '))) {
      const line = joined[pos]
      const rest = line.text === '-' ? '' : line.text.slice(2).trim()
      pos++
      if (rest === '') { out.push(block(indent + 1)); continue }
      const kv = !rest.startsWith('{') && !rest.startsWith('[') && !rest.startsWith('"') && !rest.startsWith("'") ? keyValue(rest) : null
      if (kv) {
        // A map that starts on the dash line; its other keys sit two spaces further in.
        const itemIndent = indent + 2
        const entry = {}
        entry[kv.key] = kv.rest === '' ? block(itemIndent + 1) : inline(kv.rest)
        if (pos < joined.length && joined[pos].indent === itemIndent && !joined[pos].text.startsWith('- ')) {
          Object.assign(entry, mapping(itemIndent))
        }
        out.push(entry)
      } else out.push(inline(rest))
    }
    return out
  }
  const mapping = (indent) => {
    const out = {}
    while (pos < joined.length && joined[pos].indent === indent) {
      const line = joined[pos]
      if (line.text.startsWith('- ')) break
      const kv = keyValue(line.text)
      if (!kv) throw new Error('line ' + line.n + ': expected key: value, got "' + line.text + '"')
      pos++
      if (kv.rest !== '') { out[kv.key] = inline(kv.rest); continue }
      const next = joined[pos]
      if (next && next.indent > indent) out[kv.key] = block(next.indent)
      else if (next && next.indent === indent && next.text.startsWith('- ')) out[kv.key] = seq(indent)
      else out[kv.key] = null
    }
    return out
  }
  const result = joined.length ? block(joined[0].indent) : {}
  if (pos < joined.length) throw new Error('line ' + joined[pos].n + ': unexpected indentation')
  return result
}

// Splits a markdown file into its parsed frontmatter and body text.
export function readDoc(text) {
  const lines = String(text).split('\n')
  if (lines[0] !== '---') throw new Error('no frontmatter (must start with ---)')
  const end = lines.indexOf('---', 1)
  if (end < 0) throw new Error('unterminated frontmatter')
  const fm = parseYaml(lines.slice(1, end).join('\n')) || {}
  return { fm, body: lines.slice(end + 1).join('\n') }
}

export function readDocFile(file) {
  return readDoc(fs.readFileSync(file, 'utf8'))
}

// ---- quality bars ----

const isText = (v) => typeof v === 'string' && v.trim() !== ''
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

// A gate threshold is a number or a word the metric's own check understands, or an object
// with min and/or max numbers.
function thresholdProblem(threshold) {
  if (typeof threshold === 'number' || isText(threshold)) return null
  if (isObject(threshold)) {
    const keys = Object.keys(threshold)
    if (!keys.length || keys.some((k) => !['min', 'max'].includes(k) || typeof threshold[k] !== 'number')) {
      return 'must be a number, a word, or { min, max } with numbers'
    }
    return null
  }
  return 'must be a number, a word, or { min, max } with numbers'
}

// Everything wrong with a quality bar's frontmatter. metricNames is the set of metric names the
// station's kinds define, or null when they could not be read (then gate names go unchecked).
export function qualityBarProblems(fm, { metricNames = null } = {}) {
  const problems = []
  if (!Number.isInteger(fm.version) || fm.version < 1) problems.push('version must be a whole number, 1 or more')
  if (!Array.isArray(fm.dimensions) || fm.dimensions.length === 0) problems.push('dimensions must list at least one dimension')
  const ids = new Set()
  for (const [i, dim] of (Array.isArray(fm.dimensions) ? fm.dimensions : []).entries()) {
    const label = isObject(dim) && isText(dim.id) ? 'dimension ' + dim.id : 'dimensions[' + i + ']'
    if (!isObject(dim)) { problems.push(label + ' must be an object'); continue }
    if (!isText(dim.id)) problems.push(label + ' needs an id')
    else if (ids.has(dim.id)) problems.push(label + ' appears twice')
    else ids.add(dim.id)
    if (!isText(dim.title)) problems.push(label + ' needs a title')
    if (!isObject(dim.anchors)) { problems.push(label + ' needs anchors for scores 1 to 5'); continue }
    for (const k of ANCHOR_KEYS) if (!isText(dim.anchors[k])) problems.push(label + ' is missing the anchor for score ' + k)
    for (const k of Object.keys(dim.anchors)) if (!ANCHOR_KEYS.includes(k)) problems.push(label + ' has an anchor for ' + k + ', which is not a score from 1 to 5')
  }
  if (fm.references !== undefined && fm.references !== null) {
    if (!Array.isArray(fm.references)) problems.push('references must be a list (it may be empty)')
    else for (const [i, r] of fm.references.entries()) {
      if (!isObject(r) || !isText(r.id) || !isText(r.ref)) problems.push('references[' + i + '] needs an id and a ref')
      else if (r.note !== undefined && r.note !== null && typeof r.note !== 'string') problems.push('references[' + i + '].note must be text')
    }
  } else problems.push('references must be present (an empty list is fine)')
  if (!Array.isArray(fm.blockers) || fm.blockers.some((b) => !isText(b))) problems.push('blockers must be a list of text (it may be empty)')
  if (!Array.isArray(fm.metric_gates)) problems.push('metric_gates must be a list (it may be empty)')
  else for (const [i, g] of fm.metric_gates.entries()) {
    if (!isObject(g) || !isText(g.name)) { problems.push('metric_gates[' + i + '] needs a name'); continue }
    const t = thresholdProblem(g.threshold)
    if (t) problems.push('metric gate ' + g.name + ' threshold ' + t)
    if (metricNames && !metricNames.has(g.name)) {
      const known = [...metricNames]
      problems.push('metric gate ' + g.name + ' is not a metric of the station\'s kinds' + (known.length ? ' (known: ' + known.join(', ') + ')' : ' (the station defines no metrics)'))
    }
  }
  return problems
}

export function barDimensions(fm) {
  return new Set((Array.isArray(fm.dimensions) ? fm.dimensions : []).filter((d) => isObject(d) && isText(d.id)).map((d) => d.id))
}

// Reads a quality bar file. Throws when it cannot be read or parsed.
export function readQualityBar(file) {
  const { fm, body } = readDocFile(file)
  if (fm.doc !== 'quality_bar') throw new Error(file + ' is not a quality_bar (doc: ' + fm.doc + ')')
  return { fm, body }
}

// ---- comparative verdicts ----

// A blocker in a comparison names the side it was seen on: "A: <blocker>" or "B: <blocker>".
export function parseBlocker(entry) {
  const m = typeof entry === 'string' ? entry.match(/^\s*([AB])\s*:\s*(.+)$/) : null
  return m ? { side: m[1], text: m[2].trim() } : null
}

// Everything wrong with a verdict's comparison block. dimensions is the bar's set of dimension
// ids, or null when the bar could not be read (that is reported by the caller).
export function comparisonProblems(cmp, { dimensions = null, verdict = null, findings = null } = {}) {
  const problems = []
  if (!isObject(cmp)) return ['comparison must be an object']
  for (const k of ['a', 'b']) if (!isText(cmp[k])) problems.push('comparison.' + k + ' must name the evidence pack shown as ' + k.toUpperCase())
  if (!isText(cmp.bar)) problems.push('comparison.bar must name the quality bar file')
  if (!OUTCOMES.includes(cmp.outcome)) problems.push('comparison.outcome must be WIN, LOSE or TIE')
  if (!Array.isArray(cmp.scores) || cmp.scores.length === 0) problems.push('comparison.scores must score at least one dimension')
  const seen = new Set()
  let losing = 0
  for (const [i, s] of (Array.isArray(cmp.scores) ? cmp.scores : []).entries()) {
    if (!isObject(s) || !isText(s.dimension)) { problems.push('comparison.scores[' + i + '] needs a dimension'); continue }
    if (seen.has(s.dimension)) problems.push('comparison scores ' + s.dimension + ' twice')
    seen.add(s.dimension)
    if (dimensions && !dimensions.has(s.dimension)) problems.push('comparison scores ' + s.dimension + ', which is not a dimension of the bar')
    for (const side of ['a', 'b']) {
      const v = s[side]
      if (!Number.isInteger(v) || v < SCORE_MIN || v > SCORE_MAX) problems.push('comparison score ' + s.dimension + '.' + side + ' must be a whole number from 1 to 5 (got ' + JSON.stringify(v) + ')')
    }
    if (Number.isInteger(s.a) && Number.isInteger(s.b) && s.a < s.b) losing++
  }
  if (cmp.blockers === undefined || cmp.blockers === null || !Array.isArray(cmp.blockers)) problems.push('comparison.blockers must be a list (it may be empty)')
  else for (const b of cmp.blockers) if (!parseBlocker(b)) problems.push('comparison blocker ' + JSON.stringify(b) + ' must start with the side it was seen on, "A: " or "B: "')
  if (verdict !== null && OUTCOMES.includes(cmp.outcome)) {
    const want = cmp.outcome === 'LOSE' ? 'FAIL' : 'PASS'
    if (verdict !== want) problems.push('a comparison with outcome ' + cmp.outcome + ' must carry verdict ' + want + ' (got ' + verdict + ')')
    if (cmp.outcome === 'LOSE' && findings !== null && findings < Math.max(1, losing)) {
      problems.push('a LOSE comparison needs one finding per dimension A scored lower on (' + losing + '), and at least one')
    }
  }
  return problems
}

// Resolves a path written in a file against that file's folder, unless it is absolute.
export function besideFile(file, ref) {
  return path.isAbsolute(ref) ? ref : path.resolve(path.dirname(file), ref)
}

// ---- metrics reports and metric gates ----

// Reads a metrics report: a JSON file, or a markdown proxy report with its metrics in the
// frontmatter. Metrics sit under the key metrics, as a list of { name, value, unit?, pass? }
// or a map of name to { value, unit?, pass? }. Returns a Map from metric name to
// { value, unit, pass }, where pass is true, false or null (the report did not say).
// Throws when the file cannot be read or has no metrics.
export function readMetricsReport(file) {
  const text = fs.readFileSync(file, 'utf8')
  const data = text.trimStart().startsWith('{') ? JSON.parse(text) : readDoc(text).fm
  return metricsFrom(data)
}

function metricEntry(m) {
  if (!isObject(m)) return { value: m === undefined ? null : m, unit: null, pass: null }
  const result = typeof m.result === 'string' ? m.result.trim().toLowerCase() : null
  let pass = null
  if (m.pass === false || result === 'fail') pass = false
  else if (m.pass === true || result === 'pass') pass = true
  return { value: m.value === undefined ? null : m.value, unit: m.unit === undefined ? null : m.unit, pass }
}

export function metricsFrom(data) {
  if (!isObject(data)) throw new Error('a metrics report must be an object with a metrics key')
  const raw = data.metrics
  const out = new Map()
  if (Array.isArray(raw)) {
    for (const [i, m] of raw.entries()) {
      if (!isObject(m) || !isText(m.name)) throw new Error('metrics[' + i + '] needs a name')
      out.set(m.name, metricEntry(m))
    }
  } else if (isObject(raw)) {
    for (const [name, m] of Object.entries(raw)) out.set(name, metricEntry(m))
  } else throw new Error('a metrics report needs metrics, as a list or a map')
  return out
}

// Checks a bar's metric gates against a metrics report. A gate fails when its metric is
// missing, the report marks it failed, or its value breaks the gate's min or max. A number or
// word threshold is the metric's own check, so only the report's pass flag can fail it.
// Returns { pass, gates: [{ name, pass, value, reason }] }; no gates means pass.
export function checkMetricGates(gates, metrics) {
  const out = []
  for (const g of Array.isArray(gates) ? gates : []) {
    if (!isObject(g) || !isText(g.name)) continue
    const m = metrics.get(g.name)
    const row = { name: g.name, pass: true, value: m ? m.value : null, reason: 'ok' }
    if (!m) Object.assign(row, { pass: false, reason: 'missing from the metrics report' })
    else if (m.pass === false) Object.assign(row, { pass: false, reason: 'the report marks it failed' })
    else if (isObject(g.threshold)) {
      const { min, max } = g.threshold
      if (typeof m.value !== 'number' || !Number.isFinite(m.value)) Object.assign(row, { pass: false, reason: 'value ' + JSON.stringify(m.value) + ' is not a number' })
      else if (typeof min === 'number' && m.value < min) Object.assign(row, { pass: false, reason: 'value ' + m.value + ' is below min ' + min })
      else if (typeof max === 'number' && m.value > max) Object.assign(row, { pass: false, reason: 'value ' + m.value + ' is above max ' + max })
    }
    out.push(row)
  }
  return { pass: out.every((r) => r.pass), gates: out }
}
