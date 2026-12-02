# Pins for comparative review: the inspector's blind comparative mode, and the comparison
# block a verdict may carry, checked against the quality bar it names.

type qbar_setup >/dev/null 2>&1 || fail "the comparative review pins need qbar_setup and the other quality bar helpers, defined in the quality bar pin file"

# Writes a copy of the comparative verdict fixture to $2 with JavaScript $3 applied to its
# text, held in the variable t.
qcmp_variant() {
  node -e '
    const fs = require("fs")
    let t = fs.readFileSync(process.argv[1], "utf8")
    t = new Function("t", process.argv[3] + "; return t")(t)
    fs.writeFileSync(process.argv[2], t)
  ' "$1/qb/verdicts/q1.md" "$1/qb/verdicts/$2" "$3"
}

test_qcmp_inspector_mode_5() {
  local file="$ROOT/agents/brigade-inspector.md" span count
  count="$(grep -Fxc '## Mode 5 — Comparative' "$file")"
  [ "$count" -eq 1 ] || fail "expected exactly one '## Mode 5 — Comparative' heading, got $count"
  span="$TMP_ROOT/inspector-mode5-span.txt"
  awk '/^## Mode 5/ { p = 1; print; next } /^## / { p = 0 } p' "$file" >"$span"
  grep -Eq 'Never ask for or infer which side is the champion' "$span" ||
    fail "Mode 5 does not forbid asking for or inferring the champion"
  for word in 'git history' 'recipe ids' 'file' 'timestamps' 'pairing files' 'WIN' 'LOSE' 'TIE' 'outputsRead' '`A: <blocker>`'; do
    grep -Fq -- "$word" "$span" || fail "Mode 5 does not mention $word"
  done
  awk '/^## Mode 4/ { m4 = NR } /^## Mode 5/ { m5 = NR } /^## Hard rules/ { h = NR } END { exit !(m4 < m5 && m5 < h) }' "$file" ||
    fail "Mode 5 must sit after Mode 4 and before Hard rules"
}

test_qcmp_verdict_comparison() {
  local repo
  repo="$(qbar_setup compare)"
  qbar_expect_ok "$repo" qb/verdicts/q1.md "the comparative verdict fixture (LOSE, FAIL, one finding)"

  qcmp_variant "$repo" win.md 't = t.replace("verdict: FAIL", "verdict: PASS").replace("outcome: LOSE", "outcome: WIN").replace("a: 2, b: 4", "a: 4, b: 2")'
  grep -Fq 'outcome: WIN' "$repo/qb/verdicts/win.md" || fail "the WIN variant was not written"
  qbar_expect_ok "$repo" qb/verdicts/win.md "WIN with PASS"
  qcmp_variant "$repo" tie.md 't = t.replace("verdict: FAIL", "verdict: PASS").replace("outcome: LOSE", "outcome: TIE").replace("a: 2, b: 4", "a: 3, b: 3")'
  grep -Fq 'outcome: TIE' "$repo/qb/verdicts/tie.md" || fail "the TIE variant was not written"
  qbar_expect_ok "$repo" qb/verdicts/tie.md "TIE with PASS"

  qcmp_variant "$repo" lose-pass.md 't = t.replace("verdict: FAIL", "verdict: PASS")'
  qbar_expect_problem "$repo" qb/verdicts/lose-pass.md 'outcome LOSE must carry verdict FAIL' "LOSE with PASS"
  qcmp_variant "$repo" score-6.md 't = t.replace("a: 2, b: 4", "a: 6, b: 4")'
  qbar_expect_problem "$repo" qb/verdicts/score-6.md 'motion.a must be a whole number from 1 to 5 (got 6)' "a score of 6"
  qcmp_variant "$repo" score-0.md 't = t.replace("a: 3, b: 3", "a: 3, b: 0")'
  qbar_expect_problem "$repo" qb/verdicts/score-0.md 'framing.b must be a whole number from 1 to 5 (got 0)' "a score of 0"
  qcmp_variant "$repo" no-dim.md 't = t.replace("dimension: framing", "dimension: colour")'
  qbar_expect_problem "$repo" qb/verdicts/no-dim.md 'comparison scores colour, which is not a dimension of the bar' "a dimension the bar lacks"
  qcmp_variant "$repo" no-side.md 't = t.replace("\"A: A visible seam", "\"A visible seam")'
  qbar_expect_problem "$repo" qb/verdicts/no-side.md 'must start with the side it was seen on' "a blocker with no side"
  qcmp_variant "$repo" no-bar.md 't = t.replace("bar: ../bar.md", "bar: ../gone.md")'
  qbar_expect_problem "$repo" qb/verdicts/no-bar.md 'comparison.bar ../gone.md cannot be read as a quality bar' "a bar that is not there"
}

test_qcmp_schema_has_one_source() {
  local out
  out="$(node "$ROOT/scripts/brigade-bundle" --check 2>&1)" || fail "brigade-bundle --check failed: $out"
  out="$(node --test "$ROOT/test/scripts/schemas-single-source.test.mjs" 2>&1)" ||
    fail "the verdict schema drifted between scripts/lib/schemas.mjs, SCHEMAS.md and the workflows: $out"
  grep -Fq 'Locations may name a media position such as clip.mp4@00:03.2 or frame 48.' "$ROOT/skills/brigade/SCHEMAS.md" ||
    fail "SCHEMAS.md does not say locations may name a media position"
}

run_test test_qcmp_inspector_mode_5
run_test test_qcmp_verdict_comparison
run_test test_qcmp_schema_has_one_source
