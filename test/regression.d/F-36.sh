# Pins for the job artifacts: the run recipe the Planner locks with the plan, the proxy's report
# on one job (measurements only, never judgements), a plan item in the running state, and the
# post-cook hook checking a freshly written proxy report.

F36_SHA_B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
F36_SHA_C=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc

f36_validate() {
  # $1 repo, then the files to check
  f36_repo="$1"
  shift
  env -u CLAUDE_PROJECT_DIR -u BRIGADE_STATION BRIGADE_PROJECT_DIR="$f36_repo" BRIGADE_HOME="$f36_repo" \
    "$ROOT/scripts/brigade-validate" "$@" 2>&1
}

# The hook's loop guard file for one agent id.
f36_guard() {
  printf '%s/brigade-postcook-%s' "${TMPDIR:-/tmp}" "$1"
}

f36_recipe() {
  # $1 file, $2 an extra frontmatter line (may be empty)
  mkdir -p "$(dirname "$1")"
  cat >"$1" <<EOF
---
doc: run_recipe
schema: 1
dish: sample
item: train
role: planner
model: sonnet
created: 2026-12-01T00:00:00Z
tool: acme-train
command: ["acme-train", "--config", "configs/small.json"]
inputs: ["data/train.csv"]
params: {"epochs": 3}
outputs: ["out/model"]
metrics: [{"name": "accuracy", "command": "acme-eval out/model", "threshold": ">= 0.9"}]
corrections: [{"name": "learning_rate", "bounds": "0.0001..0.01"}]
maxWallSec: 3600
$2
---

## Notes
One GPU.
EOF
}

f36_proxy() {
  # $1 file, $2 the metrics value, $3 an extra frontmatter line, $4 an extra body line
  mkdir -p "$(dirname "$1")"
  cat >"$1" <<EOF
---
doc: proxy_report
schema: 1
dish: sample
item: train
role: proxy
model: sonnet
created: 2026-12-01T00:00:00Z
run_id: train-1
run_dir: .brigade/dishes/sample/runs/train-1
status: done
state: done
recipe_sha256: $F36_SHA_B
metrics: $2
corrections: [{"name": "learning_rate", "applied": 0.001, "bounds": "0.0001..0.01"}]
artifacts: [{"id": "A1", "name": "out/model", "sha256": "$F36_SHA_C", "class": "model"}]
cost: {"wall_sec": 812}
$3
---

## Summary
The job ran to its end and every metric was measured.

## Evidence
$4
EOF
}

F36_GOOD_METRICS='[{"name": "accuracy", "value": 0.93, "unit": "ratio", "threshold": ">= 0.9", "result": "pass"}]'

test_f36_valid_recipe_and_proxy_report_pass() {
  repo="$(mktemp -d "$TMP_ROOT/f36-valid.XXXXXX")"
  dish="$repo/.brigade/dishes/sample"
  f36_recipe "$dish/recipes/train.md" ''
  f36_proxy "$dish/reports/train-proxy.md" "$F36_GOOD_METRICS" '' 'exit 0'
  out="$(f36_validate "$repo" "$dish/recipes/train.md" "$dish/reports/train-proxy.md")" \
    || fail "a valid recipe and proxy report did not validate: $out"
  printf '%s' "$out" | grep -Eq '^ok +.*recipes/train\.md \(run_recipe\)$' || fail "no ok line for the recipe: $out"
  printf '%s' "$out" | grep -Eq '^ok +.*reports/train-proxy\.md \(proxy_report\)$' || fail "no ok line for the proxy report: $out"
}

f36_assert_word_rejected() {
  # $1 the judgement word. It must fail as a frontmatter key, as a key inside inline JSON,
  # and as a key at the start of a body line.
  word="$1"
  repo="$(mktemp -d "$TMP_ROOT/f36-word-$word.XXXXXX")"
  report="$repo/.brigade/dishes/sample/reports/train-proxy.md"
  for placement in frontmatter json body; do
    case "$placement" in
      frontmatter) f36_proxy "$report" "$F36_GOOD_METRICS" "$word: yes" '' ;;
      json) f36_proxy "$report" "[{\"name\": \"accuracy\", \"value\": 0.93, \"threshold\": \">= 0.9\", \"result\": \"pass\", \"$word\": 1}]" '' '' ;;
      body) f36_proxy "$report" "$F36_GOOD_METRICS" '' "$(printf '%s' "$word" | tr '[:lower:]' '[:upper:]'): fine" ;;
    esac
    if out="$(f36_validate "$repo" "$report")"; then fail "a proxy report with '$word' as a $placement key validated: $out"; fi
    printf '%s' "$out" | grep -Fq "uses \"$word\" as a key" || fail "'$word' as a $placement key was not named: $out"
  done
}

test_f36_rejects_verdict_key() { f36_assert_word_rejected verdict; }
test_f36_rejects_quality_key() { f36_assert_word_rejected quality; }
test_f36_rejects_score_key() { f36_assert_word_rejected score; }
test_f36_rejects_winner_key() { f36_assert_word_rejected winner; }
test_f36_rejects_approved_key() { f36_assert_word_rejected approved; }

test_f36_rejects_metric_without_result() {
  repo="$(mktemp -d "$TMP_ROOT/f36-result.XXXXXX")"
  report="$repo/.brigade/dishes/sample/reports/train-proxy.md"
  f36_proxy "$report" '[{"name": "accuracy", "value": 0.93, "threshold": ">= 0.9"}]' '' ''
  if out="$(f36_validate "$repo" "$report")"; then fail "a metric with no result validated: $out"; fi
  printf '%s' "$out" | grep -Fq 'metric accuracy has no result' || fail "the missing result was not named: $out"
}

test_f36_rejects_recipe_with_resources() {
  repo="$(mktemp -d "$TMP_ROOT/f36-resources.XXXXXX")"
  recipe="$repo/.brigade/dishes/sample/recipes/train.md"
  f36_recipe "$recipe" 'resources: ["gpu"]'
  if out="$(f36_validate "$repo" "$recipe")"; then fail "a recipe with a resources key validated: $out"; fi
  printf '%s' "$out" | grep -Fq 'run_recipe may not carry resources' || fail "the resources key was not named: $out"
}

test_f36_running_plan_item_validates() {
  repo="$(mktemp -d "$TMP_ROOT/f36-running.XXXXXX")"
  mkdir -p "$repo/.brigade/dishes/sample"
  cat >"$repo/.brigade/dishes/sample/PLAN.md" <<'EOF'
---
doc: plan
schema: 1
source: local
ticket: ACME-3
role: planner
model: opus
created: 2026-12-01T00:00:00Z
items:
  - { slug: train, status: running, depends_on: [], heavy: false, files: [configs/small.json], attempts: [], run_dir: .brigade/dishes/sample/runs/train-1, resources: [gpu], attempt: 1 }
---

## Dish
Fixture.

## Packet: train
Run the training job.
EOF
  out="$(f36_validate "$repo" "$repo/.brigade/dishes/sample/PLAN.md")" || fail "a running plan item did not validate: $out"
}

test_f36_hook_catches_bad_proxy_report() {
  fixture="$(mktemp -d "$TMP_ROOT/f36-hook.XXXXXX")"
  agent=regression-f36-proxy
  rm -f "$(f36_guard "$agent")"
  f36_proxy "$fixture/.brigade/dishes/sample/reports/train-proxy.md" "$F36_GOOD_METRICS" 'verdict: good' ''
  out="$(printf '{"agent_id":"%s"}' "$agent" \
    | CLAUDE_PROJECT_DIR="$fixture" bash "$ROOT/hooks/post-cook-validate.sh" 2>&1 || true)"
  rm -f "$(f36_guard "$agent")"
  printf '%s' "$out" | grep -q '"decision": *"block"' || fail "the hook did not block on a bad proxy report: $out"
  printf '%s' "$out" | grep -Fq 'train-proxy.md' || fail "the block reason does not name the proxy report: $out"
}

test_f36_hook_catches_missing_proxy_report() {
  fixture="$(mktemp -d "$TMP_ROOT/f36-missing.XXXXXX")"
  target="$fixture/.brigade/dishes/sample/reports/train-proxy.md"
  mkdir -p "$(dirname "$target")"
  transcript="$fixture/transcript.jsonl"
  python3 - "$transcript" "$target" <<'PY'
import json, sys
path, target = sys.argv[1:3]
line = {"type": "user", "message": {"role": "user", "content": "You are a proxy.\nWrite your proxy report to: " + target + "\n"}}
open(path, "w").write(json.dumps(line) + "\n")
PY
  agent=regression-f36-missing
  rm -f "$(f36_guard "$agent")"
  out="$(printf '{"agent_id":"%s","agent_transcript_path":"%s"}' "$agent" "$transcript" \
    | CLAUDE_PROJECT_DIR="$fixture" bash "$ROOT/hooks/post-cook-validate.sh" 2>&1 || true)"
  rm -f "$(f36_guard "$agent")"
  printf '%s' "$out" | grep -q '"decision": *"block"' || fail "the hook did not block on a missing proxy report: $out"
  printf '%s' "$out" | grep -Fq "$target" || fail "the block reason does not name the missing proxy report: $out"
}

run_test test_f36_valid_recipe_and_proxy_report_pass
run_test test_f36_rejects_verdict_key
run_test test_f36_rejects_quality_key
run_test test_f36_rejects_score_key
run_test test_f36_rejects_winner_key
run_test test_f36_rejects_approved_key
run_test test_f36_rejects_metric_without_result
run_test test_f36_rejects_recipe_with_resources
run_test test_f36_running_plan_item_validates
run_test test_f36_hook_catches_bad_proxy_report
run_test test_f36_hook_catches_missing_proxy_report
