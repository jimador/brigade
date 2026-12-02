# Pins for resource leases in brigade-coord and for how it finds the repo. The behaviour is
# covered by test/scripts/leases-resources.test.mjs and test/scripts/leases-repo-root.test.mjs;
# these pin the promises other parts of the fleet lean on.

f29_coord() {
  BRIGADE_PROJECT_DIR="$1" CLAUDE_PROJECT_DIR='' CODEX_PROJECT_DIR='' "$ROOT/scripts/brigade-coord" "${@:2}"
}

f29_test_capacity_and_budget_limits() {
  local dir status
  dir="$TMP_ROOT/f29-limits"
  mkdir -p "$dir/.brigade"
  f29_coord "$dir" res-acquire gpu dish-a --kind capacity --limit 2 --run-dir "$dir/r/a" >/dev/null || fail "capacity: first holder refused"
  f29_coord "$dir" res-acquire gpu dish-b --kind capacity --limit 2 --run-dir "$dir/r/b" >/dev/null || fail "capacity: second holder refused"
  set +e
  f29_coord "$dir" res-acquire gpu dish-c --kind capacity --limit 2 --run-dir "$dir/r/c" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 3 ] || fail "capacity 2 let a third holder in (exit $status)"
  f29_coord "$dir" res-acquire hours dish-a --kind budget --amount 10 --limit 10 --run-dir "$dir/r/a" >/dev/null || fail "budget: a draw of exactly 10 was refused"
  f29_coord "$dir" res-release hours dish-a >/dev/null || fail "budget: release failed"
  set +e
  f29_coord "$dir" res-acquire hours dish-b --kind budget --amount 1 --limit 10 --run-dir "$dir/r/b" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 3 ] || fail "budget 10 allowed a draw past 10 after a release (exit $status)"
}

f29_test_status_unchanged() {
  local dir out
  dir="$TMP_ROOT/f29-status"
  mkdir -p "$dir/.brigade"
  f29_coord "$dir" acquire shared claude >/dev/null
  f29_coord "$dir" res-acquire gpu shared --kind mutex --run-dir "$dir/r" >/dev/null
  out="$(f29_coord "$dir" status shared)"
  python3 - "$out" <<'PY' || fail "brigade-coord status changed shape once resource holds exist"
import json, sys
doc = json.loads(sys.argv[1])
want = ["held", "schema", "dish", "runtime", "owner", "acquired_at", "heartbeat_at", "operation_busy"]
if list(doc) != want:
    raise SystemExit(f"status keys {list(doc)}")
PY
}

f29_test_break_dead_needs_proof() {
  local dir status
  dir="$TMP_ROOT/f29-dead"
  mkdir -p "$dir/.brigade" "$dir/run"
  f29_coord "$dir" res-acquire gpu dish-a --kind mutex --run-dir "$dir/run" >/dev/null
  set +e
  f29_coord "$dir" res-break --dead gpu "$dir/run" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 3 ] || fail "res-break --dead released a run with no exit or pid file (exit $status)"
  printf '0\n' >"$dir/run/exit"
  f29_coord "$dir" res-break --dead gpu "$dir/run" >/dev/null || fail "res-break --dead refused a run with an exit file"
}

f29_test_coord_never_time_expires() {
  # Neither kind of lease expires on a timer: only a release, a forced break or a proven-dead
  # run folder removes one.
  if grep -Eq 'heartbeat_at.*(Date\.now|getTime)|expire[sd]? (after|when)' "$ROOT/scripts/brigade-coord"; then
    fail "brigade-coord grew a time-based lease expiry"
  fi
}

run_test f29_test_capacity_and_budget_limits
run_test f29_test_status_unchanged
run_test f29_test_break_dead_needs_proof
run_test f29_test_coord_never_time_expires
