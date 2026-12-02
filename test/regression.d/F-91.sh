# Pins for the champion review settings: review.compare.critics, gating and scoreRecord have
# defaults, doctor holds every comparison judge to the reviewer model bar, and doctor notes
# gating that no passing judge score backs.

type stations_reject_patch >/dev/null 2>&1 || fail "the review compare pins need the station helpers (stations_reject_patch and friends)"

test_review_compare_defaults() {
  base="$(stations_setup compare-defaults)"
  out="$(stations_cfg "$base" get review.compare.gating)"
  [ "$out" = false ] || fail "review.compare.gating should default to false (got $out)"
  out="$(stations_cfg "$base" get review.compare.critics)"
  [ "$out" = null ] || fail "review.compare.critics should default to null (got $out)"
  out="$(stations_cfg "$base" get review.compare.scoreRecord)"
  [ "$out" = null ] || fail "review.compare.scoreRecord should default to null (got $out)"
  grep -q '"compare": {' "$ROOT/config/config.json" || fail "config/config.json has no review.compare block"
  grep -q 'export interface ReviewCompare' "$ROOT/types/config.d.ts" || fail "types/config.d.ts does not type review.compare"
}

test_review_compare_judge_model() {
  stations_reject_patch compare-judge-haiku-file \
    'p.kinds[0].compare.agent = "brigade:brigade-cook"' \
    'kinds[render].compare.agent is a comparison judge ("brigade:brigade-cook") on a haiku-class model'
  stations_reject_patch compare-judge-haiku-name \
    'p.kinds[0].compare.agent = "judge-haiku"' \
    'kinds[render].compare.agent is a comparison judge'
  stations_reject_patch compare-judge-haiku-models \
    'p.kinds[0].compare.agent = "acme-judge"; p.models = { "acme-judge": "haiku" }' \
    'kinds[render].compare.agent is a comparison judge ("acme-judge")'
  stations_reject_patch compare-fallback-haiku \
    'p.kinds[0].compare.fallback = { agent: "brigade:brigade-busser" }' \
    'kinds[render].compare.fallback.agent is a comparison judge'
  base="$(stations_setup compare-command)"
  stations_patch "$FULL_STATION_PROFILE" "$base/profile.json" 'delete p.kinds[0].compare.agent; p.kinds[0].compare.command = "acme-judge --model haiku"'
  stations_store "$base" demo "$base/profile.json"
  out="$(stations_cfg "$base" doctor --station demo 2>&1)" || fail "doctor rejected a compare.command judge: $out"
}

test_review_compare_settings_checked() {
  base="$(stations_setup compare-values)"
  printf '%s\n' '{ "review": { "compare": { "critics": 0 } } }' >"$base/repo/.brigade/config.local.json"
  stations_doctor_rejects "$base" code 'review.compare.critics must be null' 'critics of 0'
  printf '%s\n' '{ "review": { "compare": { "critics": 2.5 } } }' >"$base/repo/.brigade/config.local.json"
  stations_doctor_rejects "$base" code 'review.compare.critics must be null' 'critics of 2.5'
  printf '%s\n' '{ "review": { "compare": { "gating": "yes" } } }' >"$base/repo/.brigade/config.local.json"
  stations_doctor_rejects "$base" code 'review.compare.gating must be true or false' 'gating as a string'
  printf '%s\n' '{ "review": { "compare": { "critics": 3 } } }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "doctor rejected three critics: $out"
}

test_review_compare_gating_notes() {
  base="$(stations_setup compare-gating)"
  printf '%s\n' '{ "review": { "compare": { "gating": true } } }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "a gating note must not fail doctor: $out"
  printf '%s\n' "$out" | grep -q '^note: review.compare.gating is true but review.compare.scoreRecord is not set' ||
    fail "doctor did not note gating with no scoreRecord: $out"

  printf '%s\n' '{ "review": { "compare": { "gating": true, "scoreRecord": "judge-score.txt" } } }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "a gating note must not fail doctor: $out"
  printf '%s\n' "$out" | grep -q 'judge-score.txt does not exist' || fail "doctor did not note a missing scoreRecord: $out"

  printf '%s\n' 'cases: 12' 'result: FAIL' >"$base/repo/.brigade/judge-score.txt"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "a gating note must not fail doctor: $out"
  printf '%s\n' "$out" | grep -q 'does not hold a passing brigade-judge-score output' || fail "doctor took a failing score as passing: $out"

  printf '%s\n' 'cases: 12' 'result: PASS' >"$base/repo/.brigade/judge-score.txt"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "doctor rejected gating with a passing score: $out"
  if printf '%s\n' "$out" | grep -q 'review.compare'; then fail "doctor noted gating backed by a passing text score: $out"; fi

  printf '%s\n' '{ "result": "PASS", "cases": 12 }' >"$base/repo/.brigade/judge-score.json"
  printf '%s\n' '{ "review": { "compare": { "gating": true, "scoreRecord": "judge-score.json" } } }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "doctor rejected gating with a passing JSON score: $out"
  if printf '%s\n' "$out" | grep -q 'review.compare'; then fail "doctor noted gating backed by a passing JSON score: $out"; fi

  rm -f "$base/repo/.brigade/config.local.json"
  printf '%s\n' '{ "review": { "compare": { "gating": true } } }' >"$base/repo/brigade.config.json"
  out="$(stations_cfg "$base" doctor 2>&1)" || fail "a gating note must not fail doctor: $out"
  printf '%s\n' "$out" | grep -q '^note: review.compare.gating is set true by team' || fail "doctor did not note gating from a committed file: $out"
}

test_review_compare_docs() {
  grep -q '^## Review compare$' "$ROOT/skills/brigade/CONFIG.md" || fail "CONFIG.md has no Review compare section"
  grep -q '^## Review compare$' "$ROOT/docs/configuration.md" || fail "docs/configuration.md has no Review compare section"
  grep -q '^Only the operator sets `gating`, and only after a scored judge benchmark passes$' "$ROOT/skills/brigade/CONFIG.md" ||
    fail "CONFIG.md does not say only the operator sets gating"
  grep -q '^Only the operator sets `gating`, and only after a scored judge benchmark passes$' "$ROOT/docs/configuration.md" ||
    fail "docs/configuration.md does not say only the operator sets gating"
  for f in "$ROOT/skills/brigade/CONFIG.md" "$ROOT/docs/configuration.md"; do
    grep -q 'brigade-judge-score' "$f" || fail "$f does not name brigade-judge-score"
    for key in critics gating scoreRecord; do grep -q "\`$key\`" "$f" || fail "$f does not document $key"; done
  done
}

run_test test_review_compare_defaults
run_test test_review_compare_judge_model
run_test test_review_compare_settings_checked
run_test test_review_compare_gating_notes
run_test test_review_compare_docs
