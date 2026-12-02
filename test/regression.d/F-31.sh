# Pins for the artifact store (scripts/brigade-store): content goes in by sha256, the manifest
# only ever grows, labels live in their own file, a lock keeps writers apart, and the store
# never lands where git tracks files. test/scripts/store-artifacts.test.mjs covers the rest.

store31_repo() {
  local repo="$1"
  mkdir -p "$repo"
  git -C "$repo" init -q -b main
  git -C "$repo" -c user.email=alex@example.com -c user.name=alex -c commit.gpgsign=false commit -q --allow-empty -m init
  printf '.brigade/\n' >>"$repo/.git/info/exclude"
  mkdir -p "$repo/.brigade"
}

store31_run() {
  local repo="$1"
  shift
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_USER_STORE_ROOT -u BRIGADE_USER_DISK_BUDGET_GB -u CLAUDE_PROJECT_DIR \
    HOME="$TMP_ROOT/store31-home" BRIGADE_HOME="$TMP_ROOT/store31-home/.brigade" BRIGADE_PROJECT_DIR="$repo" \
    node "$ROOT/scripts/brigade-store" "$@"
}

store31_test_put_is_idempotent_and_get_checks_the_hash() {
  local repo="$TMP_ROOT/store31-a" id out
  store31_repo "$repo"
  printf 'take one\n' >"$repo/clip.bin"
  store31_run "$repo" put "$repo/clip.bin" --class final --dish d1 --by i1 >/dev/null || fail "brigade-store put failed"
  store31_run "$repo" put "$repo/clip.bin" --class final --dish d1 --by i1 >/dev/null || fail "a second put failed"
  [ "$(wc -l <"$repo/.brigade/store/manifest.jsonl" | tr -d ' ')" = 1 ] || fail "putting the same file twice added a second manifest row"
  id="$(sed -E 's/^\{"id":"([0-9a-f]+)".*/\1/' "$repo/.brigade/store/manifest.jsonl")"
  out="$(store31_run "$repo" get "$id")" || fail "brigade-store get failed"
  [ "$out" = "take one" ] || fail "get returned the wrong bytes: $out"
  chmod u+w "$repo"/.brigade/store/objects/*/*
  printf 'take two\n' >"$(ls -d "$repo"/.brigade/store/objects/*/* | head -1)"
  if store31_run "$repo" get "$id" >/dev/null 2>&1; then fail "get returned an object whose hash no longer matches"; fi
}

store31_test_labels_stay_out_of_the_manifest() {
  local repo="$TMP_ROOT/store31-b" id
  store31_repo "$repo"
  printf 'x\n' >"$repo/x.bin"
  store31_run "$repo" put "$repo/x.bin" --class champion --dish d1 --by i1 --label "warm grade" >/dev/null || fail "put --label failed"
  id="$(sed -E 's/^\{"id":"([0-9a-f]+)".*/\1/' "$repo/.brigade/store/manifest.jsonl")"
  store31_run "$repo" label "$id" "approved" || fail "label failed"
  [ "$(store31_run "$repo" labels "$id" | tr '\n' '|')" = "warm grade|approved|" ] || fail "labels did not print each label on its own line"
  if grep -q label "$repo/.brigade/store/manifest.jsonl"; then fail "a label was written into the manifest"; fi
  [ "$(wc -l <"$repo/.brigade/store/labels.jsonl" | tr -d ' ')" = 2 ] || fail "labels.jsonl should hold two rows"
}

store31_test_concurrent_puts_keep_every_row_whole() {
  local repo="$TMP_ROOT/store31-c" i
  store31_repo "$repo"
  for i in 1 2 3 4 5 6; do printf 'part %s\n' "$i" >"$repo/p$i.bin"; done
  for i in 1 2 3 4 5 6; do store31_run "$repo" put "$repo/p$i.bin" --class intermediate --dish d1 --by "i$i" >/dev/null & done
  wait
  [ "$(wc -l <"$repo/.brigade/store/manifest.jsonl" | tr -d ' ')" = 6 ] || fail "concurrent puts lost or merged rows"
  node -e 'for (const l of require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n")) JSON.parse(l)' \
    "$repo/.brigade/store/manifest.jsonl" || fail "concurrent puts left a torn manifest line"
  [ ! -e "$repo/.brigade/store/.lock" ] || fail "the store lock was left behind"
  mkdir "$repo/.brigade/store/.lock"
  store31_run "$repo" recover-lock >/dev/null 2>&1 || true
  store31_run "$repo" recover-lock --force >/dev/null || fail "recover-lock --force failed"
  [ ! -e "$repo/.brigade/store/.lock" ] || fail "recover-lock did not clear the lock"
}

store31_test_refuses_a_tracked_root_and_shares_the_main_store() {
  local repo="$TMP_ROOT/store31-d" wt="$TMP_ROOT/store31-d-wt"
  store31_repo "$repo"
  mkdir -p "$repo/data"
  printf 'kept\n' >"$repo/data/keep.txt"
  git -C "$repo" add data/keep.txt
  git -C "$repo" -c user.email=alex@example.com -c user.name=alex -c commit.gpgsign=false commit -q -m data
  printf '{"store": {"root": "data"}}\n' >"$repo/.brigade/config.local.json"
  printf 'y\n' >"$repo/y.bin"
  if store31_run "$repo" put "$repo/y.bin" --class final --dish d1 --by i1 >/dev/null 2>&1; then fail "put used a store root git tracks"; fi
  rm "$repo/.brigade/config.local.json"
  git -C "$repo" worktree add -q -b wip/d1/i1 "$wt"
  printf 'z\n' >"$wt/z.bin"
  (cd "$wt" && store31_run "$wt" put z.bin --class intermediate --dish d1 --by i1 >/dev/null) || fail "put from a worktree failed"
  [ -f "$repo/.brigade/store/manifest.jsonl" ] || fail "a put from a worktree did not land in the main checkout's store"
}

run_test store31_test_put_is_idempotent_and_get_checks_the_hash
run_test store31_test_labels_stay_out_of_the_manifest
run_test store31_test_concurrent_puts_keep_every_row_whole
run_test store31_test_refuses_a_tracked_root_and_shares_the_main_store
