// The handoff lesson proposal, as plain functions. When a dish is handed off in this session, the
// hooks module asks a cheap fork of the Planner's own conversation for one reusable lesson. The
// answer is only a proposal: it is written beside the dish for the analyst, who confirms it with
// evidence or drops it. Nothing here files a heuristic.

export const LESSON_FILE = 'lesson-proposal.md'

export const lessonPrompt = (dish) =>
  'One reusable lesson from this dish (' + dish + '), or NONE. Answer in one or two plain sentences, with no tools and no preamble.'

// Whether the fork had nothing to offer.
export function isNone(text) {
  return /^\W*none\W*$/i.test(String(text ?? '').trim()) || String(text ?? '').trim() === ''
}

const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : 0)

// One line saying what the fork cost, in tokens.
export function costLine(usage) {
  const u = usage || {}
  const input = count(u.input_tokens) + count(u.cache_read_input_tokens) + count(u.cache_creation_input_tokens)
  return 'Cost: ' + input + ' input tokens (' + count(u.cache_read_input_tokens) + ' read from cache), ' + count(u.output_tokens) + ' output tokens.'
}

// The proposal file the analyst reads.
export function proposalMarkdown({ dish, text, usage, effort, at }) {
  const u = usage || {}
  const lines = [
    '---',
    'doc: lesson-proposal',
    'dish: ' + dish,
    'status: proposed',
    'source: handoff fork of the Planner session',
    'effort: ' + (effort || 'low'),
    'input_tokens: ' + count(u.input_tokens),
    'cache_read_input_tokens: ' + count(u.cache_read_input_tokens),
    'cache_creation_input_tokens: ' + count(u.cache_creation_input_tokens),
    'output_tokens: ' + count(u.output_tokens),
    'created: ' + new Date(at).toISOString(),
    '---',
    '',
    '# Lesson proposal for ' + dish,
    '',
    'A quick fork of the Planner session proposed this at handoff. Nothing has been filed. The analyst confirms it against this dish\'s artifacts and files it through the usual retro path, or drops it.',
    '',
    costLine(usage),
    '',
    '> ' + String(text).trim().replace(/\n+/g, ' '),
    '',
  ]
  return lines.join('\n')
}
