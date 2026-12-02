# Pins for station profile files: each config location holds a base file and station files
# beside it, the pick order includes the plugin menu's userConfig, and the listing reads file
# names only.

type stations_setup >/dev/null 2>&1 || fail "station profile file pins need the helpers from F-40.sh"

test_profiles_pick_order_with_user_config() {
  base="$(stations_setup pick)"
  for id in alpha beta gamma delta; do printf '{}\n' >"$base/repo/brigade.config-$id.json"; done
  pick() { env -u CLAUDE_PROJECT_DIR -u CODEX_PROJECT_DIR BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" "$@" node "$ROOT/scripts/brigade-config" get station --json; }
  out="$(pick env -u BRIGADE_STATION BRIGADE_USER_STATION=alpha)"
  printf '%s' "$out" | grep -Fq '"value": "alpha"' || fail "userConfig did not pick the station: $out"
  printf '%s' "$out" | grep -Fq '"from": "userConfig"' || fail "the pick did not name userConfig: $out"
  # userConfig ranks after the global file and before team.
  printf '%s\n' '{ "station": "beta" }' >"$base/home/config.json"
  out="$(pick env -u BRIGADE_STATION BRIGADE_USER_STATION=alpha)"
  printf '%s' "$out" | grep -Fq '"value": "alpha"' || fail "a global file beat userConfig: $out"
  printf '%s\n' '{ "station": "gamma" }' >"$base/repo/brigade.config.json"
  out="$(pick env -u BRIGADE_STATION BRIGADE_USER_STATION=alpha)"
  printf '%s' "$out" | grep -Fq '"value": "gamma"' || fail "the team file did not beat userConfig: $out"
  out="$(pick env BRIGADE_STATION=delta BRIGADE_USER_STATION=alpha)"
  printf '%s' "$out" | grep -Fq '"value": "delta"' || fail "BRIGADE_STATION did not beat every file and userConfig: $out"
  out="$(env -u BRIGADE_STATION BRIGADE_USER_STATION=nowhere BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" node "$ROOT/scripts/brigade-config" layers)"
  printf '%s' "$out" | grep -Eq 'userConfig +found' || fail "layers did not show the userConfig source: $out"
  rm -f "$base/repo/brigade.config.json" "$base/home/config.json"
  if env -u BRIGADE_STATION BRIGADE_USER_STATION=nowhere BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" \
    node "$ROOT/scripts/brigade-config" doctor >"$base/out" 2>&1; then
    fail "doctor accepted a station nothing defines"
  fi
  grep -Fq 'unknown station "nowhere"' "$base/out" || fail "doctor did not name the unknown station: $(cat "$base/out")"
}

test_profiles_station_file_beats_base_at_its_location() {
  # garland is a station the plugin does not ship, so only this test's two files define it.
  base="$(stations_setup order)"
  printf '%s\n' '{ "maxParallel": 2 }' >"$base/home/config-garland.json"
  printf '%s\n' '{ "maxParallel": 3 }' >"$base/repo/brigade.config.json"
  out="$(stations_cfg "$base" get maxParallel --station garland --json)"
  printf '%s' "$out" | grep -Fq '"value": 3' || fail "a later base file did not beat an earlier station file: $out"
  printf '%s\n' '{ "maxParallel": 5 }' >"$base/repo/brigade.config-garland.json"
  out="$(stations_cfg "$base" get maxParallel --station garland --json)"
  printf '%s' "$out" | grep -Fq '"from": "team:garland"' || fail "the station file did not beat its own location's base file: $out"
  json="$(stations_cfg "$base" resolve --station garland --json)"
  printf '%s' "$json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"))
    if (d.station.id !== "garland" || d.station.files.length !== 2) throw new Error("station files: " + JSON.stringify(d.station))
    if (!d.origins["team:garland"] || !d.origins["global:garland"]) throw new Error("origins: " + JSON.stringify(d.origins))
    if (d.valid !== true) throw new Error("problems: " + JSON.stringify(d.problems))
  ' || fail "resolve --json did not report the station files, origins and validity"
}

test_profiles_doctor_names_file_and_key() {
  base="$(stations_setup attribution)"
  stations_store "$base" demo "$FULL_STATION_PROFILE"
  printf '%s\n' '{ "kinds": [{ "id": "extra", "gate": ["true"] }] }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor --station demo 2>&1 || true)"
  printf '%s' "$out" | grep -Fq "[local] kinds[extra].agent is required (" && printf '%s' "$out" | grep -Fq "/repo/.brigade/config.local.json)" ||
    fail "doctor did not name the source file and key path of a half kind: $out"
  printf '%s\n' '{ "station": "other" }' >"$base/repo/brigade.config-demo.json"
  out="$(stations_cfg "$base" doctor --station demo 2>&1 || true)"
  printf '%s' "$out" | grep -Fq "[team:demo] a station file cannot set station" ||
    fail "doctor accepted a station file that sets station: $out"
}

test_profiles_station_ids_match_file_names_exactly() {
  base="$(stations_setup case)"
  printf '{}\n' >"$base/repo/brigade.config-Studio.json"
  if stations_cfg "$base" doctor --station studio >"$base/out" 2>&1; then
    fail "doctor matched config-Studio.json for station studio"
  fi
  grep -Fq 'unknown station "studio"' "$base/out" || fail "doctor did not call studio unknown: $(cat "$base/out")"
}

test_profiles_stations_listing() {
  base="$(stations_setup listing)"
  printf '%s\n' '{ "kinds": [{ "id": "compile", "agent": "brigade:brigade-cook" }] }' >"$base/home/config-java.json"
  printf '%s\n' '{ "kinds": [{ "id": "compile", "heavy": true }, { "id": "migrate", "agent": "brigade:brigade-cook" }] }' >"$base/repo/brigade.config-java.json"
  printf '# Java station\n\nPrefer the build tool the repo already uses.\n' >"$base/repo/brigade.config-java.md"
  printf '{}\n' >"$base/repo/brigade.config-go.json"
  json="$(stations_cfg "$base" stations --json)"
  printf '%s' "$json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"))
    const byId = Object.fromEntries(d.stations.map((s) => [s.id, s]))
    if (d.active !== "code" || !byId.code || !byId.code.active) throw new Error("code is not listed as active")
    if (byId.code.files[0].source !== "defaults:code") throw new Error("code source: " + JSON.stringify(byId.code.files))
    const java = byId.java
    if (!java) throw new Error("java missing")
    const sources = java.files.map((f) => f.source).join(",")
    if (sources !== "defaults:java,global:java,team:java") throw new Error("java sources: " + sources)
    if (java.hasGuidance !== true) throw new Error("java guidance not reported")
    if (java.kinds.join(",") !== "compile,migrate") throw new Error("java kinds: " + java.kinds.join(","))
    if (!byId.go || byId.go.hasGuidance !== false || byId.go.kinds.length !== 0) throw new Error("go: " + JSON.stringify(byId.go))
  ' || fail "stations --json did not list ids, sources, guidance and kinds: $json"
  out="$(stations_cfg "$base" station guidance java)"
  printf '%s' "$out" | grep -Eq "<!-- brigade station guidance: team:java .*/repo/brigade.config-java.md -->" ||
    fail "station guidance did not stack the guidance file: $out"
}

run_test test_profiles_pick_order_with_user_config
run_test test_profiles_station_file_beats_base_at_its_location
run_test test_profiles_doctor_names_file_and_key
run_test test_profiles_station_ids_match_file_names_exactly
run_test test_profiles_stations_listing
