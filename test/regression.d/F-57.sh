# Pins for store listing, sizing and pruning, and the store settings: only the intermediate and
# lost classes can ever be pruned, a damaged manifest row never reaches outside the store, and
# the settings are typed and checked like every other config key.

store57_test_prune_refuses_protected_classes() {
  local repo="$TMP_ROOT/store57-a" cls
  store31_repo "$repo"
  printf 'final cut\n' >"$repo/f.bin"
  store31_run "$repo" put "$repo/f.bin" --class final --dish d1 --by i1 >/dev/null || fail "put failed"
  for cls in source final Final champion evidence superseded; do
    if store31_run "$repo" prune --dish d1 --class "$cls" --before 2999-01-01 --apply >/dev/null 2>&1; then
      fail "prune accepted the protected class $cls"
    fi
  done
  [ "$(wc -l <"$repo/.brigade/store/manifest.jsonl" | tr -d ' ')" = 1 ] || fail "a refused prune still marked a row"
  [ -n "$(store31_run "$repo" get "$(sed -E 's/^\{"id":"([0-9a-f]+)".*/\1/' "$repo/.brigade/store/manifest.jsonl")")" ] || fail "a refused prune lost the file"
  if store31_run "$repo" prune --class intermediate --before 2999-01-01 >/dev/null 2>&1; then fail "prune without --dish ran without --all"; fi
}

store57_test_prune_never_reaches_outside_the_store() {
  local repo="$TMP_ROOT/store57-b" out
  store31_repo "$repo"
  printf 'a\n' >"$repo/a.bin"
  store31_run "$repo" put "$repo/a.bin" --class intermediate --dish d1 --by i1 >/dev/null || fail "put failed"
  printf 'precious\n' >"$TMP_ROOT/store57-precious.txt"
  printf '{"id":"1111111111111111","sha256":"%s","bytes":9,"class":"intermediate","dish":"d1","by":"i1","name":"x","path":"../../store57-precious.txt","created":"2026-01-01T00:00:00Z"}\n' \
    "$(printf 'b%.0s' $(seq 64))" >>"$repo/.brigade/store/manifest.jsonl"
  printf '{"id":"2222222222222222","sha256":"%s","bytes":9,"class":"intermediate","dish":"d1","by":"i1","name":"y","path":"%s","created":"2026-01-01T00:00:00Z"}\n' \
    "$(printf 'b%.0s' $(seq 64))" "$TMP_ROOT/store57-precious.txt" >>"$repo/.brigade/store/manifest.jsonl"
  out="$(store31_run "$repo" prune --dish d1 --class intermediate --before 2999-01-01 --apply)" || fail "prune --apply failed: $out"
  printf '%s' "$out" | grep -q 'skipped 1111111111111111 .*: dot-dot' || fail "a .. row was not skipped and reported: $out"
  printf '%s' "$out" | grep -q 'skipped 2222222222222222 .*: outside-root' || fail "an absolute outside row was not skipped and reported: $out"
  [ -f "$TMP_ROOT/store57-precious.txt" ] || fail "prune removed a file outside the store"
}

store57_test_settings_are_typed_and_checked() {
  local repo="$TMP_ROOT/store57-c"
  store31_repo "$repo"
  store57_cfg() { env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_USER_STORE_ROOT -u BRIGADE_USER_DISK_BUDGET_GB \
    HOME="$TMP_ROOT/store31-home" BRIGADE_HOME="$TMP_ROOT/store31-home/.brigade" BRIGADE_PROJECT_DIR="$repo" node "$ROOT/scripts/brigade-config" "$@"; }
  store57_cfg doctor >/dev/null 2>&1 || fail "doctor fails on the store defaults"
  [ "$(store57_cfg get store.root)" = "$(cd "$repo" && pwd -P)/.brigade/store" ] || fail "get store.root is not the absolute default: $(store57_cfg get store.root)"
  if store57_cfg --set store.colour=1 doctor >/dev/null 2>&1; then fail "doctor accepted an unknown store key"; fi
  if store57_cfg --set store.budgetGb=0 doctor >/dev/null 2>&1; then fail "doctor accepted a zero store budget"; fi
  printf '{"store": {"budgetGb": 10}}\n' >"$repo/.brigade/config.local.json"
  printf '{"storage": {"budgetGb": 2}}\n' >"$repo/.brigade/config.local-lights.json"
  store31_run "$repo" du --station lights | grep -q 'of 2 GB budget' || fail "a station's storage.budgetGb did not win over store.budgetGb"
  store31_run "$repo" du | grep -q 'of 10 GB budget' || fail "store.budgetGb is not the budget without a station"
}

run_test store57_test_prune_refuses_protected_classes
run_test store57_test_prune_never_reaches_outside_the_store
run_test store57_test_settings_are_typed_and_checked
