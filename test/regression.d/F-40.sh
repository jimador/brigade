# Pins for station profile validation: doctor knows every profile field, checks the
# resolved profile as a whole, and lists the field names for docs.

FULL_STATION_PROFILE="$ROOT/test/fixtures/stations/full-profile.json"

# A scratch repo and home for one pin. Prints the folder holding both.
stations_setup() {
  base="$(mktemp -d "$TMP_ROOT/stations-$1.XXXXXX")"
  mkdir -p "$base/repo/.brigade" "$base/home"
  printf '%s\n' "$base"
}

# The one place that knows where a station profile is stored: a team station file at the
# scratch repo's root. Writes the profile JSON file $3 as station $2 in the scratch repo $1.
stations_store() {
  node -e '
    const fs = require("fs")
    const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
    delete p.id
    fs.writeFileSync(process.argv[2], JSON.stringify(p, null, 2))
  ' "$3" "$1/repo/brigade.config-$2.json"
}

# Copy a profile with one change. $3 is JavaScript that edits the parsed profile p.
stations_patch() {
  node -e '
    const fs = require("fs")
    const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
    new Function("p", process.argv[3])(p)
    fs.writeFileSync(process.argv[2], JSON.stringify(p, null, 2))
  ' "$1" "$2" "$3"
}

# Run brigade-config against the scratch repo, with nothing from the caller's own setup.
stations_cfg() {
  base="$1"
  shift
  env -u BRIGADE_STATION -u CLAUDE_PROJECT_DIR -u CODEX_PROJECT_DIR \
    BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" \
    node "$ROOT/scripts/brigade-config" "$@"
}

# Doctor must fail for station $2 in $1 and say $3 somewhere in its output.
stations_doctor_rejects() {
  if out="$(stations_cfg "$1" doctor --station "$2" 2>&1)"; then
    fail "doctor passed a station that should fail ($4)"
  fi
  printf '%s\n' "$out" | grep -Fq -- "$3" || fail "doctor did not name $3 ($4): $out"
}

# Store a patched copy of the full profile as station demo and expect doctor to reject it.
stations_reject_patch() {
  base="$(stations_setup "$1")"
  stations_patch "$FULL_STATION_PROFILE" "$base/profile.json" "$2"
  stations_store "$base" demo "$base/profile.json"
  stations_doctor_rejects "$base" demo "$3" "$1"
}

test_stations_full_profile_passes() {
  base="$(stations_setup full)"
  stations_store "$base" demo "$FULL_STATION_PROFILE"
  out="$(stations_cfg "$base" doctor --station demo 2>&1)" || fail "doctor rejected the full fixture profile: $out"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "doctor rejected the default code station: $out"
  out="$(cd "$ROOT" && env -u BRIGADE_STATION BRIGADE_HOME="$base/home" node scripts/brigade-config doctor --station code 2>&1)" ||
    fail "doctor rejected the shipped code station: $out"
  assert_no_real_data "$ROOT/test/fixtures/stations"
}

test_stations_doctor_rejects_bad_fields() {
  stations_reject_patch unknown-field 'p.kinds[0].colour = "red"' 'kinds[render].colour is not a known field'
  stations_reject_patch unknown-packet-field 'p.packet.shape = "wide"' 'packet.shape is not a known field'
  stations_reject_patch kind-no-id 'delete p.kinds[1].id' 'kinds[1].id is required'
  stations_reject_patch kind-no-agent 'delete p.kinds[0].agent' 'kinds[render].agent is required'
  stations_reject_patch empty-gate 'p.kinds[0].gate = []' 'kinds[render].gate must be a non-empty list'
  stations_reject_patch apply-no-dry-run 'delete p.handoff.apply.dryRun' 'handoff.apply.dryRun is required'
  stations_reject_patch resource-kind 'p.resources[0].kind = "lock"' 'resources[gpu].kind must be one of mutex, capacity, budget'
  stations_reject_patch reviewer-haiku 'p.kinds[1].agent = "reviewer-quick"; p.models = { "reviewer-quick": "haiku" }' 'kinds[layout].agent is a reviewer'
  stations_reject_patch bad-pattern 'p.evidence.kinds[0].patterns = ["job ("]' 'not a valid regular expression'
}

test_stations_doctor_checks_the_merged_profile() {
  # A later layer that adds half a kind leaves the station broken, and doctor says so.
  base="$(stations_setup merged)"
  stations_store "$base" demo "$FULL_STATION_PROFILE"
  printf '%s\n' '{ "kinds": [{ "id": "extra", "gate": ["true"] }] }' >"$base/repo/brigade.config.json"
  stations_doctor_rejects "$base" demo 'kinds[extra].agent is required' 'half a kind in the team layer'
  # A later layer that retunes one kind keeps the rest of that kind, merged by id. The team
  # station file beats the team base file at its own location, so the retune goes in local.
  rm -f "$base/repo/brigade.config.json"
  printf '%s\n' '{ "kinds": [{ "id": "render", "heavy": true }], "resources": [{ "name": "renders", "limit": 3 }] }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor --station demo 2>&1)" || fail "doctor rejected a team layer that retunes one kind: $out"
  json="$(stations_cfg "$base" resolve --station demo --json)"
  printf '%s' "$json" | node -e '
    const c = JSON.parse(require("fs").readFileSync(0, "utf8")).config
    const k = c.kinds.find((x) => x.id === "render")
    if (k.heavy !== true || k.agent !== "brigade:brigade-cook") throw new Error("kinds did not merge by id: " + JSON.stringify(k))
    if (c.kinds.length !== 2) throw new Error("kinds lost or duplicated an entry")
    const r = c.resources.find((x) => x.name === "renders")
    if (r.limit !== 3 || r.kind !== "capacity" || c.resources.length !== 3) throw new Error("resources did not merge by name")
  ' || fail "station lists did not merge by key across layers"
}

test_stations_profile_fields_listing() {
  out="$(node "$ROOT/scripts/brigade-config" profile-fields)"
  for name in kinds kinds.agent kinds.verify.runner kinds.verify.probe kinds.metrics.threshold kinds.forbid \
    kinds.compare evidence.kinds.patterns packet.rules packet.sizeBar.lines handoff.review handoff.apply.effects \
    resources.kind storage.budgetGb review.lenses.lens knowledge.tag corrections.bounds; do
    printf '%s\n' "$out" | grep -qx -- "$name" || fail "profile-fields did not list $name"
  done
}

run_test test_stations_full_profile_passes
run_test test_stations_doctor_rejects_bad_fields
run_test test_stations_doctor_checks_the_merged_profile
run_test test_stations_profile_fields_listing
