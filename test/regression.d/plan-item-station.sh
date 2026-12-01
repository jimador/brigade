# Pins for a plan item's own station: an item may run in a different station than its plan,
# the shape is checked, and a station no config location defines is rejected.

plan_item_station_plan() {
  # $1 folder, $2 the extra item field
  mkdir -p "$1/.brigade/dishes/sample"
  cat >"$1/.brigade/dishes/sample/PLAN.md" <<EOF
---
doc: plan
schema: 1
source: local
ticket: ACME-3
role: planner
model: opus
created: 2026-12-01T00:00:00Z
items:
  - { slug: one, status: todo, depends_on: [], heavy: false, files: [src/one.ts], attempts: [] $2 }
---

## Dish
Fixture.

## Packet: one
Do the one thing.
EOF
}

test_plan_item_station() {
  repo="$(mktemp -d "$TMP_ROOT/item-station.XXXXXX")"
  home="$(mktemp -d "$TMP_ROOT/item-station-home.XXXXXX")"
  printf '{}\n' >"$repo/brigade.config-java.json"
  run_validate() { env -u BRIGADE_STATION -u CLAUDE_PROJECT_DIR BRIGADE_PROJECT_DIR="$repo" BRIGADE_HOME="$home" "$ROOT/scripts/brigade-validate" "$repo/.brigade/dishes/sample/PLAN.md" 2>&1; }
  plan_item_station_plan "$repo" ''
  run_validate >/dev/null || fail "a plan with no item station stopped validating: $(run_validate)"
  plan_item_station_plan "$repo" ', station: java'
  run_validate >/dev/null || fail "an item in a defined station was rejected: $(run_validate)"
  plan_item_station_plan "$repo" ', station: code'
  run_validate >/dev/null || fail "an item in the code station was rejected: $(run_validate)"
  plan_item_station_plan "$repo" ', station: rust'
  if out="$(run_validate)"; then fail "an item in an undefined station validated"; fi
  printf '%s' "$out" | grep -Fq "unknown item station on 'one': rust" || fail "the unknown station was not named: $out"
  plan_item_station_plan "$repo" ', station: Java Tools'
  if out="$(run_validate)"; then fail "a malformed item station validated"; fi
  printf '%s' "$out" | grep -Fq "invalid item station on 'one'" || fail "the malformed station was not named: $out"
}

run_test test_plan_item_station
