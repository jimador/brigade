# Pins the docs for outputs reviews: the review command and the reviews page both explain the
# { kind: "outputs", ids, folder } input, with the --ids and --folder flags, and quote the
# workflow's own refusal and "not read" wording, so the docs cannot drift from the code.

outrev_has() {
  # $1: file relative to the repo root; $2: a fixed string it must contain once lines are joined.
  tr '\n' ' ' <"$ROOT/$1" | tr -s ' ' | grep -qF -- "$2" || fail "$1 does not say: $2"
}

test_outputs_review_docs_name_the_input() {
  for f in commands/review.md docs/reviews.md; do
    outrev_has "$f" 'kind: "outputs"'
    outrev_has "$f" '--ids <id>'
    outrev_has "$f" '--folder <path>'
    outrev_has "$f" 'review.outputsRead: metadata'
    outrev_has "$f" 'not read: metadata only'
    outrev_has "$f" 'range: none'
  done
  outrev_has commands/review.md 'argument-hint: "[branch|range|PR] [--ids <id,...>] [--folder <path>] [--tier star]"'
}

test_outputs_review_docs_match_the_workflow() {
  # The wording the docs quote must still be what the workflow says.
  grep -qF "const MEDIA_NOT_READ = 'not read: metadata only'" "$ROOT/workflows/src/brigade-review.js" ||
    fail "brigade-review.js no longer marks media 'not read: metadata only'; update docs/reviews.md"
  grep -qF "' is outside the dish folder and the store root'" "$ROOT/workflows/src/brigade-review.js" ||
    fail "brigade-review.js changed its folder refusal; update docs/reviews.md"
  outrev_has docs/reviews.md 'is outside the dish folder and the store root'
  outrev_has docs/reviews.md '/brigade:review --ids render-0412,render-0413'
  outrev_has docs/reviews.md '/brigade:review --folder .brigade/dishes/acme-trailer/renders'
}

run_test test_outputs_review_docs_name_the_input
run_test test_outputs_review_docs_match_the_workflow
