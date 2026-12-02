# Pins the commit trailer rule: a trailer is required only when the packet quotes one word for
# word, no quoted trailer means none, a cook never invents one, and the inspector never fails a
# commit for lacking one. The old wording that pointed cooks at "the session's mandated
# attribution trailer" left headless cooks guessing, so it must not come back.

trailer_file() {
  printf '%s/%s' "$ROOT" "$1"
}

trailer_has() {
  # $1: file relative to the repo root; $2: a fixed string it must contain once lines are joined.
  tr '\n' ' ' <"$(trailer_file "$1")" | tr -s ' ' | grep -qF -- "$2" || fail "$1 does not say: $2"
}

test_trailer_old_wording_is_gone() {
  for f in skills/brigade/templates/work-packet.md agents/brigade-cook.md \
    agents/brigade-cook-heavy.md agents/brigade-inspector.md skills/brigade/policies/heuristics.md \
    skills/brigade/DECOMPOSE.md; do
    if grep -qF "mandated attribution trailer" "$(trailer_file "$f")"; then
      # The heuristic may quote the old wording as history, but never as its rule.
      if [ "$f" = skills/brigade/policies/heuristics.md ]; then
        grep -E '^- rule:.*mandated attribution trailer' "$(trailer_file "$f")" >/dev/null &&
          fail "$f still makes the session's mandated trailer the rule"
      else
        fail "$f still points at the session's mandated attribution trailer"
      fi
    fi
  done
  for f in agents/brigade-cook.md agents/brigade-cook-heavy.md; do
    grep -qF "with no trailer lines." "$(trailer_file "$f")" && fail "$f still forbids every trailer outright"
  done
  return 0
}

test_trailer_new_rule_is_present() {
  trailer_has skills/brigade/templates/work-packet.md "required only when this section quotes it, word for word"
  trailer_has skills/brigade/templates/work-packet.md "the inspector never fails a commit for lacking one"
  trailer_has skills/brigade/templates/work-packet.md "A cook never invents a trailer"
  for f in agents/brigade-cook.md agents/brigade-cook-heavy.md; do
    trailer_has "$f" "Add a trailer only when the packet's Conventions quote one"
    trailer_has "$f" "No quoted trailer means no trailer lines at all. Never invent one"
  done
  trailer_has agents/brigade-inspector.md "A commit trailer is judged only against the packet"
  trailer_has agents/brigade-inspector.md "never fail a commit for lacking one"
  trailer_has skills/brigade/policies/heuristics.md "the inspector never fails it for lacking one"
}

run_test test_trailer_old_wording_is_gone
run_test test_trailer_new_rule_is_present
