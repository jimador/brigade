# The job-watch monitor stands down when the hooks module already watches jobs and notifies on
# its own (it sets BRIGADE_JOB_WATCHER=module), so a finished job is never announced twice.

test_job_watch_stands_down_for_the_module() {
  jw_root="$TMP_ROOT/job-watch-once"
  mkdir -p "$jw_root/scripts"
  printf '#!/bin/sh\necho "$@" > "%s/ran"\n' "$jw_root" >"$jw_root/scripts/brigade-job"
  chmod +x "$jw_root/scripts/brigade-job"
  jw_cmd="$(python3 -c 'import json,sys; print({e["name"]: e for e in json.load(open(sys.argv[1]))}["job-watch"]["command"])' "$ROOT/monitors/monitors.json")"

  env BRIGADE_JOB_WATCHER=module CLAUDE_PLUGIN_ROOT="$jw_root" sh -c "$jw_cmd" ||
    fail "the job-watch command failed while the module watches jobs"
  [ ! -e "$jw_root/ran" ] || fail "the job-watch monitor ran beside the module's watcher"

  env -u BRIGADE_JOB_WATCHER CLAUDE_PLUGIN_ROOT="$jw_root" sh -c "$jw_cmd" ||
    fail "the job-watch command failed with no module watcher"
  [ "$(cat "$jw_root/ran" 2>/dev/null)" = "watch --all" ] || fail "the job-watch monitor did not run brigade-job watch --all on its own"
}

run_test test_job_watch_stands_down_for_the_module
