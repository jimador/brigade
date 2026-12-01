# Pins for the busser, the cleanup role for finished dishes. The behaviour itself is covered by
# test/scripts/busser-sweep.test.mjs; these pin the safety rules a later edit could quietly drop.

busser_test_never_forces() {
  local src helper outside
  src="$ROOT/scripts/brigade-busser"
  # Everything outside the one removal helper must be free of force flags and raw deletes.
  outside="$(awk '/^export function removePath\(/ { skip = 1 } !skip { print } skip && /^}$/ { skip = 0 }' "$src")"
  for banned in "'--force'" 'branch -D' "'-D'" 'rm -rf' 'force: true' 'rmSync'; do
    if printf '%s' "$outside" | grep -Fq -- "$banned"; then fail "brigade-busser uses $banned outside removePath"; fi
  done
  grep -q '^export function isContained(' "$src" || fail "brigade-busser lost its isContained seam"
}

busser_test_is_wired() {
  grep -q 'brigade:brigade-busser' "$ROOT/hooks/hooks.json" || fail "SubagentStop matcher misses the busser"
  grep -Eq '^AGENTS=\([^)]*brigade-busser' "$ROOT/install.sh" || fail "install.sh does not install the busser"
  grep -q '^maxTurns: 40$' "$ROOT/agents/brigade-busser.md" || fail "busser maxTurns is not 40"
  grep -q '^model: haiku$' "$ROOT/agents/brigade-busser.md" || fail "busser is not a haiku agent"
  if grep -qi busser "$ROOT/skills/brigade/TIERS.md"; then fail "the busser must not sit in a tier ladder"; fi
}

busser_test_dry_run_refuses_bad_slugs() {
  local out status
  set +e
  out="$("$ROOT/scripts/brigade-busser" --dish ../x 2>&1)"
  status=$?
  set -e
  [ "$status" -eq 2 ] || fail "brigade-busser accepted ../x as a dish (exit $status): $out"
}

run_test busser_test_never_forces
run_test busser_test_is_wired
run_test busser_test_dry_run_refuses_bad_slugs
