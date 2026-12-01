# Pins for the optional kind on a plan item: a good kind and no kind validate, a bad kind fails.

f9_plan() {
  # Writes a one-item plan to $1; $2 is extra item text such as ", kind: render" (may be empty).
  mkdir -p "$(dirname "$1")"
  {
    printf '%s\n' '---' 'doc: plan' 'schema: 1' 'dish: sample' 'role: planner' 'model: opus' \
      'created: 2026-07-04T03:10:00Z' 'ticket: T-1' 'ticket_url: null' 'delivery_branch: feat/sample' \
      'source: local' 'tier: two-star' 'items:'
    printf '%s\n' "  - { slug: one, status: todo, depends_on: [], heavy: false, files: [src/one.ts]$2 }"
    printf '%s\n' '---' '' '## Dish' 'Fixture.' '' '## Packet: one' ''
  }>"$1"
}

f9_run() { CLAUDE_PROJECT_DIR="$TMP_ROOT/f9" "$ROOT/scripts/brigade-validate" "$1" 2>&1; }

test_f9_item_accepts_a_kind() {
  f9_plan "$TMP_ROOT/f9/render/PLAN.md" ', kind: render'
  out="$(f9_run "$TMP_ROOT/f9/render/PLAN.md")" || fail "kind: render was rejected: $out"
}

test_f9_item_without_kind_is_unchanged() {
  f9_plan "$TMP_ROOT/f9/none/PLAN.md" ''
  out="$(f9_run "$TMP_ROOT/f9/none/PLAN.md")" || fail "item with no kind was rejected: $out"
}

test_f9_item_rejects_a_malformed_kind() {
  f9_plan "$TMP_ROOT/f9/bad/PLAN.md" ', kind: "Render Job"'
  if out="$(f9_run "$TMP_ROOT/f9/bad/PLAN.md")"; then fail "kind: Render Job validated"; fi
  case "$out" in *"'one'"*"Render Job"*"key 'kind'"*) ;; *) fail "message did not name the item and key: $out" ;; esac
}

run_test test_f9_item_accepts_a_kind
run_test test_f9_item_without_kind_is_unchanged
run_test test_f9_item_rejects_a_malformed_kind
