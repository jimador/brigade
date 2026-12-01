# A station's evidence kinds classify commands that the code kinds leave unknown.
test_f12_evidence_station_kind() {
  node --test "$ROOT/test/scripts/brigade-evidence.test.mjs" >/dev/null 2>&1 \
    || fail "brigade-evidence station classification test failed"
}

run_test test_f12_evidence_station_kind
