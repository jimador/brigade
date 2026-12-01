# Pins for the optional station key on a plan: a good id and no key both validate, a bad id fails.

f2_plan() {
  # Writes a one-item plan to $1 with an extra frontmatter line from $2 (may be empty).
  mkdir -p "$(dirname "$1")"
  {
    printf '%s\n' '---' 'doc: plan' 'schema: 1' 'dish: sample' 'role: planner' 'model: opus' \
      'created: 2026-07-04T03:10:00Z' 'ticket: T-1' 'ticket_url: null' 'delivery_branch: feat/sample' \
      'source: local' 'tier: two-star'
    [ -z "$2" ] || printf '%s\n' "$2"
    printf '%s\n' 'items:' '  - { slug: one, status: todo, depends_on: [], heavy: false, files: [src/one.ts] }' \
      '---' '' '## Dish' 'Fixture.' '' '## Packet: one' ''
  }>"$1"
}

f2_run() { CLAUDE_PROJECT_DIR="$TMP_ROOT/f2" "$ROOT/scripts/brigade-validate" "$1" 2>&1; }

test_f2_plan_accepts_a_station_id() {
  f2_plan "$TMP_ROOT/f2/media/PLAN.md" 'station: media'
  out="$(f2_run "$TMP_ROOT/f2/media/PLAN.md")" || fail "station: media was rejected: $out"
}

test_f2_plan_without_station_is_unchanged() {
  f2_plan "$TMP_ROOT/f2/none/PLAN.md" ''
  out="$(f2_run "$TMP_ROOT/f2/none/PLAN.md")" || fail "plan with no station was rejected: $out"
}

test_f2_plan_rejects_a_malformed_station() {
  f2_plan "$TMP_ROOT/f2/bad/PLAN.md" 'station: Media Station'
  if out="$(f2_run "$TMP_ROOT/f2/bad/PLAN.md")"; then fail "station: Media Station validated"; fi
  case "$out" in *"station"*"^[a-z][a-z0-9]*(-[a-z0-9]+)*$"*) ;; *) fail "message did not name the key and shape: $out" ;; esac
}

run_test test_f2_plan_accepts_a_station_id
run_test test_f2_plan_without_station_is_unchanged
run_test test_f2_plan_rejects_a_malformed_station
