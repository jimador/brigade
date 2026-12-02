// The artifact store's shared rules: the retention classes, where an object lives, how the
// manifest and labels files are read, and the lock that keeps two writers from interleaving.
// brigade-store is the only writer. brigade-validate, brigade-busser and the tests import the
// class list from here so there is exactly one copy of it.
//
// The store is a plain folder outside source control:
//
//   <root>/objects/<first two hex>/<sha256>   one file per distinct content
//   <root>/manifest.jsonl                     append-only, one JSON row per stored output
//   <root>/labels.jsonl                       append-only, free-text labels for a row
//   <root>/tmp/                               half-written puts, renamed into objects/ when done
//   <root>/.lock/                             the mkdir lock held while a row is appended
//
// A manifest row is { id, sha256, bytes, class, dish, by, name, path, created }. Pruning never
// rewrites a row: it appends { id, pruned, by: "prune" }, and a row with such a line after it
// is no longer live.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

// Every retention class, in the order people read them. Only intermediate and lost may be
// pruned; the rest hold the work itself, the proof it was right, or a winner someone may want
// back.
export const CLASSES = ['source', 'final', 'champion', 'superseded', 'evidence', 'lost', 'intermediate']
export const PROTECTED_CLASSES = ['source', 'final', 'champion', 'superseded', 'evidence']
export const PRUNABLE_CLASSES = ['lost', 'intermediate']

export const MANIFEST = 'manifest.jsonl'
export const LABELS = 'labels.jsonl'
export const OBJECTS = 'objects'
export const TMP = 'tmp'
export const LOCK = '.lock'

export const SHA256 = /^[0-9a-f]{64}$/
// Dish and item slugs, the same shape brigade-coord accepts for a dish.
export const SLUG = /^[a-z0-9][a-z0-9._-]*$/
export const ROW_ID = /^[0-9a-f]{16}$/

// Class names compare without case, so "Final" is refused exactly like "final".
export const normalClass = (c) => (typeof c === 'string' ? c.trim().toLowerCase() : '')
export const isClass = (c) => CLASSES.includes(normalClass(c))
export const isProtectedClass = (c) => PROTECTED_CLASSES.includes(normalClass(c))

// Where an object with this hash lives, relative to the store root.
export function objectPath(sha256) {
  return path.posix.join(OBJECTS, sha256.slice(0, 2), sha256)
}

// A row's id is the same for the same content stored by the same item under the same name and
// class, so storing a file twice finds the first row instead of adding a second.
export function rowId({ sha256, class: cls, dish, by, name }) {
  return crypto.createHash('sha256').update([sha256, normalClass(cls), dish, by, name].join('\0')).digest('hex').slice(0, 16)
}

// One JSON value per line. A line that does not parse is counted, not fatal, so one torn line
// never hides the rest of the manifest.
export function readJsonl(file) {
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return { rows: [], bad: 0 }
  }
  const rows = []
  let bad = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const v = JSON.parse(line)
      if (v && typeof v === 'object' && !Array.isArray(v)) rows.push(v)
      else bad++
    } catch {
      bad++
    }
  }
  return { rows, bad }
}

// The rows still in the store: every stored row with no prune line after it. When the same
// id was stored again after a prune, the later row is live again.
export function liveRows(rows) {
  const live = new Map()
  for (const r of rows) {
    if (typeof r.id !== 'string') continue
    if (typeof r.pruned === 'string') live.delete(r.id)
    else if (typeof r.sha256 === 'string') live.set(r.id, r)
  }
  return [...live.values()]
}

export function readManifest(root) {
  const { rows, bad } = readJsonl(path.join(root, MANIFEST))
  return { rows, live: liveRows(rows), bad }
}

// The labels for one row, oldest first, each once.
export function labelsFor(root, id) {
  const seen = []
  for (const r of readJsonl(path.join(root, LABELS)).rows) {
    if (r.id === id && typeof r.label === 'string' && !seen.includes(r.label)) seen.push(r.label)
  }
  return seen
}

function inside(child, parent) {
  const rel = path.relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

// Where a row's object really is, or why it is not safe to touch. A row is only data in a
// text file, so a hand-edited or damaged one could name any path: one that climbs with "..",
// an absolute path outside the store, or a symlink that leads out. Those come back with a
// reason and no path, and the caller skips them.
export function rowObject(root, row) {
  const rel = row && row.path
  if (typeof rel !== 'string' || rel === '') return { reason: 'no-path' }
  if (rel.split(/[\\/]+/).includes('..')) return { reason: 'dot-dot' }
  const abs = path.isAbsolute(rel) ? path.normalize(rel) : path.join(root, rel)
  let realRoot = root
  try {
    realRoot = fs.realpathSync(root)
  } catch { /* a missing root holds nothing, so the checks below fail closed */ }
  if (!inside(abs, root) && !inside(abs, realRoot)) return { reason: 'outside-root' }
  let st = null
  try {
    st = fs.lstatSync(abs)
  } catch { /* missing: reported below once the name is known to be the right one */ }
  if (st && st.isSymbolicLink()) {
    let real = null
    try {
      real = fs.realpathSync(abs)
    } catch { /* a dangling link points nowhere we can vouch for */ }
    return { reason: real && inside(real, realRoot) ? 'symlink' : 'symlink-out' }
  }
  if (!SHA256.test(String(row.sha256)) || path.relative(root, abs).split(path.sep).join('/') !== objectPath(row.sha256)) {
    return { reason: 'path-mismatch' }
  }
  if (!st) return { abs, missing: true }
  if (!st.isFile()) return { reason: 'not-a-file' }
  return { abs, missing: false }
}

// --- the lock -------------------------------------------------------------------
// The same mkdir lock brigade-coord uses: creating a folder either works or fails because it
// exists, atomically, with no daemon. The holder writes its pid and start time inside, so
// recover-lock can tell a lock left by a crash from one in use.

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

export class StoreBusy extends Error {}

export function withLock(root, operation, { waitMs = 15000 } = {}) {
  const dir = path.join(root, LOCK)
  fs.mkdirSync(root, { recursive: true })
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      fs.mkdirSync(dir)
      break
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error
      if (Date.now() > deadline) throw new StoreBusy('the store is locked by another command; if none is running, run brigade-store recover-lock')
      sleepMs(10 + Math.floor(Math.random() * 20))
    }
  }
  const owner = path.join(dir, 'owner.json')
  try {
    fs.writeFileSync(owner, JSON.stringify({ pid: process.pid, created: new Date().toISOString() }) + '\n')
    return operation()
  } finally {
    try {
      fs.unlinkSync(owner)
    } catch { /* already gone */ }
    fs.rmdirSync(dir)
  }
}

// What recover-lock needs to decide: is there a lock, who holds it, and are they gone.
export function lockState(root, { staleMs = 10 * 60 * 1000 } = {}) {
  const dir = path.join(root, LOCK)
  if (!fs.existsSync(dir)) return { held: false }
  let owner = null
  try {
    owner = JSON.parse(fs.readFileSync(path.join(dir, 'owner.json'), 'utf8'))
  } catch { /* written a moment after the folder, or the writer died in between */ }
  let alive = false
  if (owner && Number.isInteger(owner.pid)) {
    try {
      process.kill(owner.pid, 0)
      alive = true
    } catch (error) {
      alive = Boolean(error && error.code === 'EPERM')
    }
  }
  let age = 0
  try {
    age = Date.now() - fs.statSync(dir).mtimeMs
  } catch { /* gone since we looked */ }
  const stale = owner ? !alive : age > staleMs
  return { held: true, dir, owner, alive, ageMs: age, stale }
}

// --- artifacts in a cook report -------------------------------------------------------
// A cook report lists what it stored under `artifacts:` in its frontmatter, as
// `artifacts: []`, a flow list of maps, or a block list whose entries are flow maps
// (`- { id: ..., name: ... }`) or indented keys (`- id: ...` then `  name: ...`).
// This reads that one key into plain entries and never throws; anything it cannot read lands
// in `errors`. `present` is false when the frontmatter has no artifacts key at all.

function unquote(s) {
  const t = s.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    return t[0] === '"' ? t.slice(1, -1).replace(/\\(.)/g, '$1') : t.slice(1, -1).replace(/''/g, "'")
  }
  return t
}

// Splits flow text on a separator that sits outside quotes, brackets and braces.
function splitTop(text, sep) {
  const parts = []
  let depth = 0
  let quote = null
  let cur = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') depth--
    if (ch === sep && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur.trim() !== '') parts.push(cur)
  return parts
}

function flowMap(text, errors, where) {
  const t = text.trim()
  if (!t.startsWith('{') || !t.endsWith('}')) {
    errors.push(`${where} is not a { key: value } map`)
    return null
  }
  const out = {}
  for (const pair of splitTop(t.slice(1, -1), ',')) {
    const colon = pair.indexOf(':')
    if (colon < 0) {
      errors.push(`${where} has an entry with no key: ${pair.trim()}`)
      continue
    }
    out[pair.slice(0, colon).trim()] = unquote(pair.slice(colon + 1))
  }
  return out
}

const stripComment = (line) => line.replace(/\s+#.*$/, '')

export function parseReportArtifacts(frontmatterLines) {
  const lines = Array.isArray(frontmatterLines) ? frontmatterLines : String(frontmatterLines || '').split('\n')
  const result = { present: false, entries: [], errors: [] }
  const start = lines.findIndex((l) => /^artifacts:/.test(l))
  if (start < 0) return result
  result.present = true
  const head = stripComment(lines[start].slice('artifacts:'.length)).trim()
  if (head !== '') {
    // Flow form, possibly wrapped over the lines below it until the brackets close.
    let text = head
    let i = start + 1
    const depth = (s) => [...s].reduce((d, ch) => d + (ch === '[' ? 1 : ch === ']' ? -1 : 0), 0)
    while (depth(text) > 0 && i < lines.length && /^(\s|\])/.test(lines[i])) text += ' ' + stripComment(lines[i++]).trim()
    if (!text.startsWith('[') || !text.endsWith(']')) {
      result.errors.push('artifacts must be a list')
      return result
    }
    splitTop(text.slice(1, -1), ',').forEach((part, n) => {
      const entry = flowMap(part, result.errors, `artifacts[${n}]`)
      if (entry) result.entries.push(entry)
    })
    return result
  }
  let current = null
  let n = 0
  for (let i = start + 1; i < lines.length; i++) {
    const line = stripComment(lines[i])
    if (line.trim() === '') continue
    if (!/^\s/.test(line)) break
    const item = /^\s*-\s*(.*)$/.exec(line)
    if (item) {
      const rest = item[1].trim()
      if (rest.startsWith('{')) {
        current = null
        const entry = flowMap(rest, result.errors, `artifacts[${n}]`)
        if (entry) result.entries.push(entry)
      } else {
        current = {}
        result.entries.push(current)
        const colon = rest.indexOf(':')
        if (colon > 0) current[rest.slice(0, colon).trim()] = unquote(rest.slice(colon + 1))
        else if (rest !== '') result.errors.push(`artifacts[${n}] is not a map`)
      }
      n++
      continue
    }
    const kv = /^\s+([A-Za-z_][A-Za-z0-9_]*):(.*)$/.exec(line)
    if (kv && current) current[kv[1]] = unquote(kv[2])
    else result.errors.push(`artifacts has a line that is not part of an entry: ${line.trim()}`)
  }
  return result
}

// Appends whole lines in one write, so a reader never sees half a row.
export function appendRows(file, rows) {
  if (rows.length === 0) return
  fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
}
