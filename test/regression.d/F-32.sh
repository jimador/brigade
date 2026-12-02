# Pins for stored artifacts on cook reports: the validator reads a report's artifacts list with
# the store's own parser and class list, and a report that stored its outputs may drop branch.
# The behaviour is covered by test/scripts/validate-report-artifacts.test.mjs.

f32_report() {
  # $1 = output file, $2 = "branch" to include a branch line, rest = extra frontmatter lines
  local out="$1" with_branch="$2"
  shift 2
  {
    printf '%s\n' '---' 'doc: report' 'schema: 1' 'dish: local-1' 'item: widget' 'role: cook' \
      'model: claude-sonnet-5' 'created: 2026-07-04T03:10:00Z' 'status: done' 'attempt: 1'
    if [ "$with_branch" = branch ]; then printf '%s\n' 'branch: wip/local-1/widget'; fi
    printf '%s\n' 'files_changed: []' 'commands: []'
    if [ "$#" -gt 0 ]; then printf '%s\n' "$@"; fi
    printf '%s\n' '---' '## Summary' 'Made the widget.' '' '## Evidence' 'ok 1 - widget' ''
  } >"$out"
}

f32_validate() {
  # Prints the validator output and its exit code on the last line, never failing the shell.
  local out status
  set +e
  out="$(node "$ROOT/scripts/brigade-validate" "$1" 2>&1)"
  status=$?
  set -e
  printf '%s\nexit=%s\n' "$out" "$status"
}

f32_sha="$(printf 'a%.0s' $(seq 1 64))"
f32_good="artifacts: [{ id: 0123456789abcdef, name: docs/widget.md, sha256: $f32_sha, class: final }]"

f32_test_classes_come_from_the_store() {
  local dir imported listed
  # The validator loads the store module and reads its class list and parser, never its own copy.
  grep -Fq "import('./lib/store.mjs')" "$ROOT/scripts/brigade-validate" || fail "brigade-validate does not import ./lib/store.mjs"
  grep -Fq 'store.CLASSES' "$ROOT/scripts/brigade-validate" || fail "brigade-validate does not use the store's CLASSES"
  grep -Fq 'store.parseReportArtifacts(' "$ROOT/scripts/brigade-validate" || fail "brigade-validate does not use the store's parseReportArtifacts"
  if grep -Eq "'intermediate'|\"intermediate\"" "$ROOT/scripts/brigade-validate"; then fail "brigade-validate keeps its own class list"; fi
  dir="$TMP_ROOT/f32-classes"
  mkdir -p "$dir"
  imported="$dir/imported.txt"
  listed="$dir/listed.txt"
  node --input-type=module -e "import { CLASSES } from '$ROOT/scripts/lib/store.mjs'; console.log(CLASSES.join('\n'))" >"$imported"
  "$ROOT/scripts/brigade-store" classes >"$listed"
  diff "$imported" "$listed" >/dev/null || fail "store CLASSES differ from brigade-store classes: $(diff "$imported" "$listed")"
}

f32_test_artifacts_without_branch_pass() {
  local file="$TMP_ROOT/f32-ok.md" out
  f32_report "$file" nobranch "$f32_good"
  out="$(f32_validate "$file")"
  case "$out" in *exit=0) ;; *) fail "report with artifacts and no branch failed: $out" ;; esac
}

f32_test_code_report_needs_branch() {
  local file="$TMP_ROOT/f32-nobranch.md" out
  f32_report "$file" nobranch
  out="$(f32_validate "$file")"
  case "$out" in *exit=1) ;; *) fail "code report without branch passed: $out" ;; esac
  printf '%s' "$out" | grep -q 'missing report key: branch' || fail "missing branch not reported: $out"
}

f32_test_bad_entries_rejected() {
  local file="$TMP_ROOT/f32-bad.md" out
  f32_report "$file" nobranch "artifacts: [{ id: 0123456789abcdef, name: docs/widget.md, sha256: ABC123, class: final }]"
  out="$(f32_validate "$file")"
  case "$out" in *exit=1) ;; *) fail "malformed sha256 passed: $out" ;; esac
  printf '%s' "$out" | grep -q 'invalid sha256' || fail "malformed sha256 not reported: $out"
  f32_report "$file" nobranch "artifacts: [{ id: 0123456789abcdef, name: docs/widget.md, sha256: $f32_sha, class: scratch }]"
  out="$(f32_validate "$file")"
  case "$out" in *exit=1) ;; *) fail "unknown class passed: $out" ;; esac
  printf '%s' "$out" | grep -q 'unknown class: scratch' || fail "unknown class not reported: $out"
}

f32_test_plain_report_still_valid() {
  local file="$TMP_ROOT/f32-plain.md" out
  f32_report "$file" branch
  out="$(f32_validate "$file")"
  case "$out" in *exit=0) ;; *) fail "a plain cook report no longer validates: $out" ;; esac
}

run_test f32_test_classes_come_from_the_store
run_test f32_test_artifacts_without_branch_pass
run_test f32_test_code_report_needs_branch
run_test f32_test_bad_entries_rejected
run_test f32_test_plain_report_still_valid
