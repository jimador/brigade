# Pins for the store root and disk budget the plugin menu (userConfig) hands over: they travel
# through the same table as the menu's station, sit at the userConfig layer, and arrive typed.

storecfg_test_menu_store_settings_bind_through_userconfig() {
  local repo="$TMP_ROOT/storecfg-a" out
  store31_repo "$repo"
  storecfg_get() { env -u BRIGADE_STATION -u BRIGADE_USER_STATION HOME="$TMP_ROOT/storecfg-home" BRIGADE_HOME="$TMP_ROOT/storecfg-home/.brigade" \
    BRIGADE_PROJECT_DIR="$repo" "$@" node "$ROOT/scripts/brigade-config" get "$KEY" --json; }
  out="$(KEY=store.budgetGb storecfg_get env BRIGADE_USER_DISK_BUDGET_GB=5)"
  printf '%s' "$out" | grep -q '"value": 5,' || fail "the menu disk budget did not arrive as the number 5: $out"
  printf '%s' "$out" | grep -Fq '"from": "userConfig"' || fail "the menu disk budget is not the userConfig layer: $out"
  out="$(KEY=store.root storecfg_get env BRIGADE_USER_STORE_ROOT=/path/to/store)"
  printf '%s' "$out" | grep -Fq '"value": "/path/to/store"' || fail "the menu store root did not bind to store.root: $out"
  printf '{"store": {"budgetGb": 9}}\n' >"$repo/.brigade/config.local.json"
  out="$(KEY=store.budgetGb storecfg_get env BRIGADE_USER_DISK_BUDGET_GB=5)"
  printf '%s' "$out" | grep -Fq '"from": "local"' || fail "a local file did not beat the menu disk budget: $out"
  grep -q "'store.root': 'BRIGADE_USER_STORE_ROOT'" "$ROOT/scripts/brigade-config" || fail "store.root left the userConfig table"
  grep -q "BRIGADE_USER_DISK_BUDGET_GB" "$ROOT/hooks/register.tsx" || fail "the hooks module no longer hands over the disk budget"
  grep -q "BRIGADE_USER_STORE_ROOT" "$ROOT/hooks/register.tsx" || fail "the hooks module no longer hands over the store root"
}

run_test storecfg_test_menu_store_settings_bind_through_userconfig
