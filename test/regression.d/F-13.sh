# Rehearsal checks a station kind's Verify can run, and leaves build items alone.
test_f13_rehearse_station_verify() {
  node --test --test-name-pattern='station:' "$ROOT/test/scripts/brigade-rehearse.test.mjs" >/dev/null 2>&1 \
    || fail "brigade-rehearse station Verify tests failed"
}

run_test test_f13_rehearse_station_verify
