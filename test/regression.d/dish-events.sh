# Pins for brigade-event, the planner's dish and phase events: emit numbers on from the last
# line in events.jsonl (so a resume never repeats a seq), and an unknown event is refused.

dish_events_run() {
  # Runs brigade-event with a scratch HOME and repo, so no real config can reach it.
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_HOME \
    HOME="$TMP_ROOT/dish-events/home" BRIGADE_PROJECT_DIR="$TMP_ROOT/dish-events/repo" \
    CLAUDE_PROJECT_DIR="$TMP_ROOT/dish-events/repo" BRIGADE_EVENT_NOW=2026-01-01T00:00:00Z \
    "$ROOT/scripts/brigade-event" "$@"
}

dish_events_setup() {
  mkdir -p "$TMP_ROOT/dish-events/home/.brigade" "$TMP_ROOT/dish-events/repo"
  [ -d "$TMP_ROOT/dish-events/repo/.git" ] || git -C "$TMP_ROOT/dish-events/repo" init -q
}

test_dish_events_emit_continues_seq_across_a_resume() {
  dish_events_setup
  dish="$TMP_ROOT/dish-events/repo/.brigade/dishes/resumed-dish"
  mkdir -p "$dish"
  # Two lines as execute writes them, then a half-written line from a crash.
  printf '%s\n' '{"v":1,"dish":"resumed-dish","seq":1,"event":"dispatched","item":"a","ts":"2026-01-01T00:00:00Z"}' \
    '{"v":1,"dish":"resumed-dish","seq":2,"event":"landed","item":"a","ts":"2026-01-01T00:00:00Z"}' >"$dish/events.jsonl"
  printf '%s' '{"v":1,"seq":' >>"$dish/events.jsonl"
  out="$(dish_events_run emit "$dish" resumed)" || fail "brigade-event emit resumed failed: $out"
  [ "$out" = "appended resumed seq 3" ] || fail "expected seq 3 after a resume, got: $out"
  out="$(dish_events_run emit "$dish" handoff --json)" || fail "brigade-event emit handoff failed: $out"
  case "$out" in '{"v":1,"dish":"resumed-dish","seq":4,"event":"handoff","role":"planner","ts":"2026-01-01T00:00:00Z"}') ;;
    *) fail "unexpected handoff line: $out" ;; esac
  out="$(dish_events_run last "$dish")"
  [ "$out" = 4 ] || fail "brigade-event last should print 4, got: $out"
}

test_dish_events_refuses_an_unknown_event() {
  dish_events_setup
  dish="$TMP_ROOT/dish-events/repo/.brigade/dishes/refused-dish"
  status=0
  out="$(dish_events_run emit "$dish" landed 2>&1)" || status=$?
  [ "$status" = 2 ] || fail "an unknown event should exit 2, got $status: $out"
  case "$out" in *"allowed: intake, plan-approved, execute, handoff, retro, resumed"*) ;;
    *) fail "the refusal did not list the allowed events: $out" ;; esac
  [ ! -e "$dish/events.jsonl" ] || fail "a refused event still wrote events.jsonl"
}

run_test test_dish_events_emit_continues_seq_across_a_resume
run_test test_dish_events_refuses_an_unknown_event

test_dish_events_documented() {
  grep -q '^## brigade-event' "$ROOT/docs/scripts.md" || fail "docs/scripts.md has no brigade-event section"
  grep -q 'scripts/brigade-event" emit .brigade/dishes/<dish-slug> <event>' "$ROOT/skills/brigade/SKILL.md" || fail "SKILL.md does not mark phase boundaries with brigade-event"
}

run_test test_dish_events_documented
