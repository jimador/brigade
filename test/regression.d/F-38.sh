# Pins for execute launching proxy jobs and resuming them: the resume arg, the running status
# that is non-terminal for the validator and the board, and the handoff rule in EXECUTE.md.
# The behaviour is covered by test/scripts/execute-proxy-resume.test.mjs.

exec38_test_resume_arg() {
  grep -q "resume: 'string\[\]'" "$ROOT/workflows/config.js" || fail "ARGS_EXECUTE does not take resume"
  grep -q 'async function runProxyItem(' "$ROOT/workflows/src/brigade-execute.js" || fail "execute lost runProxyItem"
  grep -q 'if (isProxyItem(item)) return runProxyItem(item)' "$ROOT/workflows/brigade-execute.js" || fail "generated execute does not route job items to the proxy"
}

exec38_test_running_is_not_terminal() {
  grep -q "'running'" "$ROOT/scripts/brigade-validate" || fail "brigade-validate does not know the running status"
  grep -q "case 'running': return lane('cooking'" "$ROOT/hooks/board/lib/work.mjs" || fail "the board puts running items in no live lane"
}

exec38_test_execute_md() {
  local f="$ROOT/skills/brigade/EXECUTE.md"
  grep -q '^## Jobs run by a proxy$' "$f" || fail "EXECUTE.md has no Jobs run by a proxy section"
  grep -q 'A dish cannot enter handoff while any item is `running`' "$f" || fail "EXECUTE.md does not hold handoff while a job runs"
  grep -q 'resume: \[<run-dir>\]' "$f" || fail "EXECUTE.md does not say to re-invoke execute with resume"
  grep -q 'brigade-job status <run-dir>' "$f" || fail "EXECUTE.md does not name brigade-job status as a resume trigger"
  for state in dead stalled timed-out; do grep -q '`'"$state"'`' "$f" || fail "EXECUTE.md does not document the $state failure state"; done
}

run_test exec38_test_resume_arg
run_test exec38_test_running_is_not_terminal
run_test exec38_test_execute_md
