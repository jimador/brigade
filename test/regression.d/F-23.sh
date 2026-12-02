# Pins for station lessons: a guidance file holding a Lessons section is accepted and read back,
# the retro routes station-tagged notes to that station only, and keeps the installed-copy rule.

f23_env() { env -u BRIGADE_STATION -u BRIGADE_USER_STATION HOME="$TMP_ROOT/f23/home" BRIGADE_PROJECT_DIR="$TMP_ROOT/f23/repo" "$@"; }

test_f23_doctor_accepts_station_guidance_with_lessons() {
  mkdir -p "$TMP_ROOT/f23/home/.brigade" "$TMP_ROOT/f23/repo/.brigade"
  git -C "$TMP_ROOT/f23/repo" init -q 2>/dev/null || true
  printf '{ "knowledge": { "tag": "lights-show" } }\n' >"$TMP_ROOT/f23/home/.brigade/config-lights.json"
  cp "$ROOT/test/fixtures/stations/lessons-guidance.md" "$TMP_ROOT/f23/home/.brigade/config-lights.md"
  out="$(f23_env "$ROOT/scripts/brigade-config" doctor --station lights 2>&1)" || fail "doctor rejected a station with a lessons guidance file: $out"
  out="$(f23_env "$ROOT/scripts/brigade-config" station guidance lights 2>&1)" || fail "station guidance failed: $out"
  case "$out" in *'## Lessons'*'Preview a show in the simulator'*) ;; *) fail "station guidance did not carry the lessons: $out" ;; esac
}

test_f23_retro_routes_station_lessons_to_the_station_only() {
  grep -q 'Station lessons go to their station only' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md lost the station routing rule"
  grep -q 'config/config-<id>.md' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md does not name the station guidance file"
  grep -q 'team or personal station and tell the user' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md does not skip team and personal stations"
  grep -q 'Notes with no station tag stay on the' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md does not keep untagged notes on the shared path"
}

test_f23_retro_never_edits_the_installed_copy() {
  grep -q 'Never self-edit an installed copy in place' "$ROOT/skills/brigade/RETRO.md" || fail "RETRO.md lost the installed-copy rule"
}

test_f23_stations_doc_says_planner_reads_lessons() {
  grep -q '^## Lessons' "$ROOT/skills/brigade/STATIONS.md" || fail "STATIONS.md has no Lessons section"
  grep -q 'At dish start the Planner runs the station-tagged search' "$ROOT/skills/brigade/STATIONS.md" || fail "STATIONS.md does not say the Planner reads station lessons at dish start"
}

run_test test_f23_doctor_accepts_station_guidance_with_lessons
run_test test_f23_retro_routes_station_lessons_to_the_station_only
run_test test_f23_retro_never_edits_the_installed_copy
run_test test_f23_stations_doc_says_planner_reads_lessons
