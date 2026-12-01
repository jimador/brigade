// Where a repo's item worktrees live, as the board sees it. They sit in <repo>/.brigade/worktrees
// unless the "worktreeRoot" key in brigade.config.json or .brigade/config.local.json moves them.
// Everything here works on plain strings and touches no disk, so the board can use it on every
// tool call.

// The usual place, relative to the repo root.
export const USUAL_WORKTREES = '.brigade/worktrees'

// Tidies an absolute path the way path.resolve does: '.' parts go, '..' steps back one folder,
// doubled and trailing slashes go. Symlinks are left alone, since nothing here reads the disk.
export function tidyPath(p) {
  const parts = []
  for (const part of String(p).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return '/' + parts.join('/')
}

// The worktree root for a repo. `texts` are the config files' contents, lowest layer first (the
// committed brigade.config.json, then .brigade/config.local.json); a missing file can be null.
// The last layer that names a usable root wins. '~' expands only when `home` is given, a
// relative value is read from the repo root, and a file that isn't JSON is skipped. With no
// usable value the answer is the usual <repo>/.brigade/worktrees.
export function worktreeRootFrom(repo, texts = [], home = null) {
  const base = tidyPath(repo)
  let root = null
  for (const text of Array.isArray(texts) ? texts : []) {
    const value = configuredRoot(text)
    if (value === null) continue
    if (value === '~' || value.startsWith('~/')) {
      if (typeof home !== 'string' || !home.startsWith('/')) continue
      root = tidyPath(home + value.slice(1))
    } else {
      root = tidyPath(value.startsWith('/') ? value : `${base}/${value}`)
    }
  }
  return root ?? `${base === '/' ? '' : base}/${USUAL_WORKTREES}`
}

// The "worktreeRoot" string in one config file's text, or null when it names none.
function configuredRoot(text) {
  if (typeof text !== 'string' || text.trim() === '') return null
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (!Object.hasOwn(parsed, 'worktreeRoot')) return null
  const value = parsed.worktreeRoot
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\n') ? value : null
}

// True when the root is the usual folder of some repo, so nothing needs rewriting.
export function isUsualRoot(root) {
  return typeof root === 'string' && tidyPath(root).endsWith(`/${USUAL_WORKTREES}`)
}

// The folder name of the worktree a path sits in, or null when the path is not inside the root.
// A path that climbs back out with '..' is outside, even when it starts with the root.
export function worktreeOf(root, p) {
  if (typeof root !== 'string' || typeof p !== 'string' || !root.startsWith('/') || !p.startsWith('/')) return null
  const base = tidyPath(root)
  const full = tidyPath(p)
  const prefix = base === '/' ? '/' : `${base}/`
  if (!full.startsWith(prefix)) return null
  const name = full.slice(prefix.length).split('/')[0]
  return name === '' ? null : name
}

const SPECIAL = /[.*+?^${}()|[\]\\]/g
// The last root a pattern was built for, so a busy session builds it once.
let built = { root: null, pattern: null }

function patternFor(root) {
  if (built.root !== root) {
    const escaped = root.replace(SPECIAL, '\\$&')
    // The root must start the text or follow a space, a quote, '=', '(' or ':' so a longer path
    // that merely contains it doesn't count, and a name follows it.
    built = { root, pattern: new RegExp(`(^|[\\s"'=(:])${escaped}/+([^/\\s"';&|<>()]+)`, 'g') }
  }
  return built.pattern
}

// Rewrites every mention of a moved worktree root in some text into the usual
// '.brigade/worktrees/<name>' form, so the roster rules that look for that folder still know a
// cook working in a moved worktree. A '.' or '..' right after the root climbs out of it, so it
// is left alone, as is everything when the root is the usual one.
export function withUsualWorktrees(root, text) {
  if (typeof text !== 'string' || typeof root !== 'string' || !root.startsWith('/') || isUsualRoot(root)) return text
  const base = tidyPath(root)
  if (base === '/') return text
  return text.replace(patternFor(base), (match, before, name) =>
    name === '.' || name === '..' ? match : `${before}${USUAL_WORKTREES}/${name}`)
}
