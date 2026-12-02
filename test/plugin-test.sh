#!/usr/bin/env bash
# Runs `claude plugin test .` for the gate. The kit gives every test a fixed 5-second limit, and a
# machine running several gates and evals at once can push a test that takes half a second on a
# quiet machine past it. So when the run fails, every failure is that limit, and the machine is
# busier than it has cores, it waits a little and runs the tests once more, saying so. Any other
# failure, or a timeout on a quiet machine, fails at once: that is real slowness.
set -u
cd "$(dirname "$0")/.."

out="$(mktemp "${TMPDIR:-/tmp}/brigade-plugin-test.XXXXXX")"
trap 'rm -f "$out"' EXIT

claude plugin test . >"$out" 2>&1
status=$?
cat "$out"
[ "$status" -eq 0 ] && exit 0

failures="$(grep -c '^(fail)' "$out" || true)"
timeouts="$(grep -A1 '^(fail)' "$out" | grep -c 'timed out after 5000 ms' || true)"
# Busy means the load factor from test/timing.mjs is over 1, the same reading the node timing tests use.
busy="$(node --input-type=module -e "import { timeScale } from './test/timing.mjs'; process.stdout.write(timeScale() > 1 ? 'yes' : 'no')")"
if [ "${failures:-0}" -gt 0 ] && [ "$failures" = "$timeouts" ] && [ "$busy" = yes ]; then
  echo "plugin tests: $failures hit the kit's 5-second limit on a busy machine ($(uptime | sed 's/.*load/load/')); running them once more"
  sleep "${BRIGADE_PLUGIN_TEST_RETRY_WAIT:-20}"
  claude plugin test .
  exit $?
fi
exit "$status"
