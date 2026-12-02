# Pins for the quality bar: its own artifact type, its metric gates checked against the
# station's kinds, a fill-in template, and the plan that locks it with a hash.

QBAR_FIXTURES="$ROOT/test/fixtures/quality-bar"

# A scratch git repo whose team config defines the made-up station acme-render, with one kind
# that measures loudness_lufs and black_frames, and a copy of the fixtures under qb/. Prints the
# repo path; the scratch home sits beside it.
qbar_setup() {
  local base
  base="$(mktemp -d "$TMP_ROOT/qbar-$1.XXXXXX")"
  mkdir -p "$base/repo" "$base/home"
  git -C "$base/repo" init -q
  cat >"$base/repo/brigade.config-acme-render.json" <<'EOF'
{
  "kinds": [
    {
      "id": "render",
      "agent": "brigade:brigade-cook",
      "gate": ["true"],
      "metrics": [
        { "name": "loudness_lufs", "command": "true", "threshold": -14 },
        { "name": "black_frames", "command": "true", "threshold": 0 }
      ]
    }
  ]
}
EOF
  cp -R "$QBAR_FIXTURES" "$base/repo/qb"
  printf '%s\n' "$base/repo"
}

# brigade-validate --json on file $2, run from inside repo $1 with none of the caller's station
# or project settings. Prints the JSON and never fails by itself.
qbar_validate() {
  (cd "$1" && env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u CLAUDE_PROJECT_DIR -u CODEX_PROJECT_DIR \
    -u BRIGADE_PROJECT_DIR BRIGADE_HOME="$1/../home" node "$ROOT/scripts/brigade-validate" "$2" --json) || true
}

# File $2 in repo $1 must validate. $3 says what the case is.
qbar_expect_ok() {
  local out
  out="$(qbar_validate "$1" "$2")"
  printf '%s' "$out" | grep -Fq '"ok": true' || fail "$3: $2 should validate: $out"
}

# File $2 in repo $1 must fail, naming $3. $4 says what the case is.
qbar_expect_problem() {
  local out
  out="$(qbar_validate "$1" "$2")"
  printf '%s' "$out" | grep -Fq '"ok": false' || fail "$4: $2 should fail: $out"
  printf '%s' "$out" | grep -Fq -- "$3" || fail "$4: expected the problem to name $3: $out"
}

# The sha256 hex of file $1.
qbar_sha() {
  node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"
}

# Writes a one-item plan at $1 that locks bar $2 with hash $3.
qbar_plan() {
  cat >"$1" <<EOF
---
doc: plan
schema: 1
dish: acme-teaser
role: planner
model: claude-opus-5-5
created: 2026-11-30T10:00:00Z
ticket: ACME-7
ticket_url: null
delivery_branch: feat/acme-teaser
source: local
tier: two-star
station: acme-render
bar: $2
bar_sha256: $3
items:
  - { slug: teaser-cut, status: todo, depends_on: [], heavy: false, files: [out/teaser.md] }
---

## Dish

Cut a 20 second teaser from the acme reel.

## Packet: teaser-cut

Cut the teaser and render it.
EOF
}

test_qbar_fixture_and_rejections() {
  local repo
  repo="$(qbar_setup bar)"
  qbar_expect_ok "$repo" qb/bar.md "the fixture bar"

  sed -e '/Indistinguishable from the reference clip/d' "$repo/qb/bar.md" >"$repo/qb/no-anchor.md"
  qbar_expect_problem "$repo" qb/no-anchor.md 'dimension motion is missing the anchor for score 5' "an anchor removed"

  sed -e 's/name: black_frames/name: frame_drops/' "$repo/qb/bar.md" >"$repo/qb/bad-gate.md"
  qbar_expect_problem "$repo" qb/bad-gate.md 'metric gate frame_drops is not a metric of the station' "an unknown gate name"

  sed -e 's/^station: acme-render/station: acme-paint/' "$repo/qb/bar.md" >"$repo/qb/bad-station.md"
  qbar_expect_problem "$repo" qb/bad-station.md 'unknown quality bar station: acme-paint' "a station nothing defines"

  sed -e '/^references:/,/^blockers:/{/^blockers:/!d;}' "$repo/qb/bar.md" >"$repo/qb/no-references.md"
  qbar_expect_problem "$repo" qb/no-references.md 'missing quality_bar key: references' "references left out"
}

test_qbar_template_fills_into_a_valid_bar() {
  local repo template
  repo="$(qbar_setup template)"
  template="$ROOT/skills/brigade/templates/quality-bar.md"
  [ -f "$template" ] || fail "skills/brigade/templates/quality-bar.md is missing"
  cp "$template" "$repo/qb/unfilled.md"
  qbar_expect_problem "$repo" qb/unfilled.md 'invalid quality bar station' "the template before it is filled"
  sed -e 's/<dish-slug>/acme-teaser/g' -e 's/<station-id>/acme-render/' -e 's/<dimension-id>/motion/' \
    -e 's/<metric-name>/loudness_lufs/' -e 's/<lowest-allowed>/-16/' -e 's/<highest-allowed>/-12/' \
    "$template" >"$repo/qb/filled.md"
  qbar_expect_ok "$repo" qb/filled.md "the template once filled"
}

test_qbar_plan_locks_the_bar() {
  local repo sha
  repo="$(qbar_setup plan)"
  sha="$(qbar_sha "$repo/qb/bar.md")"
  qbar_plan "$repo/qb/PLAN.md" bar.md "$sha"
  qbar_expect_ok "$repo" qb/PLAN.md "a plan whose bar_sha256 matches its bar"

  qbar_plan "$repo/qb/PLAN.md" bar.md "$(qbar_sha "$repo/qb/verdicts/q1.md")"
  qbar_expect_problem "$repo" qb/PLAN.md 'bar changed after approval' "a plan whose bar_sha256 does not match"

  qbar_plan "$repo/qb/PLAN.md" gone.md "$sha"
  qbar_expect_problem "$repo" qb/PLAN.md 'bar file missing: gone.md' "a plan whose bar file is missing"

  qbar_plan "$repo/qb/PLAN.md" bar.md "$sha"
  sed -e '/^bar_sha256:/d' "$repo/qb/PLAN.md" >"$repo/qb/half.md"
  qbar_expect_problem "$repo" qb/half.md 'needs both bar and bar_sha256' "a plan with bar but no bar_sha256"

  sed -e 's/name: black_frames/name: frame_drops/' "$repo/qb/bar.md" >"$repo/qb/bad-gate.md"
  qbar_plan "$repo/qb/PLAN.md" bad-gate.md "$(qbar_sha "$repo/qb/bad-gate.md")"
  qbar_expect_problem "$repo" qb/PLAN.md 'bar bad-gate.md: metric gate frame_drops' "a locked bar that does not validate"
}

test_qbar_decompose_says_when_the_bar_is_written() {
  local file="$ROOT/skills/brigade/DECOMPOSE.md"
  grep -Fq 'before the plan is approved' "$file" || fail "DECOMPOSE.md does not say the bar is written before the plan is approved"
  grep -Fq 'bar_sha256' "$file" || fail "DECOMPOSE.md does not say the plan records bar_sha256"
  grep -Fq 'A bar change after approval is a plan change' "$file" || fail "DECOMPOSE.md does not say a bar change is a plan change"
}

run_test test_qbar_fixture_and_rejections
run_test test_qbar_template_fills_into_a_valid_bar
run_test test_qbar_plan_locks_the_bar
run_test test_qbar_decompose_says_when_the_bar_is_written
