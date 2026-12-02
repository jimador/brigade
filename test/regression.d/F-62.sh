# Pins for execute's champion review: blind judges for items whose kind compares, decided and
# recorded under the land lock, and the handoff that shows only champions.

test_champion_execute_node_tests() {
  node --test "$ROOT/test/scripts/execute-champion.test.mjs" >"$TMP_ROOT/champion-execute.log" 2>&1 \
    || fail "execute champion tests failed: $(tail -20 "$TMP_ROOT/champion-execute.log")"
}

test_champion_execute_docs() {
  grep -q '^## Champion review$' "$ROOT/skills/brigade/EXECUTE.md" || fail "EXECUTE.md has no Champion review section"
  grep -q 'champion_review' "$ROOT/skills/brigade/EXECUTE.md" || fail "EXECUTE.md does not name the champion_review block"
  grep -q '^## Champion review at handoff$' "$ROOT/skills/brigade/HANDOFF.md" || fail "HANDOFF.md has no Champion review at handoff section"
  grep -q 'lists that block' "$ROOT/skills/brigade/HANDOFF.md" || fail "HANDOFF.md does not say the handoff lists champion_review"
  grep -q 'It shows only champions' "$ROOT/skills/brigade/HANDOFF.md" || fail "HANDOFF.md does not say it shows only champions"
}

test_champion_execute_bundle_fresh() {
  "$ROOT/scripts/brigade-bundle" --check >/dev/null || fail "generated workflows drifted from workflows/src"
}

run_test test_champion_execute_node_tests
run_test test_champion_execute_docs
run_test test_champion_execute_bundle_fresh
