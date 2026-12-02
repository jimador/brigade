// Which dishes are open, as plain functions over what the module read from disk. A dish is open
// while it has a plan, has not been handed off (no acceptance verdict) or abandoned, and someone
// touched its folder in the last few days. The same finished rule as the busser's.

// A dish nobody touched for this long is not open, even with no verdict: it was left behind.
export const OPEN_IDLE_MS = 3 * 24 * 60 * 60 * 1000

// The `station:` a plan's frontmatter names, or null for none (which means code).
export function planStation(text) {
  const match = /^---\n([\s\S]*?)\n---/.exec(String(text ?? '').replace(/\r\n/g, '\n'))
  if (!match) return null
  for (const line of match[1].split('\n')) {
    const field = /^station:\s*["']?([A-Za-z0-9][A-Za-z0-9_-]*)["']?\s*$/.exec(line)
    if (field) return field[1]
  }
  return null
}

// Where one dish stands. `seen` is what the module found: whether the plan, the acceptance
// verdict and the ABANDONED marker exist, and the newest time anything in the folder changed.
export function dishPhase(seen, now) {
  if (!seen.hasPlan) return 'none'
  if (seen.hasVerdict) return 'handed-off'
  if (seen.isAbandoned) return 'abandoned'
  if (Number.isFinite(seen.newest) && now - seen.newest > OPEN_IDLE_MS) return 'idle'
  return 'open'
}

// The dish the status line speaks for: the open one touched last.
export function newestOpen(dishes) {
  let best = null
  for (const dish of dishes) {
    if (dish.phase !== 'open') continue
    if (best === null || dish.newest > best.newest) best = dish
  }
  return best
}
