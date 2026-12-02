# Pins for the busser's job cleanup: stopping a finished dish's leftover jobs, freeing leases its
# dead runs held, and listing the terminal tabs it opened. The behaviour is covered in detail by
# test/scripts/busser-jobs.test.mjs; these pin the safety rules a later edit could quietly drop.

f49_test_busser_never_signals_a_pid() {
  local src="$ROOT/scripts/brigade-busser"
  if grep -Fq 'process.kill' "$src"; then fail "brigade-busser signals a pid itself; jobs stop only through brigade-job kill"; fi
  grep -Fq "[JOB_BIN, 'kill', row.path]" "$src" || fail "brigade-busser no longer stops jobs through brigade-job kill"
  grep -Fq "'res-break', '--dead', row.name, row.path" "$src" || fail "brigade-busser no longer frees leases through res-break --dead"
  if grep -Eq "'rex'|\"rex\"" "$src"; then fail "brigade-busser runs rex; tabs are listed, never closed"; fi
}

# A throwaway repo with two finished dishes and a private copy of the scripts folder, with
# brigade-coord swapped for a stub that writes down its arguments.
f49_fixture() {
  local base="$1" slug
  mkdir -p "$base/repo" "$base/home" "$base/plugin"
  git -C "$base/repo" init -q -b main
  git -C "$base/repo" -c user.email=alex@example.com -c user.name=alex -c commit.gpgsign=false commit -q --allow-empty -m init
  printf '.brigade/\n' >> "$base/repo/.git/info/exclude"
  cp -R "$ROOT/scripts" "$base/plugin/scripts"
  cat > "$base/plugin/scripts/brigade-coord" <<'STUB'
#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
fs.appendFileSync(path.join(here, 'coord-calls.jsonl'), JSON.stringify(process.argv.slice(2)) + '\n')
STUB
  for slug in acme-login acme-other; do
    mkdir -p "$base/repo/.brigade/dishes/$slug/reports" "$base/repo/.brigade/dishes/$slug/runs"
    printf -- '---\ndoc: plan\nschema: 1\ndish: %s\nticket: t1\nsource: local\ndelivery_branch: feat/%s\nitems: []\n---\n' "$slug" "$slug" \
      > "$base/repo/.brigade/dishes/$slug/PLAN.md"
    printf 'accepted\n' > "$base/repo/.brigade/dishes/$slug/reports/acceptance-verdict.md"
  done
}

# A hand-written run folder listed in its dish's registry: f49_run <base> <slug> <id> <pid> <exit|-> <resource>
f49_run() {
  local base="$1" slug="$2" id="$3" pid="$4" exit="$5" res="$6" dir
  dir="$base/repo/.brigade/dishes/$slug/runs/$id"
  mkdir -p "$dir"
  dir="$(cd "$dir" && pwd -P)"
  printf '{"argv":["sh","-c","true"],"cwd":"%s","cmd_sha256":"%s","max_wall_sec":1,"heartbeat_sec":10,"launched":"2026-07-04T03:10:00Z","dish":"%s","resources":["%s"]}\n' \
    "$base/repo" "0000000000000000000000000000000000000000000000000000000000000000" "$slug" "$res" > "$dir/job.json"
  printf '%s\n' "$pid" > "$dir/pid"
  printf '2026-07-04T03:10:00Z\n' > "$dir/started"
  printf '2026-07-04T03:10:00Z\n' > "$dir/heartbeat"
  [ "$exit" = - ] || printf '%s\n' "$exit" > "$dir/exit"
  printf '{"run_dir":"%s","pid":%s,"started":"2026-07-04T03:10:00Z","dish":"%s","cmd_sha256":"0","resources":["%s"]}\n' \
    "$dir" "$pid" "$slug" "$res" >> "$base/repo/.brigade/dishes/$slug/processes.jsonl"
  printf '%s' "$dir"
}

f49_busser() {
  local base="$1"
  shift
  (cd "$base/repo" && HOME="$base/home" BRIGADE_HOME="$base/home/.brigade" BRIGADE_PROJECT_DIR="$base/repo" \
    node "$base/plugin/scripts/brigade-busser" "$@")
}

f49_test_registry_jobs_leases_and_tabs() {
  local base="$TMP_ROOT/f49-busser" stranger gone reused dead other out calls report
  f49_fixture "$base"
  sleep 30 &
  stranger=$!
  gone="$(sh -c 'echo $$')"
  # A pid reused by an unrelated live process, past its max wall with no exit file.
  reused="$(f49_run "$base" acme-login r-reused "$stranger" - port-8080)"
  # A dead run (its exit is recorded and its wrapper is gone) holding a lease.
  dead="$(f49_run "$base" acme-login r-dead "$gone" 0 db)"
  # Another dish's dead run: its registry is never read when this dish is swept.
  other="$(f49_run "$base" acme-other r-dead "$gone" killed cache)"
  printf '{"rex_tab":"tab-7","title":"acme dev server","opened":"2026-07-04T03:10:00Z","dish":"acme-login"}\n' \
    >> "$base/repo/.brigade/dishes/acme-login/processes.jsonl"
  if ! out="$(f49_busser "$base" --dish acme-login --apply --record)"; then
    kill "$stranger" 2>/dev/null || true
    fail "brigade-busser --apply failed on a dish with a processes registry"
  fi
  if ! kill -0 "$stranger" 2>/dev/null; then fail "the busser signalled a pid that an unrelated process reused"; fi
  kill "$stranger" 2>/dev/null || true
  wait "$stranger" 2>/dev/null || true
  calls="$(cat "$base/plugin/scripts/coord-calls.jsonl" 2>/dev/null || true)"
  printf '%s\n' "$calls" | grep -Fq "[\"res-break\",\"--dead\",\"db\",\"$dead\"]" || fail "the dead run's lease was not released through res-break --dead: $calls"
  if printf '%s\n' "$calls" | grep -Fq 'cache'; then fail "another dish's lease was touched: $calls"; fi
  printf '%s' "$out" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const r = JSON.parse(s)
      const bad = (m) => { console.error(m); process.exit(1) }
      if (r.removed.some((x) => x.kind === "job")) bad("a job was stopped: " + JSON.stringify(r.removed))
      if (JSON.stringify(r.extra.stopped) !== "[]") bad("stopped: " + JSON.stringify(r.extra.stopped))
      if (!r.extra.released.some((x) => x.name === "db")) bad("released: " + JSON.stringify(r.extra.released))
      if (JSON.stringify(r.extra.tabs_listed) !== JSON.stringify([{ tab: "tab-7", title: "acme dev server", opened: "2026-07-04T03:10:00Z" }])) bad("tabs: " + JSON.stringify(r.extra.tabs_listed))
    })' || fail "the busser report for registry jobs is wrong: $out"
  grep -Fq 'tab-7' "$base/repo/.brigade/dishes/acme-login/processes.jsonl" || fail "the registry lost its tab line"
  report="$(ls "$base/repo/.brigade/dishes/acme-login/reports"/cleanup-*.md)"
  node "$ROOT/scripts/brigade-validate" "$report" >/dev/null 2>&1 || fail "brigade-validate rejected a cleanup report with stopped, released and tabs_listed"
  [ -d "$other" ] || fail "another dish's run folder was touched"
  : "$reused"
}

f49_test_finished_job_with_live_grandchild_is_stopped() {
  [ -f "$ROOT/scripts/brigade-job" ] || return 0
  local base="$TMP_ROOT/f49-busser-job" run pgid out i left
  f49_fixture "$base"
  run="$base/repo/.brigade/dishes/acme-login/runs/r1"
  out="$(cd "$base/repo" && HOME="$base/home" node "$base/plugin/scripts/brigade-job" launch "$run" -- sh -c 'sleep 30 & exit 0')" \
    || fail "brigade-job launch failed: $out"
  pgid="$(printf '%s' "$out" | node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>console.log(JSON.parse(s).pid))')"
  i=0
  while [ ! -f "$run/exit" ] && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done
  out="$(f49_busser "$base" --dish acme-login --apply)" || { kill -9 -- "-$pgid" 2>/dev/null || true; fail "busser --apply failed: $out"; }
  i=0
  left=1
  while [ "$i" -lt 50 ]; do
    left="$(ps -A -o pid=,pgid= | awk -v g="$pgid" '$2 == g' | wc -l | tr -d ' ')"
    [ "$left" = 0 ] && break
    sleep 0.1
    i=$((i + 1))
  done
  if [ "$left" != 0 ]; then
    kill -9 -- "-$pgid" 2>/dev/null || true
    fail "a finished job's grandchild outlived the busser: $out"
  fi
  printf '%s' "$out" | grep -Fq '"stopped": [' || fail "the busser did not report the stopped job: $out"
  printf '%s' "$out" | grep -Fq '"kind": "job"' || fail "the busser did not remove a job row: $out"
}

run_test f49_test_busser_never_signals_a_pid
run_test f49_test_registry_jobs_leases_and_tabs
run_test f49_test_finished_job_with_live_grandchild_is_stopped
