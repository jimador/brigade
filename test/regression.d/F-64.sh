# Pins for brigade-judge-score: a perfect judge passes, a judge that always picks A fails on
# accuracy and swap agreement, a judge just under the threshold fails, TIE is right only against
# a TIE label, too few pairs fails, a missing verdict counts as wrong, and bad input exits 2.

f64_setup() { # <name> <mode> <pairs>
  local base="$TMP_ROOT/f64-$1"
  rm -rf "$base"
  mkdir -p "$base/verdicts"
  cat >"$base/gen.mjs" <<'EOF'
// Writes made-up pairs and the verdicts a judge of the given kind would write for them.
import fs from 'node:fs'
const [dir, mode, count] = process.argv.slice(2)
const flip = { A: 'B', B: 'A', TIE: 'TIE' }
const outcome = { A: 'WIN', B: 'LOSE', TIE: 'TIE' }
const pairs = []
for (let i = 0; i < Number(count) / 2; i++) {
  const group = i % 2 ? 'reel-vs-render' : 'render-vs-render'
  const label = ['A', 'B', 'TIE', 'A', 'B'][i % 5]
  pairs.push({ id: 'p' + 2 * i, group, a: 'clips/x' + i + '.mp4', b: 'clips/y' + i + '.mp4', label })
  pairs.push({ id: 'p' + (2 * i + 1), group, a: 'clips/y' + i + '.mp4', b: 'clips/x' + i + '.mp4', label: flip[label], swap_of: 'p' + 2 * i })
}
fs.writeFileSync(dir + '/pairs.json', JSON.stringify(pairs, null, 2))
pairs.forEach((p, n) => {
  let pick = p.label
  if (mode === 'biased') pick = 'A'
  if (mode === 'tie') pick = 'TIE'
  if (mode === 'below' && n < 4) pick = p.label === 'A' ? 'B' : 'A'
  if (mode === 'missing' && n === 0) return
  fs.writeFileSync(dir + '/verdicts/' + p.id + '.md', ['---', 'doc: verdict', 'comparison:', '  outcome: ' + outcome[pick], '---', ''].join('\n'))
})
EOF
  node "$base/gen.mjs" "$base" "$2" "$3"
  printf '%s\n' '{ "min_accuracy": 0.95, "min_swap_agreement": 0.9, "min_pairs": 30 }' >"$base/threshold.json"
  printf '%s' "$base"
}

f64_score() { # <base> [--json]
  local base="$1"
  shift
  "$ROOT/scripts/brigade-judge-score" "$base/pairs.json" "$base/verdicts" --threshold "$base/threshold.json" "$@"
}

f64_json() {
  node -e 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(String(eval(process.argv[1])))' "$1"
}

f64_expect_fail() { # <base> <what> <reason text>
  local out status
  set +e
  out="$(f64_score "$1")"
  status=$?
  set -e
  [ "$status" -eq 1 ] || fail "judge score for $2 exited $status, not 1: $out"
  [ "$(printf '%s\n' "$out" | tail -n 1)" = 'result: FAIL' ] || fail "judge score for $2 did not end with result: FAIL: $out"
  printf '%s' "$out" | grep -Fq -- "$3" || fail "judge score for $2 did not say $3: $out"
}

test_f64_perfect_judge_passes() {
  local base out
  base="$(f64_setup perfect perfect 40)"
  out="$(f64_score "$base")" || fail "a perfect judge failed: $out"
  [ "$(printf '%s\n' "$out" | tail -n 1)" = 'result: PASS' ] || fail "a perfect judge did not end with result: PASS: $out"
  printf '%s' "$out" | grep -q '^group reel-vs-render: 20/20 correct' || fail "per-group accuracy missing: $out"
  out="$(f64_score "$base" --json)" || fail "a perfect judge failed with --json: $out"
  [ "$(printf '%s' "$out" | f64_json 'v.result + " " + v.accuracy + " " + v.swap.pairs + " " + v.swap.agreement')" = 'PASS 1 20 1' ] ||
    fail "the JSON score is wrong for a perfect judge: $out"
}

test_f64_biased_judge_fails() {
  local base out
  base="$(f64_setup biased biased 40)"
  f64_expect_fail "$base" 'a judge that always picks A' 'swap agreement 0.000 is below 0.9'
  out="$(f64_score "$base" --json || true)"
  printf '%s' "$out" | f64_json 'v.reasons.join("\n")' | grep -q 'accuracy' || fail "a biased judge passed on accuracy: $out"
}

test_f64_below_threshold_fails() {
  local base
  base="$(f64_setup below below 40)"
  f64_expect_fail "$base" 'a judge four pairs short' 'overall accuracy 0.900 is below 0.95'
}

test_f64_tie_only_right_on_tie_labels() {
  local base out
  base="$(f64_setup tie tie 40)"
  out="$(f64_score "$base" --json || true)"
  # Labels cycle A, B, TIE, A, B per swapped couple: 8 of the 40 pairs are TIE.
  [ "$(printf '%s' "$out" | f64_json 'v.result + " " + v.accuracy + " " + v.swap.agreement')" = 'FAIL 0.2 1' ] ||
    fail "TIE picks were not counted right only against TIE labels: $out"
}

test_f64_too_few_pairs_fails() {
  local base
  base="$(f64_setup few perfect 10)"
  f64_expect_fail "$base" 'ten pairs' 'only 10 pairs; the threshold needs at least 30'
}

test_f64_missing_verdict_counts_wrong() {
  local base out
  base="$(f64_setup missing missing 40)"
  out="$(f64_score "$base" || true)"
  printf '%s' "$out" | grep -q 'counted wrong: p0 (no verdict file)' || fail "a missing verdict was not reported: $out"
  printf '%s' "$out" | grep -q '^accuracy: 39/40' || fail "a missing verdict was not counted wrong: $out"
}

test_f64_bad_input_exits_2() {
  local base status
  base="$(f64_setup bad perfect 40)"
  printf 'not json\n' >"$base/broken.json"
  set +e
  "$ROOT/scripts/brigade-judge-score" "$base/broken.json" "$base/verdicts" --threshold "$base/threshold.json" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 2 ] || fail "an unreadable pairs file exited $status, not 2"
  set +e
  "$ROOT/scripts/brigade-judge-score" "$base/pairs.json" "$base/verdicts" --threshold "$base/missing.json" >/dev/null 2>&1
  status=$?
  set -e
  [ "$status" -eq 2 ] || fail "a missing threshold file exited $status, not 2"
}

run_test test_f64_perfect_judge_passes
run_test test_f64_biased_judge_fails
run_test test_f64_below_threshold_fails
run_test test_f64_tie_only_right_on_tie_labels
run_test test_f64_too_few_pairs_fails
run_test test_f64_missing_verdict_counts_wrong
run_test test_f64_bad_input_exits_2
