# brigade-scope --report checks a cook report's stored artifacts against its item's outputs.
test_f33_scope_artifacts_suite() {
  node --test "$ROOT/test/scripts/scope-artifacts.test.mjs" >/dev/null 2>&1 \
    || fail "brigade-scope artifact check tests failed"
}

# An exact output and a folder output pass, a name outside them exits 1, a report for another
# item exits 2, and a missing report exits 2.
test_f33_scope_artifacts_exits() {
  local dish="$TMP_ROOT/f33/dishes/render" out code
  mkdir -p "$dish/reports"
  printf '%s\n' '---' 'doc: plan' 'schema: 1' 'dish: render' 'delivery_branch: main' 'items:' \
    '  - { slug: clip, status: ready, files: [src/clip.js], outputs: [out/a.mp4, out/frames/] }' '---' >"$dish/PLAN.md"
  printf '%s\n' '---' 'doc: report' 'item: clip' 'artifacts:' \
    '  - { id: 0123456789abcdef, name: out/a.mp4, class: final }' \
    '  - { id: fedcba9876543210, name: out/frames/0001.png, class: final }' '---' >"$dish/reports/ok.md"
  printf '%s\n' '---' 'doc: report' 'item: clip' 'artifacts:' \
    '  - { id: aaaaaaaaaaaaaaaa, name: out/b.mp4, class: final }' '---' >"$dish/reports/stray.md"
  printf '%s\n' '---' 'doc: report' 'item: other' 'artifacts: []' '---' >"$dish/reports/other.md"

  out="$("$ROOT/scripts/brigade-scope" --report "$dish/reports/ok.md" --item clip)" \
    || fail "brigade-scope --report: clean report did not exit 0"
  [ "$out" = "artifacts OK: 2 stored artifacts within clip" ] || fail "brigade-scope --report: unexpected clean output: $out"

  code=0
  out="$("$ROOT/scripts/brigade-scope" --report "$dish/reports/stray.md" --item clip)" || code=$?
  [ "$code" = 1 ] || fail "brigade-scope --report: outside artifact exited $code, expected 1"
  [ "$out" = "artifact outside outputs: out/b.mp4 (aaaaaaaaaaaaaaaa)" ] || fail "brigade-scope --report: unexpected flag line: $out"

  code=0
  "$ROOT/scripts/brigade-scope" --report "$dish/reports/other.md" --item clip >/dev/null 2>&1 || code=$?
  [ "$code" = 2 ] || fail "brigade-scope --report: item mismatch exited $code, expected 2"

  code=0
  "$ROOT/scripts/brigade-scope" --report "$dish/reports/missing.md" --item clip >/dev/null 2>&1 || code=$?
  [ "$code" = 2 ] || fail "brigade-scope --report: missing report exited $code, expected 2"
}

# Without --report the change-scope check is untouched.
test_f33_scope_without_report_unchanged() {
  node --test "$ROOT/test/scripts/brigade-scope.test.mjs" >/dev/null 2>&1 \
    || fail "brigade-scope tests failed without --report"
}

run_test test_f33_scope_artifacts_suite
run_test test_f33_scope_artifacts_exits
run_test test_f33_scope_without_report_unchanged
