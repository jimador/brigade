# The execute workflow gates every cooked attempt with brigade-scope and brigade-scope --tests
# before inspection, and judges the exit lines in code rather than through a model.
test_scope_gate_suites() {
  node --test "$ROOT/test/scripts/scope-tests.test.mjs" >/dev/null 2>&1 \
    || fail "brigade-scope --tests suite failed"
  node --test "$ROOT/test/scripts/execute-scope-gate.test.mjs" >/dev/null 2>&1 \
    || fail "execute workflow scope gate suite failed"
}

# The plan accepts drops_tests: true|false and the scope-fail attempt cause, and rejects other
# drops_tests values.
test_scope_gate_plan_keys() {
  local dish="$TMP_ROOT/scope-gate/.brigade/dishes/sg" out
  mkdir -p "$dish"
  printf '%s\n' '---' 'doc: plan' 'schema: 1' 'dish: sg' 'delivery_branch: main' 'items:' \
    '  - { slug: a, status: todo, depends_on: [], heavy: false, drops_tests: true, files: [src/a.js],' \
    '      attempts: [{ model: m, trigger: initial, result: failed, cause: scope-fail }] }' \
    '---' '' '## Dish' '' 'Fixture.' >"$dish/PLAN.md"
  out="$(CLAUDE_PROJECT_DIR="$TMP_ROOT/scope-gate" "$ROOT/scripts/brigade-validate" "$dish/PLAN.md" 2>&1)" || true
  printf '%s' "$out" | grep -qE 'drops_tests|scope-fail' && fail "validator rejected drops_tests or scope-fail: $out"
  sed -i.bak 's/drops_tests: true/drops_tests: maybe/' "$dish/PLAN.md"
  out="$(CLAUDE_PROJECT_DIR="$TMP_ROOT/scope-gate" "$ROOT/scripts/brigade-validate" "$dish/PLAN.md" 2>&1)" || true
  printf '%s' "$out" | grep -q 'item a drops_tests must be true or false, got: maybe' \
    || fail "validator accepted drops_tests: maybe: $out"
}

run_test test_scope_gate_suites
run_test test_scope_gate_plan_keys
