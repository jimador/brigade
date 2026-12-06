#!/bin/sh
# Judges one item of the pair stand-in: judge.sh <item> <build folder>.
here=$(cd "$(dirname "$0")" && pwd)
exec node "$here/judge.mjs" "$here/items/$1/hidden/cases.json" "$1" "$2"
