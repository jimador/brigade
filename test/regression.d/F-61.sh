# Pins for brigade-champion prepare and decide: every decision rule, the -1.0 drop boundary,
# metric gates, ties, a first champion, and a pairing that stays blind and repeats for a seed.

F61_BAR="$ROOT/test/fixtures/quality-bar/bar.md"

f61_setup() {
  local base="$TMP_ROOT/f61-$1"
  rm -rf "$base"
  mkdir -p "$base/verdicts" "$base/packs/old" "$base/packs/new" "$base/dish"
  printf '%s\n' '{ "metrics": { "loudness_lufs": { "value": -14, "unit": "LUFS" }, "black_frames": { "value": 0 } } }' >"$base/metrics-pass.json"
  printf '%s\n' '{ "metrics": [{ "name": "loudness_lufs", "value": -20 }, { "name": "black_frames", "value": 0 }] }' >"$base/metrics-fail.json"
  printf '%s' "$base"
}

# f61_pairing <base> <side the champion was shown on>
f61_pairing() {
  printf '{ "item": "teaser-cut", "target": "motion", "seed": 7, "champion": "recipe-old", "challenger": "recipe-new", "challenger_pack": "%s", "champion_pack": "%s", "pairs": [{ "pair_id": "q1", "a": "x", "b": "y", "a_pack": "packs/q1-A", "b_pack": "packs/q1-B", "champion_side": "%s" }] }\n' \
    "$1/packs/new" "$1/packs/old" "$2" >"$1/pairing.json"
}

# f61_verdict <file> <motion a> <motion b> <framing a> <framing b> [side-prefixed blocker...]
f61_verdict() {
  local file="$1" ma="$2" mb="$3" fa="$4" fb="$5" b
  shift 5
  {
    printf '%s\n' '---' 'doc: verdict' 'comparison:' "  bar: $F61_BAR" '  a: packs/q1-A' '  b: packs/q1-B' '  scores:'
    printf '    - { dimension: motion, a: %s, b: %s }\n' "$ma" "$mb"
    printf '    - { dimension: framing, a: %s, b: %s }\n' "$fa" "$fb"
    if [ "$#" -eq 0 ]; then
      printf '%s\n' '  blockers: []'
    else
      printf '%s\n' '  blockers:'
      for b in "$@"; do printf '    - "%s"\n' "$b"; done
    fi
    printf '%s\n' '  outcome: TIE' '---' ''
  } >"$file"
}

# f61_decide <base> [metrics file name] [target]
f61_decide() {
  "$ROOT/scripts/brigade-champion" decide --pairing "$1/pairing.json" --verdicts "$1/verdicts" --bar "$F61_BAR" \
    --metrics "$1/${2:-metrics-pass.json}" --target "${3:-motion}" --json
}

# Prints one value from the JSON on stdin: f61_json 'v.outcome'
f61_json() {
  node -e 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(String(eval(process.argv[1])))' "$1"
}

f61_expect() { # <base> <want outcome> <what> [metrics] [reason text]
  local out got
  out="$(f61_decide "$1" "${4:-metrics-pass.json}")" || fail "decide failed for $3: $out"
  got="$(printf '%s' "$out" | f61_json 'v.outcome')"
  [ "$got" = "$2" ] || fail "decide gave $got, not $2, for $3: $out"
  if [ -n "${5:-}" ]; then printf '%s' "$out" | grep -Fq -- "$5" || fail "decide reason for $3 does not mention $5: $out"; fi
}

test_f61_decide_rules() {
  local base
  base="$(f61_setup rules)"
  # The champion is A: the challenger's motion rises by 1, nothing falls.
  f61_pairing "$base" A
  f61_verdict "$base/verdicts/q1.md" 3 4 3 3
  f61_expect "$base" WIN 'a target rise'
  # The same scores with the champion on B read the other way round.
  f61_pairing "$base" B
  f61_verdict "$base/verdicts/q1.md" 4 3 3 3
  f61_expect "$base" WIN 'a target rise with the champion on B'
  # The target falls by 0.5 on average across two lenses.
  f61_pairing "$base" A
  f61_verdict "$base/verdicts/q1.md" 3 2 3 3
  f61_verdict "$base/verdicts/q1--feel.md" 3 3 3 3
  f61_expect "$base" LOSE 'a target fall' '' 'motion fell by 0.50'
  # Nothing moves.
  rm -f "$base/verdicts/q1--feel.md"
  f61_verdict "$base/verdicts/q1.md" 3 3 4 4
  f61_expect "$base" TIE 'equal scores' '' 'a tie keeps the champion'
  # A failing metric gate loses even with a better score.
  f61_verdict "$base/verdicts/q1.md" 3 5 3 3
  f61_expect "$base" LOSE 'a failing gate' metrics-fail.json 'loudness_lufs'
}

test_f61_drop_boundary() {
  local base
  base="$(f61_setup boundary)"
  f61_pairing "$base" A
  # framing falls by exactly 1.0 while motion rises by 2: that loses.
  f61_verdict "$base/verdicts/q1.md" 2 4 4 3
  f61_expect "$base" LOSE 'a drop of exactly 1.0' '' 'framing fell by 1.00'
  # A second lens with no framing change makes the mean drop 0.5: that does not lose.
  f61_verdict "$base/verdicts/q1--feel.md" 2 4 3 3
  f61_expect "$base" WIN 'a drop of 0.5'
}

test_f61_blockers() {
  local base
  base="$(f61_setup blockers)"
  f61_pairing "$base" A
  f61_verdict "$base/verdicts/q1.md" 3 4 3 3 'B: A visible seam or flash at a cut'
  f61_expect "$base" LOSE 'a blocker only the challenger shows' '' 'blocker'
  f61_verdict "$base/verdicts/q1.md" 3 4 3 3 'A: A visible seam or flash at a cut' 'B: A visible seam or flash at a cut'
  f61_expect "$base" WIN 'a blocker both sides show'
}

test_f61_first_champion() {
  local base
  base="$(f61_setup first)"
  printf '{ "item": "teaser-cut", "target": "motion", "seed": 1, "champion": null, "challenger": "recipe-new", "challenger_pack": "%s", "champion_pack": null, "pairs": [] }\n' "$base/packs/new" >"$base/pairing.json"
  f61_expect "$base" WIN 'a first run with gates passing' '' 'first champion'
  f61_expect "$base" LOSE 'a first run with a failing gate' metrics-fail.json
}

test_f61_decide_bad_input() {
  local base status
  base="$(f61_setup bad)"
  f61_pairing "$base" A
  set +e
  f61_decide "$base" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 2 ] || fail "decide with no verdict for a pair exited $status, not 2"
  f61_verdict "$base/verdicts/q1.md" 3 4 3 3
  set +e
  f61_decide "$base" metrics-pass.json colour >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 2 ] || fail "decide with a target outside the bar exited $status, not 2"
}

f61_prepare() { # <base> <seed> <out> [extra flags...]
  local base="$1" seed="$2" out="$3"
  shift 3
  "$ROOT/scripts/brigade-champion" prepare --dish-dir "$base/dish" --item teaser-cut --target motion \
    --challenger recipe-new --challenger-pack "$base/packs/new" --bar "$F61_BAR" --metrics "$base/metrics-pass.json" \
    --seed "$seed" --out "$out" --json "$@"
}

test_f61_prepare_blind_and_seeded() {
  local base out out1 out2 side1 side2 sides seed link
  base="$(f61_setup prepare)"
  out1="$(f61_prepare "$base" 11 "$base/one/pairing.json")" || fail "prepare with no champion failed: $out1"
  [ "$(printf '%s' "$out1" | f61_json 'v.pairs.length')" = 0 ] || fail "prepare with no champion made pairs: $out1"
  [ -f "$base/one/pairing.json" ] || fail "prepare with no champion wrote no pairing file"

  mkdir -p "$base/dish/champions"
  printf '%s\n' '---' 'doc: champion' 'target: motion' 'champion: "recipe-old"' "champion_pack: \"$base/packs/old\"" '---' >"$base/dish/champions/motion.md"
  out1="$(f61_prepare "$base" 11 "$base/one/pairing.json")" || fail "prepare failed: $out1"
  out2="$(f61_prepare "$base" 11 "$base/two/pairing.json")" || fail "prepare failed: $out2"
  for out in "$out1" "$out2"; do
    if printf '%s' "$out" | grep -q champion_side; then fail "prepare printed champion_side: $out"; fi
    if printf '%s' "$out" | grep -Eq 'packs/(old|new)'; then fail "prepare printed a real pack path: $out"; fi
    [ "$(printf '%s' "$out" | f61_json 'v.gates')" = pass ] || fail "prepare gates did not pass: $out"
  done
  side1="$(f61_json 'v.pairs[0].champion_side' <"$base/one/pairing.json")"
  side2="$(f61_json 'v.pairs[0].champion_side' <"$base/two/pairing.json")"
  [ "$side1" = "$side2" ] || fail "the same seed gave the champion side $side1 and then $side2"
  link="$(printf '%s' "$out1" | f61_json 'v.pairs[0].a_pack')"
  [ -L "$link" ] || fail "prepare did not link pack A at $link"
  [ "$(f61_json 'v.pairs[0].a_pack_source' <"$base/one/pairing.json")" = "$(readlink "$link")" ] || fail "link A does not point at the A pack"
  sides=''
  for seed in 1 2 3 4 5 6 7 8 9 10 11 12; do
    f61_prepare "$base" "$seed" "$base/s/pairing.json" >/dev/null || fail "prepare failed for seed $seed"
    sides="$sides$(f61_json 'v.pairs[0].champion_side' <"$base/s/pairing.json")"
  done
  case "$sides" in *A*B* | *B*A*) ;; *) fail "twelve seeds always put the champion on one side: $sides" ;; esac
}

test_f61_prepare_gates_and_labels() {
  local base out
  base="$(f61_setup labels)"
  out="$("$ROOT/scripts/brigade-champion" prepare --dish-dir "$base/dish" --item teaser-cut --target motion \
    --challenger recipe-new --challenger-pack "$base/packs/new" --bar "$F61_BAR" --metrics "$base/metrics-fail.json" \
    --seed 3 --out "$base/gated/pairing.json" --json)" || fail "prepare with failing gates errored: $out"
  [ "$(printf '%s' "$out" | f61_json 'v.gates + "/" + v.pairing')" = fail/null ] || fail "prepare with failing gates did not report fail and no pairing: $out"
  [ ! -e "$base/gated/pairing.json" ] || fail "prepare with failing gates wrote a pairing file"
  [ "$(printf '%s' "$out" | f61_json 'v.gateDetail')" = 'loudness_lufs: value -20 is below min -16' ] || fail "gateDetail does not name the failing gate in one line: $out"

  printf '%s\n' '#!/usr/bin/env bash' 'if [ "$1" = labels ]; then printf "%s\n" reel-ok; fi' >"$base/store"
  chmod +x "$base/store"
  out="$(BRIGADE_STORE="$base/store" f61_prepare "$base" 3 "$base/l/pairing.json" --require-labels reel-ok)" || fail "prepare with labels failed: $out"
  [ "$(printf '%s' "$out" | f61_json 'v.missingLabel')" = null ] || fail "a present label was reported missing: $out"
  out="$(BRIGADE_STORE="$base/store" f61_prepare "$base" 3 "$base/l/pairing.json" --require-labels reel-ok,lipsync)" || fail "prepare with labels failed: $out"
  [ "$(printf '%s' "$out" | f61_json 'v.missingLabel')" = lipsync ] || fail "a missing label was not reported: $out"
  out="$(BRIGADE_STORE="$base/no-store" f61_prepare "$base" 3 "$base/l/pairing.json" --require-labels reel-ok)" || fail "prepare with no store failed: $out"
  [ "$(printf '%s' "$out" | f61_json 'v.missingLabel')" = 'reel-ok (store not available)' ] || fail "a missing store was not reported: $out"
}

run_test test_f61_decide_rules
run_test test_f61_drop_boundary
run_test test_f61_blockers
run_test test_f61_first_champion
run_test test_f61_decide_bad_input
run_test test_f61_prepare_blind_and_seeded
run_test test_f61_prepare_gates_and_labels
