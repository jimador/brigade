# The gate and the regression suite commit in fixture repos. Those commits must succeed whatever
# signing the user has set globally, so test/hermetic.sh turns commit and tag signing off for
# everything it runs, on top of any GIT_CONFIG_COUNT settings already passed in.

# A global config that signs every commit and tag with a program that always fails, in a fixture
# home, and a fresh repo to commit in. Prints the repo's path.
hermetic_signing_fixture() {
  base="$TMP_ROOT/hermetic-signing-$1"
  mkdir -p "$base/home" "$base/repo"
  printf '[commit]\n\tgpgsign = true\n[tag]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n[user]\n\tname = test\n\temail = test@example.com\n' >"$base/home/.gitconfig"
  git -C "$base/repo" init -q
  printf '%s\n' "$base"
}

# Runs a commit and a tag in the fixture repo from a clean environment, sourcing
# test/hermetic.sh first when asked. Extra arguments are added to the environment.
hermetic_signing_commit() {
  base="$1"
  hermetic="$2"
  shift 2
  env -u GIT_CONFIG_COUNT HOME="$base/home" GIT_CONFIG_GLOBAL="$base/home/.gitconfig" GIT_CONFIG_NOSYSTEM=1 "$@" \
    bash -c 'if [ "$2" = yes ]; then . "$1/test/hermetic.sh"; fi
      cd "$3/repo" && git commit -q --allow-empty -m init && git tag -a -m v1 v1 && git config --get user.name' \
    _ "$ROOT" "$hermetic" "$base"
}

test_hermetic_signing_fixture_fails_without_hermetic() {
  base="$(hermetic_signing_fixture plain)"
  if hermetic_signing_commit "$base" no >/dev/null 2>&1; then
    fail "the signing fixture committed without test/hermetic.sh, so it proves nothing"
  fi
}

test_hermetic_signing_commit_succeeds() {
  base="$(hermetic_signing_fixture sourced)"
  hermetic_signing_commit "$base" yes >/dev/null 2>&1 ||
    fail "a fixture commit failed under a global commit.gpgsign=true after sourcing test/hermetic.sh"
}

test_hermetic_signing_keeps_earlier_settings() {
  base="$(hermetic_signing_fixture appended)"
  out="$(hermetic_signing_commit "$base" yes GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.name GIT_CONFIG_VALUE_0=fixture 2>&1)" ||
    fail "a fixture commit failed when GIT_CONFIG_COUNT was already set: $out"
  [ "$out" = fixture ] || fail "test/hermetic.sh overwrote a GIT_CONFIG_COUNT setting already passed in: got $out"
}

run_test test_hermetic_signing_fixture_fails_without_hermetic
run_test test_hermetic_signing_commit_succeeds
run_test test_hermetic_signing_keeps_earlier_settings
