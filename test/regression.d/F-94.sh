# Pins for station settings: a station declares its own settings, the values chosen for
# them live under stationSettings.<id>, and overrides switch profile changes on.

type stations_reject_patch >/dev/null 2>&1 || fail "F-94 pins need the station helpers from F-40.sh"

test_stations_settings_rejections() {
  stations_reject_patch setting-prefix \
    'p.settings.push({ name: "hosted", default: "x", description: "Holds another setting." })' \
    'settings[hosted] is a prefix of settings[hosted.model]'
  stations_reject_patch override-unknown-setting \
    'p.overrides.push({ when: { setting: "nope", in: ["x"] }, set: {} })' \
    'overrides[1].when.setting names an unknown setting'
  stations_reject_patch override-breaks-profile \
    'p.overrides.push({ when: { setting: "hosted.model", in: ["full"] }, set: { kinds: [{ id: "render", gate: [] }] } })' \
    'overrides[1] would leave the profile broken: kinds[render].gate'
  stations_reject_patch compare-both \
    'p.kinds[0].compare.command = "echo judge"' \
    'kinds[render].compare must name exactly one of agent or command'
  stations_reject_patch compare-neither \
    'delete p.kinds[0].compare.agent' \
    'kinds[render].compare must name exactly one of agent or command'
  stations_reject_patch fallback-both \
    'p.kinds[0].compare.fallback.agent = "brigade:brigade-inspector"' \
    'kinds[render].compare.fallback must name exactly one of agent or command'
  stations_reject_patch outputs-read \
    'p.review.outputsRead = "some"' \
    'review.outputsRead must be one of full, metadata'
}

test_stations_setting_values() {
  base="$(stations_setup settings)"
  stations_store "$base" demo "$FULL_STATION_PROFILE"
  out="$(stations_cfg "$base" get stationSettings.demo.hosted.model --station demo --json)"
  printf '%s' "$out" | grep -Fq '"value": "off"' || fail "get did not fall back to the declared default: $out"
  printf '%s' "$out" | grep -Fq '"from": "station default"' || fail "get did not say the default came from the station: $out"

  printf '%s\n' '{ "stationSettings": { "demo": { "hosted": { "model": "full" } } } }' >"$base/repo/brigade.config.json"
  out="$(stations_cfg "$base" get stationSettings.demo.hosted.model --station demo --json)"
  printf '%s' "$out" | grep -Fq '"value": "full"' || fail "get did not read the chosen value: $out"
  printf '%s' "$out" | grep -Fq '"from": "team"' || fail "get did not name the layer that chose the value: $out"
  out="$(stations_cfg "$base" get review.outputsRead --station demo)"
  [ "$out" = full ] || fail "the override for hosted.model=full did not switch review.outputsRead (got $out)"
  stations_cfg "$base" doctor --station demo >/dev/null 2>&1 || fail "doctor rejected a declared setting value"

  printf '%s\n' '{ "stationSettings": { "demo": { "hosted": { "model": "everything" } } } }' >"$base/repo/brigade.config.json"
  stations_doctor_rejects "$base" demo 'stationSettings.demo.hosted.model is "everything", not one of' 'value outside values'
  printf '%s\n' '{ "stationSettings": { "demo": { "colour": "red" } } }' >"$base/repo/brigade.config.json"
  stations_doctor_rejects "$base" demo 'stationSettings.demo.colour is not a setting the demo station declares' 'undeclared setting'
}

test_stations_settings_fields_listed() {
  out="$(node "$ROOT/scripts/brigade-config" profile-fields)"
  for name in settings settings.name settings.values settings.default overrides overrides.when.in overrides.set \
    stationSettings kinds.compare.mode kinds.compare.requireLabels kinds.compare.fallback.command review.outputsRead; do
    printf '%s\n' "$out" | grep -qx -- "$name" || fail "profile-fields did not list $name"
  done
}

test_stations_events_sink() {
  stations_reject_patch events-sink-string 'p.events = { sink: "out.jsonl" }' 'events.sink must be { "file": "<path>" } or { "command"'
  stations_reject_patch events-sink-both 'p.events = { sink: { file: "a", command: ["b"] } }' 'events.sink must be'
  stations_reject_patch events-unknown 'p.events = { sink: { file: "out.jsonl" }, format: "x" }' 'events.format is not a known field'
  base="$(stations_setup events)"
  printf '%s\n' '{ "events": { "sink": { "file": "/path/to/events.jsonl" } } }' >"$base/repo/brigade.config.json"
  stations_cfg "$base" doctor >/dev/null 2>&1 || fail "doctor rejected a file sink from the team layer"
  printf '%s\n' '{ "events": { "sink": { "command": ["logger", "-t", "brigade"] } } }' >"$base/repo/brigade.config.json"
  stations_doctor_rejects "$base" code 'events.sink.command cannot come from a committed or shipped file' 'command sink from team'
  printf '%s\n' '{ "events": { "sink": { "command": ["logger", "-t", "brigade"] } } }' >"$base/repo/brigade.config-code.json"
  rm -f "$base/repo/brigade.config.json"
  stations_doctor_rejects "$base" code '[team:code] events.sink.command cannot come' 'command sink from a team station file'
  rm -f "$base/repo/brigade.config-code.json"
  printf '%s\n' '{ "events": { "sink": { "command": ["logger", "-t", "brigade"] } } }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "doctor rejected a command sink from the local layer: $out"
  node "$ROOT/scripts/brigade-config" profile-fields | grep -qx events.sink || fail "profile-fields did not list events.sink"
}

test_stations_kinds_ladder_and_enabled() {
  stations_reject_patch kind-ladder 'p.kinds[0].ladder = "brigade:brigade-cook"' 'kinds[render].ladder must be a list'
  stations_reject_patch kind-enabled 'p.kinds[0].enabled = "no"' 'kinds[render].enabled must be true or false'
  base="$(stations_setup ladder)"
  stations_patch "$FULL_STATION_PROFILE" "$base/profile.json" 'p.kinds[0].ladder = ["brigade:brigade-cook", "brigade:brigade-cook-heavy"]; p.kinds[1].enabled = false'
  stations_store "$base" demo "$base/profile.json"
  out="$(stations_cfg "$base" doctor --station demo 2>&1)" || fail "doctor rejected a kind ladder and a switched-off kind: $out"
  printf '%s\n' '{ "kinds": [{ "id": "render", "enabled": false }] }' >"$base/repo/.brigade/config.local.json"
  json="$(stations_cfg "$base" resolve --station demo --json)"
  printf '%s' "$json" | node -e '
    const k = JSON.parse(require("fs").readFileSync(0, "utf8")).config.kinds.find((x) => x.id === "render")
    if (k.enabled !== false || k.agent !== "brigade:brigade-cook" || k.ladder.length !== 2) throw new Error(JSON.stringify(k))
  ' || fail "a later source could not switch a kind off while keeping its other fields"
}

run_test test_stations_events_sink
run_test test_stations_kinds_ladder_and_enabled
run_test test_stations_settings_rejections
run_test test_stations_setting_values
run_test test_stations_settings_fields_listed
