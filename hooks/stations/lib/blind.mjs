// Blind comparative review, as plain functions. When a critic compares two outputs it sees them
// only as pack A and pack B. These functions keep it that way: they take any line that says which
// side is the champion out of the critic's prompt, and take the real pack paths and the words
// champion and challenger out of its report before the Planner or any other agent reads it. What
// was taken out is kept by the module so the Planner can map A and B back.

const CRITIC = /(^|:)(brigade-inspector|[A-Za-z0-9_-]+-(critic|inspector))$/
const PACK_LINE = /^[ \t]*[-*]?[ \t]*pack[ \t]+([AB])[ \t]*[:=][ \t]*(\S.*?)[ \t]*$/gim
const SIDE_LINE = /^.*\b(champion|challenger|incumbent)\b.*$/gim
const SIDE_WORD = /\b(champion|challenger|incumbent)(s)?\b/gi

// Whether a spawn is a critic or inspector working in comparative mode.
export function isComparative(subagentType, prompt) {
  return CRITIC.test(String(subagentType ?? '')) && /\bcomparative\b|##\s*Mode 5\b/i.test(String(prompt ?? ''))
}

// The two packs a comparative prompt names, as `Pack A: <path>` and `Pack B: <path>` lines.
export function packsFrom(prompt) {
  const packs = {}
  for (const match of String(prompt ?? '').matchAll(PACK_LINE)) packs[match[1].toLowerCase()] = match[2]
  return packs.a && packs.b ? { a: packs.a, b: packs.b } : null
}

// Which side a prompt line calls the champion, if any line does.
function championOf(line) {
  const named = /\b(champion|incumbent)\b[^AB\n]*\b(?:pack\s+)?([AB])\b|\b(?:pack\s+)?([AB])\b[^\n]*\b(champion|incumbent)\b/i.exec(line)
  if (!named) return null
  return (named[2] || named[3] || '').toUpperCase() || null
}

// The prompt without any line that names the champion or the challenger, the side it named,
// and the lines it dropped.
export function blindPrompt(prompt) {
  const removed = []
  let champion = null
  const text = String(prompt ?? '').replace(SIDE_LINE, (line) => {
    if (PACK_LINE.test(line)) {
      PACK_LINE.lastIndex = 0
      return line
    }
    PACK_LINE.lastIndex = 0
    removed.push(line.trim())
    champion = champion ?? championOf(line)
    return ''
  })
  return { prompt: text.replace(/\n{3,}/g, '\n\n'), champion, removed }
}

// The report with the real pack paths turned into "pack A" and "pack B", and the side words
// replaced, plus everything it took out.
export function blindReport(text, packs) {
  let out = String(text ?? '')
  const removed = []
  if (packs) {
    const pairs = [['A', packs.a], ['B', packs.b]].filter(([, path]) => typeof path === 'string' && path !== '')
    pairs.sort((x, y) => y[1].length - x[1].length)
    for (const [side, path] of pairs) {
      if (out.includes(path)) {
        removed.push(path)
        out = out.split(path).join('pack ' + side)
      }
    }
  }
  out = out.replace(SIDE_WORD, (word) => {
    removed.push(word)
    return '[side]'
  })
  return { text: out, removed }
}
