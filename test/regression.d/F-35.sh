# Pins for brigade-job, the background job launcher: launch returns at once in its own process
# group, every end state reads right (done, dead, stalled, timed-out), kill refuses anything that
# is not our wrapper, and launch leaves exactly one processes.jsonl line and nothing else behind.

# A scratch git repo with an acme dish and an empty runs folder. Prints its real path.
jobpin_repo() {
  repo="$(mktemp -d "$TMP_ROOT/job-$1.XXXXXX")"
  mkdir -p "$repo/.brigade/dishes/acme/runs"
  git -C "$repo" init -q
  (cd "$repo" && pwd -P)
}

# Run brigade-job from inside the scratch repo $1.
jobpin_job() {
  repo="$1"
  shift
  (cd "$repo" && "$ROOT/scripts/brigade-job" "$@")
}

# One field of a JSON object, printed plainly (empty for null).
jobpin_field() {
  node -e '
    const o = JSON.parse(process.argv[1])
    const v = o[process.argv[2]]
    console.log(v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v))
  ' "$1" "$2"
}

jobpin_now_ms() {
  node -p 'Date.now()'
}

# Poll status of run $2 in repo $1 until its state is $3, for up to $4 tenths of a second.
# Prints the last status JSON.
jobpin_wait_state() {
  tries=0
  while :; do
    st="$(jobpin_job "$1" status "$2")"
    [ "$(jobpin_field "$st" state)" = "$3" ] && break
    tries=$((tries + 1))
    [ "$tries" -ge "$4" ] && break
    sleep 0.1
  done
  printf '%s\n' "$st"
}

test_job_launch_returns_at_once_in_its_own_group() {
  repo="$(jobpin_repo fast)"
  run=.brigade/dishes/acme/runs/fast
  t0="$(jobpin_now_ms)"
  out="$(jobpin_job "$repo" launch "$run" -- sleep 30)" || fail "launch failed: $out"
  t1="$(jobpin_now_ms)"
  [ $((t1 - t0)) -lt 2000 ] || fail "launch took $((t1 - t0)) ms; it should return at once"
  pid="$(jobpin_field "$out" pid)"
  [ "$(jobpin_field "$out" already)" = false ] || fail "a first launch said already: $out"
  [ "$(jobpin_field "$out" run_dir)" = "$repo/$run" ] || fail "launch reported the wrong run_dir: $out"
  wrapper_pgid="$(ps -o pgid= -p "$pid" | tr -d ' ')"
  shell_pgid="$(ps -o pgid= -p $$ | tr -d ' ')"
  [ "$wrapper_pgid" = "$pid" ] || fail "the wrapper should lead its own process group (pgid $wrapper_pgid, pid $pid)"
  [ "$wrapper_pgid" != "$shell_pgid" ] || fail "the wrapper shares the launcher's process group"
  again="$(jobpin_job "$repo" launch "$run" -- sleep 30)" || fail "a retried launch failed: $again"
  [ "$(jobpin_field "$again" already)" = true ] || fail "a retried launch started the job again: $again"
  [ "$(jobpin_field "$again" pid)" = "$pid" ] || fail "a retried launch reported another pid: $again"
  jobpin_job "$repo" kill "$run" >/dev/null || fail "could not stop the fast-launch job"
}

test_job_short_command_ends_done_with_its_code() {
  repo="$(jobpin_repo done)"
  run=.brigade/dishes/acme/runs/three
  jobpin_job "$repo" launch "$run" -- node -e 'process.exit(3)' >/dev/null || fail "launch failed"
  st="$(jobpin_wait_state "$repo" "$run" done 50)"
  [ "$(jobpin_field "$st" state)" = done ] || fail "a finished job should be done: $st"
  [ "$(jobpin_field "$st" exit_code)" = 3 ] || fail "done should carry the job's exit code 3: $st"
  [ "$(cat "$repo/$run/exit")" = 3 ] || fail "the exit file should hold 3"
}

test_job_killed_wrapper_reads_dead_and_kill_stops_the_orphans() {
  repo="$(jobpin_repo dead)"
  run=.brigade/dishes/acme/runs/orphan
  out="$(jobpin_job "$repo" launch "$run" -- sleep 30)" || fail "launch failed: $out"
  pid="$(jobpin_field "$out" pid)"
  jobpin_wait_state "$repo" "$run" running 30 >/dev/null
  tries=0
  while [ ! -s "$repo/$run/child_pid" ] && [ "$tries" -lt 30 ]; do sleep 0.1; tries=$((tries + 1)); done
  child="$(cat "$repo/$run/child_pid")"
  kill -KILL "$pid"
  sleep 0.3
  st="$(jobpin_job "$repo" status "$run")"
  [ "$(jobpin_field "$st" state)" = dead ] || fail "a job whose wrapper was killed should be dead: $st"
  [ "$(jobpin_field "$st" live_child)" = true ] || fail "the orphaned sleep should count as a live child: $st"
  k="$(jobpin_job "$repo" kill "$run")" || fail "kill of the orphan group failed: $k"
  [ "$(jobpin_field "$k" killed)" = true ] || fail "kill should report killed: $k"
  sleep 0.2
  if kill -0 "$child" 2>/dev/null; then
    kill -KILL "$child" 2>/dev/null || true
    fail "brigade-job kill left the orphaned job running"
  fi
  [ "$(cat "$repo/$run/exit")" = killed ] || fail "kill should record exit killed"
}

test_job_old_heartbeat_reads_stalled() {
  repo="$(jobpin_repo stalled)"
  run=.brigade/dishes/acme/runs/quiet
  jobpin_job "$repo" launch "$run" --heartbeat-sec 600 -- sleep 30 >/dev/null || fail "launch failed"
  tries=0
  while [ ! -f "$repo/$run/heartbeat" ] && [ "$tries" -lt 30 ]; do sleep 0.1; tries=$((tries + 1)); done
  touch -t 200001010000 "$repo/$run/heartbeat"
  st="$(jobpin_job "$repo" status "$run" --stale-sec 5)"
  [ "$(jobpin_field "$st" state)" = stalled ] || fail "an old heartbeat should read stalled: $st"
  [ "$(jobpin_field "$st" stale_sec)" = 5 ] || fail "status should echo --stale-sec: $st"
  jobpin_job "$repo" kill "$run" >/dev/null || fail "could not stop the stalled job"
}

test_job_max_wall_times_out() {
  repo="$(jobpin_repo wall)"
  run=.brigade/dishes/acme/runs/slow
  jobpin_job "$repo" launch "$run" --max-wall 1 -- sleep 30 >/dev/null || fail "launch failed"
  st="$(jobpin_wait_state "$repo" "$run" timed-out 60)"
  [ "$(jobpin_field "$st" state)" = timed-out ] || fail "a job past --max-wall should be timed-out: $st"
  sleep 0.3
  st="$(jobpin_job "$repo" status "$run")"
  [ "$(jobpin_field "$st" live_child)" = false ] || fail "a timed-out job should leave nothing running: $st"
}

test_job_kill_refuses_what_is_not_ours() {
  repo="$(jobpin_repo refuse)"
  code=0
  out="$(jobpin_job "$repo" kill .brigade/dishes/acme/elsewhere/r1 2>&1)" || code=$?
  [ "$code" = 2 ] || fail "kill outside runs/ should exit 2, got $code: $out"
  code=0
  out="$(jobpin_job "$repo" kill "$TMP_ROOT" 2>&1)" || code=$?
  [ "$code" = 2 ] || fail "kill outside the repo should exit 2, got $code: $out"

  mkdir -p "$repo/.brigade/dishes/acme/runs/shell"
  printf '%s\n' "$$" >"$repo/.brigade/dishes/acme/runs/shell/pid"
  code=0
  out="$(jobpin_job "$repo" kill .brigade/dishes/acme/runs/shell)" || code=$?
  [ "$code" = 3 ] || fail "kill of a pid file naming the test shell should exit 3, got $code: $out"
  kill -0 $$ || fail "the test shell was signalled"

  sleep 30 &
  bystander=$!
  mkdir -p "$repo/.brigade/dishes/acme/runs/reused"
  printf '%s\n' "$bystander" >"$repo/.brigade/dishes/acme/runs/reused/pid"
  code=0
  out="$(jobpin_job "$repo" kill .brigade/dishes/acme/runs/reused)" || code=$?
  survived=no
  kill -0 "$bystander" 2>/dev/null && survived=yes
  kill "$bystander" 2>/dev/null || true
  wait "$bystander" 2>/dev/null || true
  [ "$code" = 3 ] || fail "kill of a reused pid should exit 3, got $code: $out"
  [ "$(jobpin_field "$out" refused)" = command-mismatch ] || fail "a reused pid should be refused as command-mismatch: $out"
  [ "$survived" = yes ] || fail "brigade-job kill signalled an unrelated sleep"
}

test_job_launch_writes_one_line_and_nothing_else() {
  repo="$(jobpin_repo footprint)"
  run=.brigade/dishes/acme/runs/tidy
  jsonl="$repo/.brigade/dishes/acme/processes.jsonl"
  touch "$repo/.brigade/dishes/acme/PLAN.md"
  before="$(cd "$repo" && find .brigade | grep -v '^\.brigade/dishes/acme/runs/tidy' | grep -v 'processes\.jsonl$' | sort)"
  out="$(jobpin_job "$repo" launch "$run" --resource gpu -- node -e 'process.exit(0)')" || fail "launch failed: $out"
  jobpin_wait_state "$repo" "$run" done 50 >/dev/null
  after="$(cd "$repo" && find .brigade | grep -v '^\.brigade/dishes/acme/runs/tidy' | grep -v 'processes\.jsonl$' | sort)"
  [ "$before" = "$after" ] || fail "launch created files outside the run folder: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") || true)"
  [ "$(wc -l <"$jsonl" | tr -d ' ')" = 1 ] || fail "launch should append exactly one processes.jsonl line"
  line="$(cat "$jsonl")"
  [ "$(jobpin_field "$line" run_dir)" = "$repo/$run" ] || fail "processes.jsonl run_dir is wrong: $line"
  [ "$(jobpin_field "$line" pid)" = "$(jobpin_field "$out" pid)" ] || fail "processes.jsonl pid is wrong: $line"
  [ "$(jobpin_field "$line" dish)" = acme ] || fail "processes.jsonl dish is wrong: $line"
  [ -n "$(jobpin_field "$line" started)" ] || fail "processes.jsonl has no started: $line"
  sha="$(node -e 'console.log(require("crypto").createHash("sha256").update(JSON.stringify(["node","-e","process.exit(0)"])).digest("hex"))')"
  [ "$(jobpin_field "$line" cmd_sha256)" = "$sha" ] || fail "processes.jsonl cmd_sha256 is not the sha256 of the argv JSON: $line"
  [ "$(jobpin_field "$line" resources)" = '["gpu"]' ] || fail "processes.jsonl should list the resource: $line"
  jobpin_job "$repo" launch "$run" -- node -e 'process.exit(0)' >/dev/null
  [ "$(wc -l <"$jsonl" | tr -d ' ')" = 1 ] || fail "a retried launch appended another processes.jsonl line"
}

run_test test_job_launch_returns_at_once_in_its_own_group
run_test test_job_short_command_ends_done_with_its_code
run_test test_job_killed_wrapper_reads_dead_and_kill_stops_the_orphans
run_test test_job_old_heartbeat_reads_stalled
run_test test_job_max_wall_times_out
run_test test_job_kill_refuses_what_is_not_ours
run_test test_job_launch_writes_one_line_and_nothing_else
