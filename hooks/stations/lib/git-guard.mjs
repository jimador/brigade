// Spots forced git cleanups in a shell command a subagent wants to run through the Bash tool.
//
// The check is static: the command is split into shell words and commands, never run. It
// looks through env assignments, wrapper programs such as env, sudo and xargs, git's global
// options, quoting, separators, subshells, command substitutions, heredocs and nested
// "sh -c" or eval strings. When the command cannot be read with confidence the answer is a
// refusal, because guessing "fine" is how a forced delete slips through.

export const GUARD_REASON_PREFIX = 'Brigade refuses forced git cleanup from a subagent'

// How deep substitutions and nested shell strings may go before we stop reading.
const MAX_DEPTH = 5

const BUSSER = 'or leave it for the busser, which never forces.'

// Thrown when the command cannot be read; turned into a refusal at the top.
class Unreadable extends Error {}

/**
 * Returns a short reason when the command would force a git cleanup, else null.
 * @param {string} command the shell command string the Bash tool would run
 * @returns {string|null} a reason starting with GUARD_REASON_PREFIX, or null when it is fine
 */
export function forcedGitCommand(command) {
  if (typeof command !== 'string') return null
  try {
    return checkSource(command, 0)
  } catch (err) {
    if (err instanceof Unreadable) {
      return GUARD_REASON_PREFIX + ': could not read the command (' + err.message + '), so it cannot be checked. Split it into simpler commands.'
    }
    throw err
  }
}

function checkSource(source, depth) {
  if (depth > MAX_DEPTH) throw new Unreadable('nested too deep')
  const scanner = { src: source, i: 0, commands: [] }
  scanList(scanner, depth, false)
  for (const words of scanner.commands) {
    const reason = checkCommand(words, depth)
    if (reason) return reason
  }
  return null
}

// ---------------------------------------------------------------------------------------
// Reading the shell text into commands. Each command is a list of words, and each word is
// { text, dynamic }: text is the word with quotes removed, dynamic says part of it comes
// from a variable or a substitution, so its real value is unknown. Commands found inside
// substitutions are collected into the same list as the outer ones.

function scanList(s, depth, inSubstitution) {
  if (depth > MAX_DEPTH) throw new Unreadable('nested too deep')
  const src = s.src
  let words = []
  let word = null
  let parens = 0
  const heredocs = []
  const take = () => (word ??= { text: '', dynamic: false })
  const endWord = () => { if (word) words.push(word); word = null }
  const endCommand = () => { endWord(); if (words.length) s.commands.push(words); words = [] }

  while (s.i < src.length) {
    const c = src[s.i]
    const next = src[s.i + 1]
    if (c === '\\') {
      if (next === '\n') { s.i += 2; continue }
      take().text += next ?? '\\'
      s.i += next === undefined ? 1 : 2
      continue
    }
    if (c === "'") {
      const end = src.indexOf("'", s.i + 1)
      if (end < 0) throw new Unreadable('unterminated single quote')
      take().text += src.slice(s.i + 1, end)
      s.i = end + 1
      continue
    }
    if (c === '"') { s.i++; readDouble(s, take(), depth); continue }
    if (c === '\x60') { readBacktick(s, take(), depth); continue }
    if (c === '$') { readDollar(s, take(), depth); continue }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); s.i++; continue }
    if (c === '\n') { endCommand(); s.i++; readHeredocBodies(s, heredocs, depth); continue }
    if (c === '#' && !word) {
      while (s.i < src.length && src[s.i] !== '\n') s.i++
      continue
    }
    if (c === '&' && (next === '>' || (word && (src[s.i - 1] === '>' || src[s.i - 1] === '<')))) {
      // A redirection such as &>file or 2>&1, not a separator.
      take().text += c
      s.i++
      continue
    }
    if (c === ';' || c === '|' || c === '&') { endCommand(); s.i++; continue }
    if (c === '(') { endCommand(); parens++; s.i++; continue }
    if (c === ')') {
      endCommand()
      s.i++
      if (parens > 0) { parens--; continue }
      if (inSubstitution) {
        if (heredocs.length) throw new Unreadable('unterminated heredoc')
        return
      }
      continue
    }
    if (c === '<' && next === '<' && src[s.i + 2] !== '<') {
      endWord()
      s.i += 2
      heredocs.push(readHeredocStart(s))
      continue
    }
    take().text += c
    s.i++
  }
  if (inSubstitution) throw new Unreadable('unclosed $(')
  if (heredocs.length) throw new Unreadable('unterminated heredoc')
  endCommand()
}

// Reads a double-quoted string; s.i starts just after the opening quote.
function readDouble(s, word, depth) {
  const src = s.src
  while (s.i < src.length) {
    const c = src[s.i]
    if (c === '"') { s.i++; return }
    if (c === '\\') {
      const next = src[s.i + 1]
      if (next === '\n') { s.i += 2; continue }
      if (next !== undefined && '$\x60"\\'.includes(next)) { word.text += next; s.i += 2; continue }
      word.text += c
      s.i++
      continue
    }
    if (c === '\x60') { readBacktick(s, word, depth); continue }
    if (c === '$') { readDollar(s, word, depth); continue }
    word.text += c
    s.i++
  }
  throw new Unreadable('unterminated double quote')
}

// Reads a backtick substitution and checks the commands inside it.
function readBacktick(s, word, depth) {
  const src = s.src
  let j = s.i + 1
  let inner = ''
  while (j < src.length && src[j] !== '\x60') {
    if (src[j] === '\\' && src[j + 1] !== undefined && '\x60$\\'.includes(src[j + 1])) {
      inner += src[j + 1]
      j += 2
    } else {
      inner += src[j]
      j++
    }
  }
  if (j >= src.length) throw new Unreadable('unterminated backtick')
  s.i = j + 1
  word.dynamic = true
  scanNested(inner, depth + 1, s.commands)
}

// Reads whatever starts with a dollar sign: a substitution, arithmetic, a variable, or a
// plain dollar.
function readDollar(s, word, depth) {
  const src = s.src
  const next = src[s.i + 1]
  if (next === '(' && src[s.i + 2] === '(') {
    // Arithmetic: skip to the matching )), but still look for substitutions inside it.
    const end = matching(src, s.i + 1, '(', ')')
    const inner = src.slice(s.i + 3, end - 1)
    s.i = end + 1
    word.dynamic = true
    if (inner.includes('$(') || inner.includes('\x60')) scanExpansions(inner, depth + 1, s.commands)
    return
  }
  if (next === '(') {
    s.i += 2
    word.dynamic = true
    scanList(s, depth + 1, true)
    return
  }
  if (next === '{') {
    // A parameter expansion; its default value can hold a substitution of its own.
    const end = matching(src, s.i + 1, '{', '}')
    const inner = src.slice(s.i + 2, end)
    s.i = end + 1
    word.dynamic = true
    scanExpansions(inner, depth + 1, s.commands)
    return
  }
  if (next === "'") {
    // ANSI-C quoting: keep each escaped character, drop the backslash.
    let j = s.i + 2
    while (j < src.length && src[j] !== "'") {
      if (src[j] === '\\' && j + 1 < src.length) { word.text += src[j + 1]; j += 2 } else { word.text += src[j]; j++ }
    }
    if (j >= src.length) throw new Unreadable('unterminated single quote')
    s.i = j + 1
    return
  }
  if (next === '"') { s.i += 2; readDouble(s, word, depth); return }
  const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(src.slice(s.i + 1))
  if (name) {
    word.text += '$' + name[0]
    word.dynamic = true
    s.i += 1 + name[0].length
    return
  }
  word.text += '$'
  s.i++
}

// The index of the bracket closing the one at src[open]; throws when there is none.
function matching(src, open, left, right) {
  let level = 0
  for (let j = open; j < src.length; j++) {
    if (src[j] === left) level++
    else if (src[j] === right && --level === 0) return j
  }
  throw new Unreadable('unbalanced ' + left)
}

// Runs a nested command string (a backtick body) through the full reader.
function scanNested(text, depth, commands) {
  if (depth > MAX_DEPTH) throw new Unreadable('nested too deep')
  scanList({ src: text, i: 0, commands }, depth, false)
}

// Finds substitutions inside text that is otherwise data: a heredoc body, a parameter
// expansion, arithmetic.
function scanExpansions(text, depth, commands) {
  if (depth > MAX_DEPTH) throw new Unreadable('nested too deep')
  const s = { src: text, i: 0, commands }
  const sink = { text: '', dynamic: false }
  while (s.i < text.length) {
    const c = text[s.i]
    if (c === '\\') { s.i += 2; continue }
    if (c === '\x60') { readBacktick(s, sink, depth); continue }
    if (c === '$') { readDollar(s, sink, depth); continue }
    s.i++
  }
}

// Reads the delimiter after << and remembers how to find the end of the body.
function readHeredocStart(s) {
  const src = s.src
  let stripTabs = false
  if (src[s.i] === '-') { stripTabs = true; s.i++ }
  while (src[s.i] === ' ' || src[s.i] === '\t') s.i++
  let raw = ''
  let quote = null
  while (s.i < src.length) {
    const c = src[s.i]
    if (quote) {
      if (c === quote) quote = null
      raw += c
      s.i++
      continue
    }
    if (c === "'" || c === '"') { quote = c; raw += c; s.i++; continue }
    if (/[\s;&|()<>]/.test(c)) break
    raw += c
    s.i++
  }
  if (quote) throw new Unreadable('unterminated quote in a heredoc delimiter')
  const delimiter = raw.replace(/['"\\]/g, '')
  if (!delimiter) throw new Unreadable('heredoc without a delimiter')
  return { delimiter, stripTabs, quoted: /['"\\]/.test(raw) }
}

// Skips the bodies of heredocs opened on the line just ended. An unquoted body still runs
// its substitutions, so those are checked; the rest of the body is data.
function readHeredocBodies(s, heredocs, depth) {
  const src = s.src
  while (heredocs.length) {
    const doc = heredocs.shift()
    let body = ''
    for (;;) {
      if (s.i >= src.length) throw new Unreadable('unterminated heredoc')
      const nl = src.indexOf('\n', s.i)
      const line = src.slice(s.i, nl < 0 ? src.length : nl)
      s.i = nl < 0 ? src.length : nl + 1
      if ((doc.stripTabs ? line.replace(/^\t+/, '') : line) === doc.delimiter) break
      body += line + '\n'
    }
    if (!doc.quoted) scanExpansions(body, depth + 1, s.commands)
  }
}

// ---------------------------------------------------------------------------------------
// Judging one command: peel off prefixes and wrappers until the real program shows, then
// look at git's arguments.

const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'else', 'elif', 'do', 'while', 'until'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])

function basename(path) {
  return path.slice(path.lastIndexOf('/') + 1)
}

// Skips a run of options starting at k. Short options listed in valueShorts and long ones
// in valueLongs take a value, attached or as the next word. Returns the first non-option.
function skipOptions(words, k, valueShorts = '', valueLongs = []) {
  while (k < words.length) {
    const t = words[k].text
    if (t === '--') return k + 1
    if (!t.startsWith('-') || t === '-') return k
    if (t.startsWith('--')) {
      k += !t.includes('=') && valueLongs.includes(t) ? 2 : 1
      continue
    }
    let consumed = 1
    for (let j = 1; j < t.length; j++) {
      if (valueShorts.includes(t[j])) { if (j === t.length - 1) consumed = 2; break }
    }
    k += consumed
  }
  return k
}

function checkCommand(words, depth) {
  let k = 0
  for (; k < words.length; k++) {
    const t = words[k].text
    if (KEYWORDS.has(t) || ASSIGNMENT.test(t)) continue
    if (/^\d*(?:>>?|<|&>>?|>&|<&|>\||<>)$/.test(t)) { k++; continue }
    if (/^\d*(?:>|<|&>)/.test(t)) continue
    break
  }
  if (k >= words.length) return null
  const name = basename(words[k].text)
  const rest = words.slice(k + 1)
  const after = (index) => checkCommand(rest.slice(index), depth)

  switch (name) {
    case 'git':
      return checkGit(rest)
    case 'for': case 'case': case 'select': case 'echo': case 'printf':
      return null
    case 'command':
      if (rest.some((w) => w.text === '-v' || w.text === '-V')) return null
      return after(skipOptions(rest, 0))
    case 'builtin': case 'nohup': case 'time':
      return after(skipOptions(rest, 0))
    case 'exec':
      return after(skipOptions(rest, 0, 'a', ['--argv0']))
    case 'nice':
      return after(skipOptions(rest, 0, 'n', ['--adjustment']))
    case 'sudo':
      return after(skipOptions(rest, 0, 'ugpCDRTUrt', ['--user', '--group', '--prompt', '--close-from', '--chdir', '--chroot', '--command-timeout', '--other-user', '--role', '--type']))
    case 'doas':
      return after(skipOptions(rest, 0, 'uC'))
    case 'stdbuf':
      return after(skipOptions(rest, 0, 'ioe', ['--input', '--output', '--error']))
    case 'timeout':
      return after(skipOptions(rest, 0, 'sk', ['--signal', '--kill-after']) + 1)
    case 'xargs':
      return after(skipOptions(rest, 0, 'ILnPsEda', ['--arg-file', '--delimiter', '--eof', '--replace', '--max-lines', '--max-args', '--max-procs', '--max-chars', '--process-slot-var']))
    case 'env':
      return checkEnv(rest, depth)
    case 'eval':
      return checkSource(rest.map((w) => w.text).join(' '), depth + 1)
    case 'find':
      return checkFindExec(rest, depth)
  }
  if (SHELLS.has(name)) return checkShell(rest, depth)
  // An unknown program name built from a variable or substitution could be git.
  if (words[k].dynamic) return checkGit(rest)
  return null
}

function checkEnv(rest, depth) {
  for (let k = 0; k < rest.length; k++) {
    const t = rest[k].text
    if (t === '-S' || t === '--split-string') {
      return checkSource(rest.slice(k + 1).map((w) => w.text).join(' '), depth + 1)
    }
    if (t.startsWith('--split-string=') || (t.startsWith('-S') && !t.startsWith('--'))) {
      const head = t.startsWith('-S') ? t.slice(2) : t.slice('--split-string='.length)
      return checkSource([head, ...rest.slice(k + 1).map((w) => w.text)].join(' '), depth + 1)
    }
    if (t === '--') return checkCommand(rest.slice(k + 1), depth)
    if (['-u', '-C', '-P', '--unset', '--chdir'].includes(t)) { k++; continue }
    if (t.startsWith('-') && t !== '-') continue
    return checkCommand(rest.slice(k), depth)
  }
  return null
}

// sh -c '...' and friends: read the string after -c as a command of its own.
function checkShell(rest, depth) {
  for (let k = 0; k < rest.length; k++) {
    const t = rest[k].text
    if (t === '--' || t === '-' || !/^[-+]/.test(t)) return null
    if (['-o', '+o', '-O', '+O', '--rcfile', '--init-file'].includes(t)) { k++; continue }
    if (!t.startsWith('--') && t.startsWith('-') && t.slice(1).includes('c')) {
      const payload = rest[k + 1]
      return payload ? checkSource(payload.text, depth + 1) : null
    }
  }
  return null
}

function checkFindExec(rest, depth) {
  for (let k = 0; k < rest.length; k++) {
    if (!['-exec', '-execdir', '-ok', '-okdir'].includes(rest[k].text)) continue
    let end = k + 1
    while (end < rest.length && rest[end].text !== ';' && rest[end].text !== '+') end++
    const reason = checkCommand(rest.slice(k + 1, end), depth)
    if (reason) return reason
    k = end
  }
  return null
}

// Global options that take the next word as their value, as in git -C /path/to/repo.
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix'])

function checkGit(args) {
  let k = 0
  while (k < args.length && args[k].text.startsWith('-')) k += GIT_VALUE_OPTIONS.has(args[k].text) ? 2 : 1
  if (k >= args.length) return null
  const rest = args.slice(k + 1)
  switch (args[k].text) {
    case 'branch': return checkBranch(rest)
    case 'worktree': return checkWorktree(rest)
    case 'clean': return checkClean(rest)
  }
  return null
}

// True when a long option name is an abbreviation git would accept for full.
function abbreviates(name, full, shortest) {
  return name.length >= shortest && full.startsWith(name)
}

function checkBranch(args) {
  let del = false
  let force = false
  for (let k = 0; k < args.length; k++) {
    const t = args[k].text
    if (t === '--') break
    if (t.startsWith('--')) {
      const name = t.slice(2).split('=')[0]
      if (abbreviates(name, 'delete', 3)) del = true
      else if (abbreviates(name, 'force', 4)) force = true
      continue
    }
    if (!t.startsWith('-') || t === '-') continue
    for (let j = 1; j < t.length; j++) {
      const ch = t[j]
      if (ch === 'D') { del = true; force = true }
      else if (ch === 'd') del = true
      else if (ch === 'f') force = true
      else if (ch === 'u') { if (j === t.length - 1) k++; break }
    }
  }
  if (!del || !force) return null
  return GUARD_REASON_PREFIX + ': git branch -D. Use git branch -d, ' + BUSSER
}

function checkWorktree(args) {
  const sub = args.findIndex((w) => !w.text.startsWith('-'))
  if (sub < 0 || args[sub].text !== 'remove') return null
  for (const { text: t } of args.slice(sub + 1)) {
    if (t === '--') break
    const forced = t.startsWith('--')
      ? abbreviates(t.slice(2), 'force', 1)
      : t.startsWith('-') && t.slice(1).includes('f')
    if (forced) return GUARD_REASON_PREFIX + ': git worktree remove --force. Use git worktree remove without --force, ' + BUSSER
  }
  return null
}

function checkClean(args) {
  const seen = new Set()
  for (let k = 0; k < args.length; k++) {
    const t = args[k].text
    if (t === '--') break
    if (t.startsWith('--')) {
      const name = t.slice(2).split('=')[0]
      if (abbreviates(name, 'force', 1)) seen.add('f')
      else if (abbreviates(name, 'dry-run', 1)) seen.add('n')
      else if (abbreviates(name, 'exclude', 1) && !t.includes('=')) k++
      continue
    }
    if (!t.startsWith('-') || t === '-') continue
    for (let j = 1; j < t.length; j++) {
      if (t[j] === 'e') { if (j === t.length - 1) k++; break }
      seen.add(t[j])
    }
  }
  if (seen.has('n') || !seen.has('f') || !seen.has('d')) return null
  if (!seen.has('x') && !seen.has('X')) return null
  const shown = seen.has('x') ? 'git clean -fdx' : 'git clean -fdX'
  return GUARD_REASON_PREFIX + ': ' + shown + '. Use git clean -n to see what it would delete, ' + BUSSER
}
