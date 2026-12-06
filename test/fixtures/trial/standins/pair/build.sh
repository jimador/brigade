#!/bin/sh
# Builds the pair stand-in in the current folder: one module with some behaviour left
# unwritten, a test of the part that already works, and one commit.
set -e
cat > calc.mjs <<'EOF'
// A small list helper module. Some of its functions are not written yet.
export function sum(xs) {
  throw new Error('sum is not written yet')
}
export function max(xs) {
  throw new Error('max is not written yet')
}
export function count(xs) {
  return xs.length
}
EOF
cat > calc.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { count } from './calc.mjs'
assert.equal(count([1, 2]), 2)
EOF
node calc.test.mjs
git init -q
git add calc.mjs calc.test.mjs
git -c commit.gpgsign=false -c user.name=alex -c user.email=alex@example.com commit -q -m "Start the calculator"
