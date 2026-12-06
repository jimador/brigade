// The checker both scripts in this stand-in share. It loads the build's calc.mjs, calls the
// function the item's hidden cases name, and prints the one judge line.
// Usage: node judge.mjs <cases.json> <item> <build folder>
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'

const [casesFile, item, build] = process.argv.slice(2)
let spec
try {
  spec = JSON.parse(fs.readFileSync(casesFile, 'utf8'))
} catch (err) {
  // No hidden cases for this item means the stand-in itself is broken.
  console.error('no hidden cases for ' + item + ': ' + err.message)
  process.exit(2)
}
let fn = null
try {
  const mod = await import(pathToFileURL(path.join(build, 'calc.mjs')).href)
  if (typeof mod[spec.fn] === 'function') fn = mod[spec.fn]
} catch {
  // A module that does not load scores nothing and is not valid.
}
let passed = 0
for (const c of spec.cases) {
  try {
    if (fn && isDeepStrictEqual(fn(...c.args), c.want)) passed++
  } catch {
    // A case that throws simply fails.
  }
}
console.log(item + ' valid=' + (fn ? 1 : 0) + ' passed=' + passed + ' total=' + spec.cases.length)
