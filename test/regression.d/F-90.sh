# Pins for brigade-champion record: a WIN writes the champion record and asks the store to keep
# the new champion and supersede the old one, a re-run after a crash ends in the same state, a
# first champion demotes nothing, the record validates, and a LOSE promotes nothing.

f90_setup() {
  local base="$TMP_ROOT/f90-$1"
  rm -rf "$base"
  mkdir -p "$base/acme-teaser"
  printf '%s\n' '#!/usr/bin/env bash' "printf '%s\n' \"\$*\" >>\"$base/store.log\"" 'exit 0' >"$base/store"
  chmod +x "$base/store"
  : >"$base/store.log"
  printf '%s' "$base"
}

# f90_decision <file> <outcome> <challenger> <champion or null>
f90_decision() {
  local champion="null"
  [ "$4" = null ] || champion="\"$4\""
  printf '{ "outcome": "%s", "reason": "made up", "target": "motion", "challenger": "%s", "champion": %s, "challenger_pack": "/path/to/packs/%s", "means": { "motion": 0.5, "framing": -0.5 }, "verdicts": 2, "pairing": "/path/to/pairing.json" }\n' \
    "$2" "$3" "$champion" "$3" >"$1"
}

f90_record() { # <base> <decision file> [extra flags...]
  local base="$1" decision="$2"
  shift 2
  BRIGADE_STORE="${F90_STORE:-$base/store}" "$ROOT/scripts/brigade-champion" record --dish-dir "$base/acme-teaser" \
    --decision "$decision" --judge brigade:acme-judge --judge-validated true "$@"
}

f90_field() { # <record> <key>
  sed -n "s/^$2: //p" "$1" | head -n 1
}

test_f90_first_then_second_champion() {
  local base rec out
  base="$(f90_setup promote)"
  rec="$base/acme-teaser/champions/motion.md"
  f90_decision "$base/first.json" WIN recipe-one null
  out="$(f90_record "$base" "$base/first.json")" || fail "record of a first champion failed: $out"
  [ "$(f90_field "$rec" champion)" = '"recipe-one"' ] || fail "the record does not name recipe-one: $(cat "$rec")"
  [ "$(f90_field "$rec" previous)" = null ] || fail "a first champion has a previous: $(cat "$rec")"
  [ "$(cat "$base/store.log")" = 'reclass recipe-one champion' ] || fail "a first champion made other store calls: $(cat "$base/store.log")"
  out="$("$ROOT/scripts/brigade-validate" "$rec" 2>&1)" || fail "the champion record does not validate: $out"

  : >"$base/store.log"
  f90_decision "$base/second.json" WIN recipe-two recipe-one
  out="$(f90_record "$base" "$base/second.json")" || fail "record of a second champion failed: $out"
  [ "$(f90_field "$rec" champion)" = '"recipe-two"' ] || fail "the record does not name recipe-two: $(cat "$rec")"
  [ "$(f90_field "$rec" previous)" = '"recipe-one"' ] || fail "the record lost the previous champion: $(cat "$rec")"
  [ "$(f90_field "$rec" judge_validated)" = true ] || fail "the record lost judge_validated"
  [ "$(cat "$base/store.log")" = "$(printf '%s\n' 'reclass recipe-two champion' 'reclass recipe-one superseded')" ] ||
    fail "record did not reclass the new champion and supersede the old one: $(cat "$base/store.log")"
  grep -q '^## Why' "$rec" || fail "the record has no Why section"
  out="$("$ROOT/scripts/brigade-champion" current --dish-dir "$base/acme-teaser" --target motion --json)"
  printf '%s' "$out" | grep -Fq '"champion":"recipe-two"' || fail "current does not name recipe-two: $out"
}

test_f90_rerun_after_crash() {
  local base rec out status
  base="$(f90_setup crash)"
  rec="$base/acme-teaser/champions/motion.md"
  f90_decision "$base/first.json" WIN recipe-one null
  f90_record "$base" "$base/first.json" >/dev/null || fail "record of a first champion failed"
  : >"$base/store.log"
  f90_decision "$base/second.json" WIN recipe-two recipe-one
  # The store is gone after the record is written: that is the crash between the two steps.
  set +e
  out="$(F90_STORE="$base/no-store" f90_record "$base" "$base/second.json" 2>&1)"
  status=$?
  set -e
  [ "$status" -eq 1 ] || fail "record with no store exited $status, not 1: $out"
  printf '%s' "$out" | grep -q 'store not available' || fail "record did not say the store was missing: $out"
  [ "$(f90_field "$rec" champion)" = '"recipe-two"' ] || fail "the record was not kept when the store failed"
  out="$(f90_record "$base" "$base/second.json")" || fail "the re-run failed: $out"
  [ "$(f90_field "$rec" champion)" = '"recipe-two"' ] || fail "the re-run changed the champion: $(cat "$rec")"
  [ "$(f90_field "$rec" previous)" = '"recipe-one"' ] || fail "the re-run demoted the new champion: $(cat "$rec")"
  [ "$(cat "$base/store.log")" = "$(printf '%s\n' 'reclass recipe-two champion' 'reclass recipe-one superseded')" ] ||
    fail "the re-run did not redo both reclass calls: $(cat "$base/store.log")"
}

test_f90_lose_promotes_nothing() {
  local base out
  base="$(f90_setup lose)"
  for outcome in LOSE TIE; do
    f90_decision "$base/d.json" "$outcome" recipe-two null
    out="$(f90_record "$base" "$base/d.json")" || fail "record of a $outcome failed: $out"
    [ "$out" = "nothing promoted: $outcome" ] || fail "record of a $outcome said: $out"
  done
  [ ! -e "$base/acme-teaser/champions" ] || fail "a LOSE or TIE wrote a champion record"
  [ ! -s "$base/store.log" ] || fail "a LOSE or TIE called the store: $(cat "$base/store.log")"
}

test_f90_validator_rejects_bad_records() {
  local base rec out
  base="$(f90_setup invalid)"
  f90_decision "$base/first.json" WIN recipe-one null
  f90_record "$base" "$base/first.json" >/dev/null || fail "record failed"
  rec="$base/acme-teaser/champions/motion.md"
  sed -e 's/^outcome: WIN/outcome: LOSE/' -e 's/^judge_validated: true/judge_validated: maybe/' -e 's/mean: 0.5/mean: lots/' "$rec" >"$base/bad.md"
  set +e
  out="$("$ROOT/scripts/brigade-validate" "$base/bad.md" 2>&1)"
  set -e
  for want in 'outcome must be WIN' 'judge_validated must be true or false' 'needs a numeric mean'; do
    printf '%s' "$out" | grep -q "$want" || fail "brigade-validate did not report '$want': $out"
  done
}

run_test test_f90_first_then_second_champion
run_test test_f90_rerun_after_crash
run_test test_f90_lose_promotes_nothing
run_test test_f90_validator_rejects_bad_records

# With the real store: record moves the new champion to champion and the old one to superseded,
# and a prune dry run of the prunable classes afterwards lists neither.
test_f90_real_store_keeps_superseded() {
  local base repo old new out rec
  base="$TMP_ROOT/f90-real-store"
  rm -rf "$base"
  repo="$base/repo"
  mkdir -p "$repo/.brigade/dishes/acme-teaser"
  git -C "$repo" init -q -b main
  git -C "$repo" -c user.name=alex -c user.email=alex@example.invalid commit -q --allow-empty -m init
  printf 'old cut\n' >"$base/old.bin"
  printf 'new cut\n' >"$base/new.bin"
  old="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" put "$base/old.bin" --class intermediate --dish acme-teaser --by cut-a --json)" ||
    fail "store put of the old champion failed: $old"
  old="$(printf '%s' "$old" | sed -n 's/.*"id": *"\([0-9a-f]\{16\}\)".*/\1/p' | head -n 1)"
  new="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" put "$base/new.bin" --class intermediate --dish acme-teaser --by cut-b --json)" ||
    fail "store put of the challenger failed: $new"
  new="$(printf '%s' "$new" | sed -n 's/.*"id": *"\([0-9a-f]\{16\}\)".*/\1/p' | head -n 1)"
  [ -n "$old" ] && [ -n "$new" ] || fail "could not read the stored ids"
  f90_decision "$base/first.json" WIN "$old" null
  out="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" BRIGADE_STORE="$ROOT/scripts/brigade-store" "$ROOT/scripts/brigade-champion" record \
    --dish-dir "$repo/.brigade/dishes/acme-teaser" --decision "$base/first.json" --judge command --judge-validated false)" ||
    fail "record of the first champion with the real store failed: $out"
  f90_decision "$base/win.json" WIN "$new" "$old"
  out="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" BRIGADE_STORE="$ROOT/scripts/brigade-store" "$ROOT/scripts/brigade-champion" record \
    --dish-dir "$repo/.brigade/dishes/acme-teaser" --decision "$base/win.json" --judge command --judge-validated false)" ||
    fail "record with the real store failed: $out"
  out="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" list --json)"
  printf '%s' "$out" | grep -Fq "\"id\":\"$new\"" || fail "the new champion is missing from the store: $out"
  [ "$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" list --class champion)" != "" ] || fail "no champion row after record"
  (cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" list --class champion) | grep -q "^$new" ||
    fail "the challenger is not class champion: $out"
  (cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" list --class superseded) | grep -q "^$old" ||
    fail "the old champion is not class superseded: $out"
  out="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" reclass "$new" champion)" || fail "a repeated reclass failed: $out"
  printf '%s' "$out" | grep -q 'already champion' || fail "a repeated reclass changed something: $out"
  for cls in intermediate lost; do
    out="$(cd "$repo" && BRIGADE_PROJECT_DIR="$repo" "$ROOT/scripts/brigade-store" prune --all --class "$cls" --before 2999-01-01 --json)" ||
      fail "prune dry run of $cls failed: $out"
    if printf '%s' "$out" | grep -Fq "$old"; then fail "a $cls prune dry run would remove the superseded champion: $out"; fi
    if printf '%s' "$out" | grep -Fq "$new"; then fail "a $cls prune dry run would remove the new champion: $out"; fi
  done
}

run_test test_f90_real_store_keeps_superseded
