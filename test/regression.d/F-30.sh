# Pins for plan resources: the validator turns away a disposable cache outside the repo and
# warns when a plan with budgets has no '## Budgets' section for the planning checkpoint.

f30_plan() {
  # $1 repo folder, $2 extra frontmatter lines, $3 body text before the packet
  mkdir -p "$1/.brigade/dishes/sample"
  cat >"$1/.brigade/dishes/sample/PLAN.md" <<EOF
---
doc: plan
schema: 1
source: local
ticket: ACME-30
role: planner
model: opus
created: 2026-12-01T00:00:00Z
$2
items:
  - { slug: one, status: todo, depends_on: [], files: [src/one.ts], resources: [{ name: gpu-hours, amount: 2 }] }
---

## Dish
Fixture.

$3

## Packet: one
Do the one thing.
EOF
}

f30_validate() {
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u CLAUDE_PROJECT_DIR BRIGADE_PROJECT_DIR="$1" BRIGADE_HOME="$1/home" \
    "$ROOT/scripts/brigade-validate" "$1/.brigade/dishes/sample/PLAN.md" 2>&1
}

f30_test_cache_paths_stay_in_the_repo() {
  repo="$(mktemp -d "$TMP_ROOT/f30-cache.XXXXXX")"
  budgets='budgets: [{ name: gpu-hours, limit: 8, unit: h }]'
  section='## Budgets

| name | limit | unit | items |
|---|---|---|---|
| gpu-hours | 8 | h | one |'
  f30_plan "$repo" "$budgets
disposable_caches: [tmp/cache]" "$section"
  f30_validate "$repo" >/dev/null || fail "a plan with a repo-relative cache was rejected: $(f30_validate "$repo")"
  for bad in '~/cache' '/var/cache'; do
    f30_plan "$repo" "$budgets
disposable_caches: ['$bad']" "$section"
    if out="$(f30_validate "$repo")"; then fail "disposable cache $bad validated"; fi
    printf '%s' "$out" | grep -Fq "disposable_caches[0] '$bad'" || fail "the bad cache $bad was not named: $out"
  done
}

f30_test_budgets_need_a_section() {
  repo="$(mktemp -d "$TMP_ROOT/f30-budgets.XXXXXX")"
  f30_plan "$repo" 'budgets: [{ name: gpu-hours, limit: 8, unit: h }]' ''
  out="$(f30_validate "$repo")" || fail "a plan missing only its Budgets section failed: $out"
  printf '%s' "$out" | grep -Fq 'plan has budgets but no "## Budgets" section' || fail "no warning for the missing Budgets section: $out"
}

run_test f30_test_cache_paths_stay_in_the_repo
run_test f30_test_budgets_need_a_section
