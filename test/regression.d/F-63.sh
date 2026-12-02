# Pins for reviewing stored outputs: the review report records an outputs input with no git
# range, the validator accepts it and refuses a mismatched range, and REVIEW.md documents it.

outputs_review_report() {
  # $1 = file, $2 = input kind, $3 = range
  mkdir -p "$(dirname "$1")"
  printf -- '---\ndoc: review_report\nschema: 1\nrole: inspector\nmodel: test\ncreated: 2026-07-20T00:00:00Z\ninput: { kind: %s, ref: "obj-1, /path/to/repo/.brigade/store/renders" }\nrange: %s\ncontext_tier: bare\ntier: two-star\ncounts: { blocking: 0, high: 1, medium: 0, low: 0 }\nfindings:\n  - { id: F1, dimension: "continuity", severity: high, location: "clip.mp4@00:03.2", summary: "a dropped frame", files: [clip.mp4], fix: "no frame may drop", verify_hint: "step through it", confirmed: true }\n---\n\n## Scope\nx\n\n## Findings\nx\n\n## Context disclosure\nx\n\n## Evidence\nx\n' "$2" "$3" >"$1"
}

test_outputs_review_report_validates() {
  dir="$TMP_ROOT/outputs-review/.brigade/reviews"
  outputs_review_report "$dir/ok/report.md" outputs none
  out="$(cd "$TMP_ROOT/outputs-review" && "$ROOT/scripts/brigade-validate" "$dir/ok/report.md" 2>&1)" ||
    fail "brigade-validate rejected an outputs review report: $out"

  outputs_review_report "$dir/ranged/report.md" outputs abc..def
  if out="$(cd "$TMP_ROOT/outputs-review" && "$ROOT/scripts/brigade-validate" "$dir/ranged/report.md" 2>&1)"; then
    fail "brigade-validate passed an outputs review report with a git range"
  fi
  printf '%s' "$out" | grep -Fq 'range must be none for outputs input' || fail "wrong message for a ranged outputs report: $out"

  outputs_review_report "$dir/branch/report.md" branch none
  if out="$(cd "$TMP_ROOT/outputs-review" && "$ROOT/scripts/brigade-validate" "$dir/branch/report.md" 2>&1)"; then
    fail "brigade-validate passed range: none on a branch review report"
  fi
  printf '%s' "$out" | grep -Fq 'range: none is only for outputs input' || fail "wrong message for range: none on a branch: $out"

  outputs_review_report "$dir/kind/report.md" folder none
  if out="$(cd "$TMP_ROOT/outputs-review" && "$ROOT/scripts/brigade-validate" "$dir/kind/report.md" 2>&1)"; then
    fail "brigade-validate passed an unknown review input kind"
  fi
  printf '%s' "$out" | grep -Fq 'invalid review_report input kind: folder' || fail "wrong message for an unknown input kind: $out"
}

test_outputs_review_documented() {
  doc="$ROOT/skills/brigade/REVIEW.md"
  grep -Fq '**Outputs input.**' "$doc" || fail "REVIEW.md has no Outputs input section"
  grep -Fq 'kind: "outputs"' "$doc" || fail "REVIEW.md does not show the outputs input shape"
  grep -Fq 'is outside the dish folder' "$doc" || fail "REVIEW.md does not say how a folder outside the roots is refused"
  grep -Fq 'range: none' "$doc" || fail "REVIEW.md does not say an outputs report records range: none"
  tr '\n' ' ' <"$doc" | grep -Fq 'Locations may name a media position such as clip.mp4@00:03.2 or frame 48.' ||
    fail "REVIEW.md does not cite the media location wording"
  tr '\n' ' ' <"$doc" | grep -Fq 'not read: metadata only' || fail "REVIEW.md does not describe metadata-only reading"
}

run_test test_outputs_review_report_validates
run_test test_outputs_review_documented
