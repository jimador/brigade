# The gate and the regression suite clear the plugin settings a Claude Code session exports, so
# running them from inside a session gives the same result as running them from a plain shell.

test_hermetic_clears_session_settings() {
  out="$(env BRIGADE_STATION=beta BRIGADE_USER_STATION=alpha BRIGADE_USER_STORE_ROOT=/path/to/store \
    BRIGADE_USER_DISK_BUDGET_GB=5 BRIGADE_USER_SOMETHING_NEW=1 HERMETIC_KEEP=1 \
    bash -c '. "$1/test/hermetic.sh"; env' _ "$ROOT")"
  if printf '%s\n' "$out" | grep -Eq '^(BRIGADE_STATION|BRIGADE_USER_[A-Za-z0-9_]*)='; then
    fail "test/hermetic.sh left a session setting behind: $(printf '%s\n' "$out" | grep -E '^BRIGADE_')"
  fi
  printf '%s\n' "$out" | grep -Fxq 'HERMETIC_KEEP=1' || fail "test/hermetic.sh cleared a variable it does not own"
}

test_hermetic_runs_first() {
  first_check="$(grep -n 'bash -n' "$ROOT/test/gate.sh" | head -1 | cut -d: -f1)"
  sourced="$(grep -n '^\. test/hermetic.sh' "$ROOT/test/gate.sh" | head -1 | cut -d: -f1)"
  [ -n "$sourced" ] && [ "$sourced" -lt "$first_check" ] || fail "test/gate.sh must source test/hermetic.sh before its first check"
  first_test="$(grep -n '^test_' "$ROOT/test/regression.sh" | head -1 | cut -d: -f1)"
  sourced="$(grep -n 'test/hermetic.sh"$' "$ROOT/test/regression.sh" | head -1 | cut -d: -f1)"
  [ -n "$sourced" ] && [ "$sourced" -lt "$first_test" ] || fail "test/regression.sh must source test/hermetic.sh before its tests"
  if env | grep -Eq '^(BRIGADE_STATION|BRIGADE_USER_[A-Za-z0-9_]*)='; then
    fail "the regression suite is running with a session setting: $(env | grep -E '^BRIGADE_(STATION|USER_)')"
  fi
}

run_test test_hermetic_clears_session_settings
run_test test_hermetic_runs_first
