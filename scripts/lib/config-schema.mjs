// A small JSON Schema checker for the brigade config, with no dependencies. It covers the
// draft-07 parts the generated schema uses: type (with null), enum, const, properties,
// required, additionalProperties, items, anyOf, $ref to #/definitions, and minimum.
//
// validateConfig(schema, value, { partial }) returns [{ path, message }]. Partial mode is for
// one file, which may hold any part of the config, so required keys are not checked there.
// Paths read like kinds[render].gate or review.redTeam.lenses[0], naming list entries by their
// id or name when they have one, so a message points at the entry a person wrote.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)

function matchesType(want, v) {
  const got = typeOf(v)
  if (want === 'number') return got === 'number' || got === 'integer'
  return got === want
}

function entryLabel(item, i) {
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    if (typeof item.id === 'string') return item.id
    if (typeof item.name === 'string') return item.name
  }
  return String(i)
}

export function validateConfig(schema, value, { partial = false } = {}) {
  const problems = []
  const resolve = (s) => {
    let guard = 0
    while (s && s.$ref && guard++ < 50) {
      const name = decodeURIComponent(s.$ref.replace(/^#\/definitions\//, ''))
      s = schema.definitions ? schema.definitions[name] : undefined
    }
    return s || {}
  }
  const walk = (s, v, at) => {
    s = resolve(s)
    if (s.anyOf) {
      // Pass when any branch passes; otherwise report the branch that got furthest.
      let best = null
      for (const branch of s.anyOf) {
        const sub = []
        walkInto(branch, v, at, sub)
        if (!sub.length) return
        if (!best || sub.length < best.length) best = sub
      }
      problems.push(...best)
      return
    }
    walkInto(s, v, at, problems)
  }
  const walkInto = (s, v, at, out) => {
    s = resolve(s)
    if (s.anyOf) {
      const before = problems.length
      walk(s, v, at)
      out.push(...problems.splice(before))
      return
    }
    const where = at || '(root)'
    if (s.type) {
      const types = Array.isArray(s.type) ? s.type : [s.type]
      if (!types.some((t) => matchesType(t, v))) {
        out.push({ path: where, message: `want ${types.join(' or ')}, got ${JSON.stringify(v)}` })
        return
      }
    }
    if ('const' in s && v !== s.const) out.push({ path: where, message: `must be ${JSON.stringify(s.const)}` })
    if (s.enum && !s.enum.some((e) => e === v)) {
      out.push({ path: where, message: `must be one of ${s.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(v)})` })
    }
    if (typeof s.minimum === 'number' && typeof v === 'number' && v < s.minimum) {
      out.push({ path: where, message: `must be at least ${s.minimum}` })
    }
    if (Array.isArray(v) && s.items) {
      v.forEach((item, i) => {
        const before = problems.length
        walk(s.items, item, `${at}[${entryLabel(item, i)}]`)
        out.push(...problems.splice(before))
      })
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const props = s.properties || {}
      if (!partial) {
        for (const key of s.required || []) {
          if (!(key in v)) out.push({ path: at ? `${at}.${key}` : key, message: 'missing' })
        }
      }
      for (const [key, child] of Object.entries(v)) {
        const path = at ? `${at}.${key}` : key
        const before = problems.length
        if (key in props) walk(props[key], child, path)
        else if (s.additionalProperties === false) out.push({ path, message: 'unknown key' })
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') walk(s.additionalProperties, child, path)
        out.push(...problems.splice(before))
      }
    }
  }
  walk(schema, value, '')
  return problems
}
