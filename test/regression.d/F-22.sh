# Pins for station retros: an analyst report may name its station and add a station-metrics
# table after the scorecard; a station report gets the larger budgets, needs a table in that
# section and a station on every heuristic it proposes; a code report validates as before.

f22_report() {
  # $1 file; $2 extra frontmatter line (may be empty); $3 proposal line; $4 section after the
  # scorecard (may be empty); $5 filler lines; $6 mode.
  mkdir -p "$(dirname "$1")"
  {
    printf '%s\n' '---' 'doc: analyst' 'schema: 1' 'dish: sample' 'role: analyst' 'model: sonnet' \
      'created: 2026-07-19T19:45:00Z' "mode: ${6:-standard}"
    [ -n "$2" ] && printf '%s\n' "$2"
    printf '%s\n' 'items_total: 4' 'items_reworked: 1' 'escalations: 0' 'conflicts: 0' 'proposals:' "$3" '---' '' \
      '## Scorecard' 'Rework 1/4.' ''
    [ -n "$4" ] && printf '%s\n' "$4" ''
    [ "${6:-standard}" = intensive ] && printf '%s\n' '## Proposal ledger' 'None prior.' ''
    printf '%s\n' '## Patterns' 'Sample pattern.' '' '## Proposals' 'P1: sample.'
    i=0; while [ "$i" -lt "${5:-0}" ]; do i=$((i + 1)); echo "- filler line $i"; done
  } >"$1"
}

f22_validate() { CLAUDE_PROJECT_DIR="$TMP_ROOT/f22" "$ROOT/scripts/brigade-validate" "$1" 2>&1; }

F22_HEUR_TAGGED='  - { id: P1, destination: heuristic, station: lights, change: sample, evidence: reports/a-cook.md }'
F22_HEUR_BARE='  - { id: P1, destination: heuristic, change: sample, evidence: reports/a-cook.md }'
F22_LEARN='  - { id: P1, destination: learnings, change: sample, evidence: reports/a-cook.md }'
F22_TABLE='## Station metrics
| metric | value | unit | source |
| --- | --- | --- | --- |
| word error rate | 0.08 | ratio | ledger row r4 |'
F22_NO_TABLE='## Station metrics
Word error rate went down.'

test_f22_code_report_validates_unchanged() {
  f22_report "$TMP_ROOT/f22/code/analyst.md" '' "$F22_LEARN" '' 0
  out="$(f22_validate "$TMP_ROOT/f22/code/analyst.md")" || fail "code analyst fixture rejected: $out"
  f22_report "$TMP_ROOT/f22/codeheur/analyst.md" '' "$F22_HEUR_BARE" '' 0
  out="$(f22_validate "$TMP_ROOT/f22/codeheur/analyst.md")" || fail "code heuristic without station rejected: $out"
}

test_f22_station_report_with_table_validates() {
  f22_report "$TMP_ROOT/f22/st/analyst.md" 'station: lights' "$F22_HEUR_TAGGED" "$F22_TABLE" 0
  out="$(f22_validate "$TMP_ROOT/f22/st/analyst.md")" || fail "station report with a metrics table rejected: $out"
  f22_report "$TMP_ROOT/f22/stnone/analyst.md" 'station: lights' "$F22_LEARN" '' 0
  out="$(f22_validate "$TMP_ROOT/f22/stnone/analyst.md")" || fail "station report without the optional section rejected: $out"
}

test_f22_station_metrics_without_table_fails() {
  f22_report "$TMP_ROOT/f22/notable/analyst.md" 'station: lights' "$F22_LEARN" "$F22_NO_TABLE" 0
  if out="$(f22_validate "$TMP_ROOT/f22/notable/analyst.md")"; then fail "station metrics with no table validated"; fi
  case "$out" in *'Station metrics'*'no table'*) ;; *) fail "wrong message for a missing table: $out" ;; esac
}

test_f22_station_heuristic_without_station_fails() {
  f22_report "$TMP_ROOT/f22/bare/analyst.md" 'station: lights' "$F22_HEUR_BARE" "$F22_TABLE" 0
  if out="$(f22_validate "$TMP_ROOT/f22/bare/analyst.md")"; then fail "untagged heuristic in a station report validated"; fi
  case "$out" in *'proposal P1'*'no station: key'*) ;; *) fail "wrong message for an untagged heuristic: $out" ;; esac
}

test_f22_station_budgets_are_140_and_220() {
  # About 130 body lines: over the code budget of 120, under the station budget of 140.
  f22_report "$TMP_ROOT/f22/b1/analyst.md" 'station: lights' "$F22_LEARN" '' 120
  out="$(f22_validate "$TMP_ROOT/f22/b1/analyst.md")" || fail "station standard report under 140 lines rejected: $out"
  f22_report "$TMP_ROOT/f22/b2/analyst.md" '' "$F22_LEARN" '' 120
  if f22_validate "$TMP_ROOT/f22/b2/analyst.md" >/dev/null; then fail "code report over 120 lines validated"; fi
  f22_report "$TMP_ROOT/f22/b3/analyst.md" 'station: lights' "$F22_LEARN" '' 140
  out="$(f22_validate "$TMP_ROOT/f22/b3/analyst.md")" && fail "station standard report over 140 lines validated"
  case "$out" in *'budget of 140'*) ;; *) fail "station standard budget is not 140: $out" ;; esac
  f22_report "$TMP_ROOT/f22/b4/analyst.md" 'station: lights' "$F22_LEARN" '' 220 intensive
  out="$(f22_validate "$TMP_ROOT/f22/b4/analyst.md")" && fail "station intensive report over 220 lines validated"
  case "$out" in *'budget of 220'*) ;; *) fail "station intensive budget is not 220: $out" ;; esac
  grep -q '≤ 140 lines standard, ≤ 220 intensive' "$ROOT/agents/brigade-analyst.md" || fail "analyst file does not state the 140 and 220 budgets"
  grep -q '≤ 140' "$ROOT/skills/brigade/SCHEMAS.md" || fail "SCHEMAS.md does not state the station budget"
}

test_f22_analyst_reads_the_ledger_never_the_source() {
  grep -q 'Read the recipe ledger rows the dish appended' "$ROOT/agents/brigade-analyst.md" || fail "analyst lost the ledger-reading sentence"
  grep -q 'Never read the station.s source files and never open its outputs' "$ROOT/agents/brigade-analyst.md" || fail "analyst lost the never-read-source sentence"
}

run_test test_f22_code_report_validates_unchanged
run_test test_f22_station_report_with_table_validates
run_test test_f22_station_metrics_without_table_fails
run_test test_f22_station_heuristic_without_station_fails
run_test test_f22_station_budgets_are_140_and_220
run_test test_f22_analyst_reads_the_ledger_never_the_source
