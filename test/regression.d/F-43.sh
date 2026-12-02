# Pins for the job watch: 'brigade-job watch --all --once' reads hand-written run folders into
# one line each with the right state, and the plugin monitor runs the watch on brigade invoke
# next to the coordination watch.

test_job_watch_once_reads_fixture_runs() {
  repo="$(mktemp -d "$TMP_ROOT/job-watch.XXXXXX")"
  git -C "$repo" init -q
  runs="$repo/.brigade/dishes/acme/runs"
  mkdir -p "$runs/finished" "$runs/slow" "$runs/gone"
  for r in finished slow gone; do
    printf '{"argv":["true"],"heartbeat_sec":15,"max_wall_sec":null,"dish":"acme"}\n' >"$runs/$r/job.json"
  done
  printf '0\n' >"$runs/finished/exit"
  printf 'timed-out\n' >"$runs/slow/exit"
  sh -c 'exit 0' &
  gone_pid=$!
  wait "$gone_pid" || true
  printf '%s\n' "$gone_pid" >"$runs/gone/pid"
  # A run folder with neither job.json nor pid is not a job and stays out of the report.
  mkdir -p "$runs/empty"

  out="$(cd "$repo" && "$ROOT/scripts/brigade-job" watch --all --once)" || fail "watch --once failed: $out"
  [ "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" = 3 ] || fail "watch --once should print one line per run: $out"
  printf '%s\n' "$out" | grep -Fxq 'brigade-job: acme/finished new -> done (exit 0); resume it with brigade-execute resume' ||
    fail "watch did not report the finished run as done: $out"
  printf '%s\n' "$out" | grep -Fxq 'brigade-job: acme/slow new -> timed-out; resume it with brigade-execute resume' ||
    fail "watch did not report the slow run as timed-out: $out"
  printf '%s\n' "$out" | grep -Fxq 'brigade-job: acme/gone new -> dead; resume it with brigade-execute resume' ||
    fail "watch did not report the run with a missing pid as dead: $out"
}

test_job_watch_monitor_entry() {
  python3 - "$ROOT/monitors/monitors.json" <<'PY' || fail "monitors.json lacks the job watch or changed the coord watch"
import json
import sys

entries = json.load(open(sys.argv[1]))
by_name = {e["name"]: e for e in entries}
job = by_name.get("job-watch")
if not job:
    raise SystemExit("no job-watch entry")
if not job["command"].endswith("scripts/brigade-job watch --all"):
    raise SystemExit("job-watch command is " + job["command"])
if job.get("when") != "on-skill-invoke:brigade" or not job.get("description"):
    raise SystemExit("job-watch needs a description and when on-skill-invoke:brigade")
coord = {
    "name": "coord-watch",
    "command": "\"${CLAUDE_PLUGIN_ROOT}\"/scripts/brigade-coord watch --runtime claude",
    "description": "Cross-runtime brigade changes: Codex lease moves and artifacts landing in dishes this session doesn't hold",
    "when": "on-skill-invoke:brigade",
}
if by_name.get("coord-watch") != coord:
    raise SystemExit("coord-watch changed")
PY
}

run_test test_job_watch_once_reads_fixture_runs
run_test test_job_watch_monitor_entry
