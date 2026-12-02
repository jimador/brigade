# Pins for the recipe ledger's designed-experiment lint: declared changes pass, undeclared ones
# fail by row and key, an experiment cannot redeclare its variables later, the out key is
# ignored by default, and metrics never count as recipe changes.

f7_ledger() { node "$ROOT/scripts/brigade-ledger" "$@"; }

# Writes a recipe to a temp file and appends it: f7_add <ledger> <recipe-json> <args...>
f7_add() {
  f7_ledger_file="$1"
  f7_recipe="$TMP_ROOT/f7/recipe.$$.json"
  mkdir -p "$TMP_ROOT/f7"
  printf '%s\n' "$2" >"$f7_recipe"
  shift 2
  f7_ledger append "$f7_ledger_file" "$f7_recipe" "$@" 2>&1
}

test_f7_one_declared_variable_lints_clean() {
  l="$TMP_ROOT/f7/one/ledger.jsonl"
  f7_add "$l" '{"w":512,"h":512,"seed":1}' --experiment e1 --vary seed >/dev/null || fail "first row refused"
  f7_add "$l" '{"w":512,"h":512,"seed":2}' --experiment e1 --parent r1 >/dev/null || fail "second row refused"
  out="$(f7_ledger lint "$l" 2>&1)" || fail "a declared seed change failed lint: $out"
  [ "$out" = "ok: 2 rows, 1 experiments" ] || fail "unexpected lint summary: $out"
}

test_f7_declared_multi_variable_change_lints_clean() {
  l="$TMP_ROOT/f7/multi/ledger.jsonl"
  f7_add "$l" '{"w":512,"steps":20,"cfg":7}' --experiment e2 --vary steps,cfg >/dev/null || fail "first row refused"
  out="$(f7_add "$l" '{"w":512,"steps":30,"cfg":5}' --experiment e2 --parent r1)" || fail "second row refused: $out"
  [ "$out" = "appended r2 (2 changes)" ] || fail "unexpected append output: $out"
  out="$(f7_ledger lint "$l" 2>&1)" || fail "a declared two-key change failed lint: $out"
}

test_f7_undeclared_key_fails_lint_by_row_and_key() {
  l="$TMP_ROOT/f7/extra/ledger.jsonl"
  f7_add "$l" '{"w":512,"seed":1,"cfg":7}' --experiment e3 --vary seed >/dev/null || fail "first row refused"
  # Every run is recorded: append warns but still writes the row.
  out="$(f7_add "$l" '{"w":512,"seed":2,"cfg":9}' --experiment e3 --parent r1)" || fail "append refused an undeclared change: $out"
  case "$out" in *warning*cfg*) ;; *) fail "append did not warn about cfg: $out" ;; esac
  [ "$(wc -l <"$l" | tr -d ' ')" = 2 ] || fail "the run was not recorded"
  if out="$(f7_ledger lint "$l" 2>&1)"; then fail "lint passed an undeclared cfg change"; fi
  case "$out" in *"row r2 (experiment e3): key cfg changed but e3 declares only seed"*) ;; *) fail "lint did not name row and key: $out" ;; esac
}

test_f7_redeclared_experiment_is_refused() {
  l="$TMP_ROOT/f7/redeclare/ledger.jsonl"
  f7_add "$l" '{"seed":1,"cfg":7}' --experiment e4 --vary seed >/dev/null || fail "first row refused"
  if out="$(f7_add "$l" '{"seed":2,"cfg":9}' --experiment e4 --parent r1 --vary seed,cfg)"; then
    fail "a later --vary that differs was accepted"
  fi
  case "$out" in *e4*"[seed]"*"[cfg,seed]"*) ;; *) fail "refusal did not name the experiment and both lists: $out" ;; esac
  [ "$(wc -l <"$l" | tr -d ' ')" = 1 ] || fail "a refused row was written"
  out="$(f7_add "$l" '{"seed":2,"cfg":7}' --experiment e4 --parent r1 --vary seed)" || fail "repeating the same --vary was refused: $out"
}

test_f7_first_row_is_clean() {
  l="$TMP_ROOT/f7/first/ledger.jsonl"
  f7_add "$l" '{"prompt":"a red cube","seed":1}' --experiment e5 >/dev/null || fail "first row refused"
  grep -Fq '"parent":null,"delta":[]' "$l" || fail "first row did not carry a null parent and an empty delta: $(cat "$l")"
  out="$(f7_ledger lint "$l" 2>&1)" || fail "a lone first row failed lint: $out"
}

test_f7_out_key_is_ignored_by_default_only() {
  l="$TMP_ROOT/f7/out/ledger.jsonl"
  f7_add "$l" '{"seed":1,"out":"renders/a.png"}' --experiment e6 --vary seed >/dev/null || fail "first row refused"
  f7_add "$l" '{"seed":2,"out":"renders/b.png"}' --experiment e6 --parent r1 >/dev/null || fail "second row refused"
  out="$(f7_ledger lint "$l" 2>&1)" || fail "an out change failed the default lint: $out"
  if out="$(f7_ledger lint "$l" --ignore '' 2>&1)"; then fail "--ignore '' still ignored out"; fi
  case "$out" in *"key out changed"*) ;; *) fail "lint --ignore '' did not name out: $out" ;; esac
  if out="$(f7_ledger lint "$l" --ignore cfg 2>&1)"; then fail "--ignore cfg did not replace the default list"; fi
}

test_f7_metrics_never_count_as_changes() {
  l="$TMP_ROOT/f7/metrics/ledger.jsonl"
  m="$TMP_ROOT/f7/metrics/m.json"
  mkdir -p "$(dirname "$m")"
  printf '%s\n' '{"sharpness":{"value":0.8,"unit":"ratio","tool":"acme-score","tool_version":"1.0.0"}}' >"$m"
  f7_add "$l" '{"seed":1}' --experiment e7 --vary seed --metrics "$m" >/dev/null || fail "row with metrics refused"
  f7_add "$l" '{"seed":2}' --experiment e7 --parent r1 >/dev/null || fail "row without metrics refused"
  grep -Fq '"metrics":{"sharpness"' "$l" || fail "metrics were not stored on the row"
  out="$(f7_ledger lint "$l" 2>&1)" || fail "metrics on one row and none on the next failed lint: $out"
}

test_f7_bad_metrics_shape_is_refused() {
  l="$TMP_ROOT/f7/badmetrics/ledger.jsonl"
  m="$TMP_ROOT/f7/badmetrics/m.json"
  mkdir -p "$(dirname "$m")"
  printf '%s\n' '{"sharpness":{"value":0.8,"unit":"ratio","tool":"acme-score"}}' >"$m"
  if out="$(f7_add "$l" '{"seed":1}' --experiment e8 --metrics "$m")"; then fail "metrics without tool_version were accepted"; fi
  case "$out" in *tool_version*) ;; *) fail "refusal did not name tool_version: $out" ;; esac
  printf '%s\n' '{"sharpness":{"value":true,"unit":"ratio","tool":"acme-score","tool_version":"1"}}' >"$m"
  if f7_add "$l" '{"seed":1}' --experiment e8 --metrics "$m" >/dev/null; then fail "a boolean metric value was accepted"; fi
  [ ! -s "$l" ] || fail "a refused row was written"
}

run_test test_f7_one_declared_variable_lints_clean
run_test test_f7_declared_multi_variable_change_lints_clean
run_test test_f7_undeclared_key_fails_lint_by_row_and_key
run_test test_f7_redeclared_experiment_is_refused
run_test test_f7_first_row_is_clean
run_test test_f7_out_key_is_ignored_by_default_only
run_test test_f7_metrics_never_count_as_changes
run_test test_f7_bad_metrics_shape_is_refused

test_f7_docs_describe_the_ledger() {
  grep -q '^## Recipe ledger' "$ROOT/skills/brigade/STATIONS.md" || fail "STATIONS.md has no Recipe ledger section"
  grep -q 'word error rate' "$ROOT/skills/brigade/STATIONS.md" && grep -q 'sync offset' "$ROOT/skills/brigade/STATIONS.md" || fail "STATIONS.md lacks the metrics example"
  grep -q '^## brigade-ledger' "$ROOT/docs/scripts.md" || fail "docs/scripts.md has no brigade-ledger section"
}

run_test test_f7_docs_describe_the_ledger
