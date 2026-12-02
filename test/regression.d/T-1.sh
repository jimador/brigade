# Pins for the champion note: on the fixture ledger and champion record, with a temp HOME that
# sets the knowledge base and a personal lights station, note prints exactly one ingest
# command, writes every section, carries supersedes only when asked, and refuses a record
# that names a different row.

# Builds a temp HOME and repo once and copies the fixtures beside them; prints the base.
t1_setup() {
  base="$TMP_ROOT/t1/$1"
  mkdir -p "$base/userhome/.brigade" "$base/repo" "$base/work"
  git -C "$base/repo" init -q
  printf '%s\n' '{"kb":{"enabled":true,"cli":"kb","ingest_args":["ingest","--tags","brigade,heuristic,active"]}}' >"$base/userhome/.brigade/config.json"
  printf '%s\n' '{"knowledge":{"tag":"lights-show"}}' >"$base/userhome/.brigade/config-lights.json"
  cp -R "$ROOT/test/fixtures/ledger/." "$base/work/"
  printf '%s\n' "$base"
}

# Runs note from inside the work folder with config isolated to the temp HOME and repo.
t1_note() {
  base="$1"
  shift
  (cd "$base/work" && env -u BRIGADE_STATION -u BRIGADE_USER_STATION -u BRIGADE_HOME -u CODEX_PROJECT_DIR \
    HOME="$base/userhome" BRIGADE_PROJECT_DIR="$base/repo" CLAUDE_PROJECT_DIR="$base/repo" \
    node "$ROOT/scripts/brigade-ledger" note "$@")
}

test_t1_note_prints_the_exact_ingest_command() {
  base="$(t1_setup exact)"
  out="$(t1_note "$base" lights.jsonl r2 --champion champions/stage.md --out out/stage.md --station lights)" ||
    fail "note refused the fixture champion: $out"
  [ "$out" = "kb ingest --kind pattern --tags lights-show,recipe,champion --file out/stage.md" ] ||
    fail "unexpected ingest command: $out"
  note="$base/work/out/stage.md"
  [ -f "$note" ] || fail "note file was not written"
  for heading in '## Recipe' '## Parent' '## Delta' '## Metrics' '## Scores' '## Why'; do
    grep -Fqx "$heading" "$note" || fail "note is missing $heading"
  done
  grep -Fqx 'title: "Champion recipe: stage"' "$note" || fail "note title is wrong"
  grep -Fqx 'kind: pattern' "$note" || fail "note is not kind pattern"
  grep -Fqx 'station: lights' "$note" || fail "note did not carry the station"
  grep -Fqx -e '- steps: 20 -> 30' "$note" || fail "delta bullet missing"
  grep -Fqx '| sharpness | 0.82 | ratio | acme-score | 1.2.0 |' "$note" || fail "metrics row missing"
  grep -Fqx 'sharpness: 0.82' "$note" || fail "scores were not copied verbatim"
  grep -Fq 'Thirty steps sharpened' "$note" || fail "the record's why paragraph was not copied"
  if grep -q '^supersedes:' "$note"; then fail "a note without --supersedes carried supersedes"; fi
}

test_t1_note_carries_supersedes_when_given() {
  base="$(t1_setup supersedes)"
  t1_note "$base" lights.jsonl r2 --champion champions/stage.md --out out/stage.md --station lights \
    --supersedes notes/patterns/champion-stage-r1.md >/dev/null || fail "note refused --supersedes"
  grep -Fqx 'supersedes: notes/patterns/champion-stage-r1.md' "$base/work/out/stage.md" ||
    fail "note frontmatter did not carry supersedes: $(cat "$base/work/out/stage.md")"
}

test_t1_note_refuses_a_record_for_another_row() {
  base="$(t1_setup mismatch)"
  if out="$(t1_note "$base" lights.jsonl r1 --champion champions/stage.md --out out/stage.md --station lights 2>&1)"; then
    fail "note accepted a record that names r2 for row r1"
  fi
  case "$out" in *"names recipe r2, not row r1"*) ;; *) fail "refusal did not name both rows: $out" ;; esac
  [ ! -e "$base/work/out/stage.md" ] || fail "a refused note was written"
  if t1_note "$base" lights.jsonl r9 --champion champions/stage.md --out out/stage.md --station lights >/dev/null 2>&1; then
    fail "note accepted a row that is not in the ledger"
  fi
}

run_test test_t1_note_prints_the_exact_ingest_command
run_test test_t1_note_carries_supersedes_when_given
run_test test_t1_note_refuses_a_record_for_another_row

test_t1_docs_describe_note() {
  grep -q 'brigade-ledger note <ledger> <row> --champion' "$ROOT/skills/brigade/STATIONS.md" || fail "STATIONS.md ledger section does not document note"
  grep -q '^- `note`: writes a pattern-kind note' "$ROOT/docs/scripts.md" || fail "docs/scripts.md does not document note"
}

run_test test_t1_docs_describe_note
