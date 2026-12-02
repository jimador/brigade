# Pins for the busser's artifact store and cache handling. The behaviour is covered by
# test/scripts/busser-store.test.mjs; these pin the safety rules a later edit could quietly drop:
# protected store classes are never pruned, the class list comes from the store library, and a
# tracked file named as a disposable cache is never removed.

# Runs a brigade script in the fixture repo with a clean, made-up environment.
f39_run() {
  local repo="$1"
  shift
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_USER_STORE_ROOT -u BRIGADE_USER_DISK_BUDGET_GB -u CLAUDE_PROJECT_DIR \
    HOME="$repo/../home" BRIGADE_HOME="$repo/../home/.brigade" BRIGADE_PROJECT_DIR="$repo" \
    bash -c 'cd "$1" && shift && exec node "$@"' _ "$repo" "$@"
}

# A git repo with one finished dish whose plan names a tracked file as a disposable cache.
f39_fixture() {
  local base="$1" repo="$1/repo" dish
  mkdir -p "$repo" "$base/home"
  git -C "$repo" init -q -b main
  git -C "$repo" config user.email alex@example.com
  git -C "$repo" config user.name alex
  git -C "$repo" config commit.gpgsign false
  printf 'acme\n' > "$repo/README.md"
  git -C "$repo" add README.md
  git -C "$repo" commit -q -m init
  printf '.brigade/\n' >> "$repo/.git/info/exclude"
  dish="$repo/.brigade/dishes/acme"
  mkdir -p "$dish/reports"
  printf -- '---\ndoc: plan\nschema: 1\ndish: acme\ncreated: 2020-01-01T00:00:00Z\ndelivery_branch: feat/acme\nitems: []\ndisposable_caches: [README.md]\n---\n' > "$dish/PLAN.md"
  printf 'accepted\n' > "$dish/reports/acceptance-verdict.md"
  printf 'final output\n' > "$base/final.txt"
  printf 'intermediate output\n' > "$base/inter.txt"
  f39_run "$repo" "$ROOT/scripts/brigade-store" put "$base/final.txt" --class final --dish acme --by item-a >/dev/null
  f39_run "$repo" "$ROOT/scripts/brigade-store" put "$base/inter.txt" --class intermediate --dish acme --by item-a >/dev/null
}

f39_test_apply_keeps_protected_rows() {
  local base out live
  base="$TMP_ROOT/f39-apply"
  f39_fixture "$base"
  out="$(f39_run "$base/repo" "$ROOT/scripts/brigade-busser" --dish acme --apply)"
  printf '%s' "$out" | grep -q '"bytes_freed_store": 20' || fail "busser did not prune the intermediate row: $out"
  live="$(f39_run "$base/repo" "$ROOT/scripts/brigade-store" list --dish acme)"
  printf '%s\n' "$live" | grep -q $'\tfinal\t' || fail "busser pruned a final row: $live"
  if printf '%s\n' "$live" | grep -q $'\tintermediate\t'; then fail "intermediate row survived apply: $live"; fi
  [ -f "$base/repo/README.md" ] || fail "busser removed a tracked file named as a disposable cache"
  printf '%s' "$out" | grep -q '"reason": "tracked"' || fail "tracked cache path was not refused: $out"
}

f39_test_class_list_is_shared() {
  local src
  src="$ROOT/scripts/brigade-busser"
  grep -q "^import { PRUNABLE_CLASSES.* } from './lib/store.mjs'" "$src" || fail "brigade-busser does not take PRUNABLE_CLASSES from lib/store.mjs"
  for banned in "'final'" "'evidence'" "'champion'" "'source'" "'superseded'"; do
    if grep -Fq -- "$banned" "$src"; then fail "brigade-busser names the protected class $banned"; fi
  done
}

run_test f39_test_apply_keeps_protected_rows
run_test f39_test_class_list_is_shared
