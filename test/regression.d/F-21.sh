# Pin for the station-tagged heuristics search at dish start.

test_f21_phase_one_searches_station_heuristics() {
  grep -q 'other than `code`, also run the station-tagged search' "$ROOT/skills/brigade/SKILL.md" || fail "SKILL.md Phase 1 lost the station-tagged search"
  grep -q 'read its lessons in `brigade-config station guidance <id>`' "$ROOT/skills/brigade/SKILL.md" || fail "SKILL.md Phase 1 does not read the station lessons"
}

run_test test_f21_phase_one_searches_station_heuristics
