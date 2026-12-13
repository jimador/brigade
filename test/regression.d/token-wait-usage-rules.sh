# Pins the token-efficiency rules: the planner waits in one blocking call, the cook and inspector
# run gates quietly, and the analyst reports the dish's cost.

test_wait_and_quiet_rules_stay_in_the_prompts() {
  grep -q 'never spawn an agent to poll' "$ROOT/skills/brigade/SKILL.md" || fail "SKILL.md lost the no-polling rule"
  grep -q 'brigade-wait' "$ROOT/skills/brigade/EXECUTE.md" || fail "EXECUTE.md does not name brigade-wait"
  local f
  for f in brigade-cook brigade-cook-heavy; do
    grep -q 'brigade-run-quiet' "$ROOT/agents/$f.md" || fail "$f lost the quiet-output rule"
  done
  grep -q 'say in the verdict which commands you reran' "$ROOT/agents/brigade-inspector.md" || fail "inspector lost the rerun-once rule"
  grep -q 'brigade-usage' "$ROOT/agents/brigade-analyst.md" || fail "analyst does not run brigade-usage"
  grep -q 'brigade-usage' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md does not name brigade-usage"
}

run_test test_wait_and_quiet_rules_stay_in_the_prompts
