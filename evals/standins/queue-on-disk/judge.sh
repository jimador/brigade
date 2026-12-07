#!/bin/sh
# Scores one finished build of the queue-on-disk stand-in against an item's hidden tests.
#
#   judge.sh <item> <build folder>
#
# Prints exactly one line, "<item> valid=<0|1> passed=<k> total=<n>", and exits 0. It exits 2,
# with a message on stderr, only when the stand-in itself (or the call) is broken.
# The build folder is never changed: the judge works on a throwaway copy.
set -eu

if [ $# -ne 2 ]; then
  echo "usage: judge.sh <item> <build folder>" >&2
  exit 2
fi
item=$1
case $item in
  '' | . | .. | */*)
    echo "judge.sh: an item is a plain folder name under items/, got '$item'" >&2
    exit 2
    ;;
esac
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
hidden=$here/items/$item/hidden
if [ ! -d "$here/items/$item" ]; then
  echo "judge.sh: no item folder items/$item" >&2
  exit 2
fi
if [ ! -d "$hidden" ]; then
  echo "judge.sh: items/$item has no hidden/ folder" >&2
  exit 2
fi
if [ ! -d "$2" ]; then
  echo "judge.sh: no build folder at $2" >&2
  exit 2
fi

# The total comes from the hidden file, not from Node. When a test file cannot load, Node
# reports the whole file as one failure, so its own count would be 1 whatever the file holds.
total=$(cat "$hidden"/*.test.js 2>/dev/null | grep -c '^test(' || true)
if [ "$total" -eq 0 ]; then
  echo "judge.sh: items/$item/hidden/ holds no top-level tests" >&2
  exit 2
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/standin-judge.XXXXXX")
trap 'rm -rf "$work"' EXIT
cp -R "$2/." "$work/"

# A module that does not even load scores nothing.
if ! (cd "$work" && node -e "import('./src/queue.js')") >/dev/null 2>&1; then
  echo "$item valid=0 passed=0 total=$total"
  exit 0
fi

# Put the hidden tests in a folder of their own, replacing anything the build left there.
rm -rf "$work/test-hidden"
mkdir "$work/test-hidden"
cp -R "$hidden/." "$work/test-hidden/"

# Failing tests make node exit 1, which is an ordinary result here, not a broken judge.
out=$(cd "$work" && node --test --test-reporter=tap --test-timeout=20000 test-hidden/*.test.js 2>/dev/null) || true
passed=$(printf '%s\n' "$out" | grep -c '^ok [0-9]' || true)
failed=$(printf '%s\n' "$out" | grep -c '^not ok [0-9]' || true)

if [ $((passed + failed)) -ne "$total" ]; then
  echo "$item valid=0 passed=0 total=$total"
else
  echo "$item valid=1 passed=$passed total=$total"
fi
exit 0
