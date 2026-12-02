# Pins for the regression runner itself: pin files are sourced, notes are not, the gate
# syntax-checks scripts by glob, and the real-data helper catches what it should.

# The number of tests the runner called on the commit before pin files existed.
REGRESSION_BASE_TEST_COUNT=86

regd_copy_runner() {
  # A bare copy of the runner with its own pin folder, run with only the pin files.
  copy="$1"
  mkdir -p "$copy/test/regression.d"
  cp "$ROOT/test/regression.sh" "$copy/test/regression.sh"
  # The runner clears the session's plugin settings through this file before anything else.
  cp "$ROOT/test/hermetic.sh" "$copy/test/hermetic.sh"
}

test_regd_failing_pin_fails_the_run() {
  copy="$(mktemp -d "$TMP_ROOT/regd.XXXXXX")"
  cp -R "$ROOT/test" "$copy/test"
  rm -f "$copy/test/regression.d/"*.sh
  cat >"$copy/test/regression.d/zz-fails.sh" <<'EOF'
regd_dropped_in_fails() { fail "dropped-in pin failed"; }
run_test regd_dropped_in_fails
EOF
  if BRIGADE_REGRESSION_ONLY_D=1 "$copy/test/regression.sh" >"$copy/out.log" 2>&1; then
    fail "a failing pin file did not fail test/regression.sh"
  fi
  grep -Fq "dropped-in pin failed" "$copy/out.log" || fail "the failing pin's message was missing"
}

test_regd_readme_is_not_sourced() {
  copy="$(mktemp -d "$TMP_ROOT/regd.XXXXXX")"
  regd_copy_runner "$copy"
  printf '%s\n' 'fail "README was sourced"' >"$copy/test/regression.d/README.md"
  printf '%s\n' 'fail "a .txt note was sourced"' >"$copy/test/regression.d/notes.txt"
  cat >"$copy/test/regression.d/a.sh" <<'EOF'
regd_a() { echo "ran a" >>"$TMP_ROOT/order"; }
run_test regd_a
EOF
  cat >"$copy/test/regression.d/b.sh" <<'EOF'
regd_b() { echo "ran b" >>"$TMP_ROOT/order"; cat "$TMP_ROOT/order"; }
run_test regd_b
EOF
  BRIGADE_REGRESSION_ONLY_D=1 "$copy/test/regression.sh" >"$copy/out.log" 2>&1 ||
    { cat "$copy/out.log" >&2; fail "the runner sourced a non-.sh file"; }
  [ "$(grep '^ran ' "$copy/out.log" | tr '\n' ' ')" = "ran a ran b " ] ||
    fail "pin files did not run in sorted order"
  grep -Fq "(2 tests)" "$copy/out.log" || fail "the summary did not count pin-file tests"
}

test_regd_gate_checks_scripts_by_glob() {
  for f in "$ROOT/test/gate.sh" "$ROOT/CONTRIBUTING.md"; do
    if grep -Eq '^node --check scripts/brigade-' "$f"; then
      fail "$f still lists scripts one by one for node --check"
    fi
    grep -Fq 'for f in scripts/* stations/*/checks/* stations/*/corrections/*; do' "$f" ||
      fail "$f does not glob scripts and station checks for node --check"
    grep -Fq 'head -1 "$f" | grep -q node || continue' "$f" ||
      fail "$f does not skip files whose first line is not node"
  done
  # Run the gate's loop over a fake tree: a bash script with JS-invalid text is skipped,
  # a node script with a syntax error is caught.
  tree="$(mktemp -d "$TMP_ROOT/regd-gate.XXXXXX")"
  mkdir -p "$tree/scripts/lib" "$tree/stations/demo/checks" "$tree/stations/demo/corrections"
  printf '#!/usr/bin/env bash\nif [ x ]; then echo; fi\n' >"$tree/scripts/a-bash-tool"
  printf '#!/usr/bin/env node\nconsole.log(1)\n' >"$tree/scripts/good"
  printf '#!/usr/bin/env node\nconsole.log(1)\n' >"$tree/stations/demo/corrections/fix"
  loop="$(grep -A4 -F 'for f in scripts/* stations/*/checks/*' "$ROOT/test/gate.sh" | sed -n '1,5p')"
  (cd "$tree" && bash -c "$loop") || fail "the gate's node --check loop failed on valid files"
  printf '#!/usr/bin/env node\nconsole.log(\n' >"$tree/stations/demo/checks/broken"
  if (cd "$tree" && bash -c "$loop") 2>/dev/null; then
    fail "the gate's node --check loop missed a broken station check"
  fi
}

test_regd_no_real_data_helper() {
  dir="$(mktemp -d "$TMP_ROOT/regd-data.XXXXXX")"
  printf 'nothing to see\n' >"$dir/clean.txt"
  (assert_no_real_data "$dir") 2>/dev/null || fail "assert_no_real_data failed a clean folder"
  for bad in '/Users/alex/x' '/home/alex/x' 'alex@acme.test' 'IMG_1234.mov'; do
    printf '%s\n' "$bad" >"$dir/bad.txt"
    if (assert_no_real_data "$dir") 2>/dev/null; then
      fail "assert_no_real_data missed: $bad"
    fi
  done
  printf 'secret-codename\n' >"$dir/bad.txt"
  (assert_no_real_data "$dir") 2>/dev/null || fail "assert_no_real_data failed without a tokens file"
  tokens="$(mktemp "$TMP_ROOT/regd-tokens.XXXXXX")"
  printf 'secret-code[a-z]+\n' >"$tokens"
  if (BRIGADE_FORBIDDEN_TOKENS_FILE="$tokens" assert_no_real_data "$dir") 2>/dev/null; then
    fail "assert_no_real_data ignored BRIGADE_FORBIDDEN_TOKENS_FILE"
  fi
}

test_regd_count_not_lower_than_base() {
  # This file is sourced after the built-in list, so the count already holds all of it.
  if [ "${BRIGADE_REGRESSION_ONLY_D:-0}" = 1 ]; then return 0; fi
  echo "regression tests: base $REGRESSION_BASE_TEST_COUNT, this run so far $REGRESSION_TESTS_RUN"
  [ "$REGRESSION_TESTS_RUN" -ge "$REGRESSION_BASE_TEST_COUNT" ] ||
    fail "fewer tests ran ($REGRESSION_TESTS_RUN) than on the base commit ($REGRESSION_BASE_TEST_COUNT)"
}

run_test test_regd_failing_pin_fails_the_run
run_test test_regd_readme_is_not_sourced
run_test test_regd_gate_checks_scripts_by_glob
run_test test_regd_no_real_data_helper
run_test test_regd_count_not_lower_than_base
