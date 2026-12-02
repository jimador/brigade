# Pins for brigade-status's store and resources sections: an empty repo prints exactly the
# committed base case, and text mode runs with no jq or python on PATH.
# test/scripts/status-store-leases.test.mjs covers the stale marking with a stand-in brigade-coord.

status34_run() {
  local repo="$1"
  shift
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_USER_STORE_ROOT -u BRIGADE_USER_DISK_BUDGET_GB -u CLAUDE_PROJECT_DIR \
    HOME="$TMP_ROOT/status34-home" BRIGADE_HOME="$TMP_ROOT/status34-home/.brigade" BRIGADE_PROJECT_DIR="$repo" "$@"
}

status34_test_base_case_matches_the_fixture() {
  local repo="$TMP_ROOT/status34-a" out
  store31_repo "$repo"
  out="$(status34_run "$repo" bash "$ROOT/scripts/brigade-status")" || fail "brigade-status failed in an empty repo"
  [ "$out" = "$(cat "$ROOT/test/fixtures/status/base-case.txt")" ] || fail "brigade-status base case drifted from test/fixtures/status/base-case.txt: $out"
}

status34_test_text_mode_needs_no_jq() {
  local repo="$TMP_ROOT/status34-b" bin="$TMP_ROOT/status34-bin" tool where out
  store31_repo "$repo"
  printf 'x\n' >"$repo/x.bin"
  store31_run "$repo" put "$repo/x.bin" --class final --dish d1 --by i1 >/dev/null || fail "put failed"
  mkdir -p "$bin"
  for tool in node git bash sh awk sed grep ls cat tail head dirname basename tr sort wc mkdir env pwd cut date find; do
    where="$(command -v "$tool" || true)"
    case "$where" in /*) ln -sf "$where" "$bin/$tool" ;; esac
  done
  if PATH="$bin" command -v jq >/dev/null 2>&1; then fail "the jq-free PATH still has jq"; fi
  out="$(status34_run "$repo" env PATH="$bin" bash "$ROOT/scripts/brigade-status")" || fail "brigade-status failed without jq: $out"
  printf '%s\n' "$out" | grep -q '^## store$' || fail "the store section is missing without jq: $out"
  printf '%s\n' "$out" | grep -q '^  final: 1 object, 2 B$' || fail "the store section did not list the final class: $out"
}

run_test status34_test_base_case_matches_the_fixture
run_test status34_test_text_mode_needs_no_jq
