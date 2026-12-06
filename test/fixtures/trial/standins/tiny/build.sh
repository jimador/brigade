#!/bin/sh
# Builds the tiny stand-in in the current folder: one module with some behaviour left
# unwritten, a test of the part that already works, and one commit.
set -e
cat > calc.mjs <<'EOF'
// A small calculator. Some of its functions are not written yet.
export function sum(xs) {
  throw new Error('sum is not written yet')
}
export function double(x) {
  throw new Error('double is not written yet')
}
export function negate(x) {
  return -x
}
export function abs(x) {
  throw new Error('abs is not written yet')
}
EOF
cat > calc.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { negate } from './calc.mjs'
assert.equal(negate(2), -2)
EOF
node calc.test.mjs
git init -q
git add calc.mjs calc.test.mjs
git -c commit.gpgsign=false -c user.name=alex -c user.email=alex@example.com commit -q -m "Start the calculator"
