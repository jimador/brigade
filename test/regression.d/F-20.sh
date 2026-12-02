# Pins for the {station} placeholder in knowledge-base arguments: a station-tagged segment
# expands to the station's tag, drops cleanly on the code station, and fails on an unknown one.

f20_setup() {
  # $1: a name for this case; $2: the kb block for the global config. Leaves HOME and the
  # project folder in F20_HOME and F20_REPO, with a personal tinsel station and a tagged show
  # station beside the global config.
  F20_HOME="$TMP_ROOT/f20/$1/home"
  F20_REPO="$TMP_ROOT/f20/$1/repo"
  mkdir -p "$F20_HOME/.brigade" "$F20_REPO/.brigade"
  git -C "$F20_REPO" init -q 2>/dev/null || true
  printf '{ "kb": %s }\n' "$2" >"$F20_HOME/.brigade/config.json"
  printf '{ "maxParallel": 2 }\n' >"$F20_HOME/.brigade/config-tinsel.json"
  printf '{ "knowledge": { "tag": "show-lessons" } }\n' >"$F20_HOME/.brigade/config-show.json"
}

f20_resolve() {
  # Prints kb.search_args as one comma-joined line, then valid, then the problems; $1 is the station.
  env -u BRIGADE_STATION -u BRIGADE_USER_STATION HOME="$F20_HOME" BRIGADE_PROJECT_DIR="$F20_REPO" \
    "$ROOT/scripts/brigade-config" resolve --station "$1" --json |
    node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(r.config.kb.search_args.join("|"));console.log(r.valid);console.log(JSON.stringify(r.problems))})'
}

F20_SEPARATE='{ "enabled": false, "cli": "kb", "search_args": ["search", "--tags", "brigade,heuristic,active,station-{station}"], "ingest_args": ["ingest"] }'
F20_JOINED='{ "enabled": false, "cli": "kb", "search_args": ["search", "--tags=brigade,heuristic,active,station-{station}"], "ingest_args": ["ingest"] }'
F20_PLAIN='{ "enabled": false, "cli": "kb", "search_args": ["search", "--tags", "brigade,heuristic,active"], "ingest_args": ["ingest"] }'

test_f20_separate_argument_expands_to_station_id() {
  f20_setup separate "$F20_SEPARATE"
  out="$(f20_resolve tinsel)"
  [ "$(printf '%s\n' "$out" | sed -n 1p)" = 'search|--tags|brigade,heuristic,active,station-tinsel' ] || fail "separate argument did not expand: $out"
  [ "$(printf '%s\n' "$out" | sed -n 2p)" = true ] || fail "tinsel resolve was not valid: $out"
}

test_f20_joined_form_uses_knowledge_tag() {
  f20_setup joined "$F20_JOINED"
  out="$(f20_resolve show)"
  [ "$(printf '%s\n' "$out" | sed -n 1p)" = 'search|--tags=brigade,heuristic,active,show-lessons' ] || fail "joined form did not take knowledge.tag: $out"
}

test_f20_code_station_drops_segment_without_stray_comma() {
  f20_setup code "$F20_SEPARATE"
  out="$(f20_resolve code)"
  [ "$(printf '%s\n' "$out" | sed -n 1p)" = 'search|--tags|brigade,heuristic,active' ] || fail "code station kept the segment or a comma: $out"
  f20_setup codejoined "$F20_JOINED"
  out="$(f20_resolve code)"
  [ "$(printf '%s\n' "$out" | sed -n 1p)" = 'search|--tags=brigade,heuristic,active' ] || fail "code station, joined form: $out"
}

test_f20_unknown_station_is_an_error() {
  f20_setup unknown "$F20_SEPARATE"
  out="$(f20_resolve nosuch)"
  [ "$(printf '%s\n' "$out" | sed -n 2p)" = false ] || fail "unknown station resolved as valid: $out"
  case "$out" in *'kb arguments use {station}'*) ;; *) fail "no kb problem named for the unknown station: $out" ;; esac
}

test_f20_args_without_placeholder_are_unchanged() {
  f20_setup plain "$F20_PLAIN"
  out="$(f20_resolve tinsel)"
  [ "$(printf '%s\n' "$out" | sed -n 1p)" = 'search|--tags|brigade,heuristic,active' ] || fail "plain args changed: $out"
}

test_f20_examples_show_the_station_tag() {
  grep -q 'brigade,heuristic,active,station-{station}' "$ROOT/skills/brigade/templates/config.global.example.json" || fail "global example lacks the station tag"
  grep -q 'brigade,heuristic,active,station-{station}' "$ROOT/docs/configuration.md" || fail "docs/configuration.md lacks the station tag"
}

test_f20_committed_heuristics_show_a_station_field() {
  grep -q '^- station: ' "$ROOT/skills/brigade/policies/heuristics.md" || fail "policies/heuristics.md has no entry with a station: field"
}

run_test test_f20_separate_argument_expands_to_station_id
run_test test_f20_joined_form_uses_knowledge_tag
run_test test_f20_code_station_drops_segment_without_stray_comma
run_test test_f20_unknown_station_is_an_error
run_test test_f20_args_without_placeholder_are_unchanged
run_test test_f20_examples_show_the_station_tag
run_test test_f20_committed_heuristics_show_a_station_field
