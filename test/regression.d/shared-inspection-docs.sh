# Pins the docs for fewer subagent dispatches: the execute companion explains the shared
# inspector for docs, test and config items, and the handoff companion keeps the red team to
# one round unless the verify pass confirmed an error.

shared_has() {
  tr '\n' ' ' <"$ROOT/$1" | tr -s ' ' | grep -qF -- "$2" || fail "$1 does not say: $2"
}

test_shared_inspection_docs() {
  shared_has skills/brigade/EXECUTE.md 'share one inspector dispatch'
  shared_has skills/brigade/EXECUTE.md 'a FAIL sends only that item to rework'
  shared_has skills/brigade/HANDOFF.md 'one round is the default'
  shared_has skills/brigade/HANDOFF.md 'only when the verify pass confirmed at least one'
  grep -q 'changeIsLight' "$ROOT/workflows/brigade-execute.js" || fail "bundled execute lacks changeIsLight"
}

run_test test_shared_inspection_docs
