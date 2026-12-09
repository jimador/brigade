# Pins for the cook agents' commit rule: a cook never turns off signing for its own commit.
# Two cooks once read a packet line meant for fixture commits in throwaway repos as applying to
# their own commits, and those landed unsigned. Both cook files and the work-packet template must
# keep the sentence that says so.

cook_signing_sentence_test() {
  local phrase="own commit keeps the repo's signing configuration"
  grep -qF "$phrase" "$ROOT/agents/brigade-cook.md" || fail "agents/brigade-cook.md lost the sentence that keeps a cook's own commit signed"
  grep -qF "$phrase" "$ROOT/agents/brigade-cook-heavy.md" || fail "agents/brigade-cook-heavy.md lost the sentence that keeps a cook's own commit signed"
}

template_signing_bullet_test() {
  local tpl="$ROOT/skills/brigade/templates/work-packet.md"
  grep -qF "throwaway repository" "$tpl" || fail "skills/brigade/templates/work-packet.md lost the Conventions bullet that limits signing-off to throwaway-repo fixture commits"
  grep -qF "own commit keeps the repo's signing configuration" "$tpl" || fail "skills/brigade/templates/work-packet.md lost the Conventions bullet that keeps a cook's own commit signed"
}

run_test cook_signing_sentence_test
run_test template_signing_bullet_test
