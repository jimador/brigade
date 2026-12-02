# Pins for execute keeping items inside resource capacity and budgets. The behaviour is covered
# by test/scripts/execute-resources.test.mjs; these pin the setting and the seams.

f42_test_wait_setting() {
  local dir out status
  dir="$TMP_ROOT/f42-wait"
  mkdir -p "$dir/home"
  out="$(CLAUDE_PROJECT_DIR="$dir" BRIGADE_HOME="$dir/home" BRIGADE_STATION= "$ROOT/scripts/brigade-config" get leases.waitMinutes)"
  [ "$out" = 30 ] || fail "leases.waitMinutes default is '$out', expected 30"
  printf '{ "leases": { "waitMinutes": "half an hour" } }\n' >"$dir/brigade.config.json"
  set +e
  CLAUDE_PROJECT_DIR="$dir" BRIGADE_HOME="$dir/home" BRIGADE_STATION= "$ROOT/scripts/brigade-config" doctor >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -ne 0 ] || fail "doctor accepted a leases.waitMinutes that is not a number"
}

f42_test_execute_seams() {
  local src="$ROOT/workflows/src/brigade-execute.js"
  for fn in 'async function takeResources(' 'async function giveBackResources(' 'function resourceBlock(' 'function resourceErrors('; do
    grep -Fq "$fn" "$src" || fail "brigade-execute lost $fn"
  done
  grep -Fq 'resourceStatus' "$ROOT/workflows/config.js" || fail "ARGS_EXECUTE no longer accepts resourceStatus"
}

run_test f42_test_wait_setting
run_test f42_test_execute_seams
