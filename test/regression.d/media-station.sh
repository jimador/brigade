# Pins for the media station: doctor passes it, none of its shipped files carry real data
# (set BRIGADE_FORBIDDEN_TOKENS_FILE to also refuse project names), and the legacy install
# copies and removes its two agents.

media_station_files() {
  printf '%s\n' config/config-media.json config/config-media.md agents/brigade-media-cook.md \
    agents/brigade-media-critic.md scripts/brigade-media-check
  (cd "$ROOT" && ls skills/brigade/templates/media-*.md scripts/lib/media-*.mjs)
}

test_media_station_doctor() {
  base="$(mktemp -d "$TMP_ROOT/media-doctor.XXXXXX")"
  mkdir -p "$base/repo/.brigade" "$base/home"
  env -u BRIGADE_STATION -u CLAUDE_PROJECT_DIR -u CODEX_PROJECT_DIR \
    BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" \
    node "$ROOT/scripts/brigade-config" doctor --station media >/dev/null 2>&1 ||
    fail "brigade-config doctor --station media failed"
}

test_media_station_no_real_data() {
  dir="$(mktemp -d "$TMP_ROOT/media-files.XXXXXX")"
  count=0
  for f in $(media_station_files); do
    [ -f "$ROOT/$f" ] || fail "media station file missing: $f"
    mkdir -p "$dir/$(dirname "$f")"
    cp "$ROOT/$f" "$dir/$f"
    count=$((count + 1))
  done
  [ "$count" -ge 15 ] || fail "expected at least 15 media station files, found $count"
  assert_no_real_data "$dir"
  if grep -rEn '\b[FERST]-[0-9]+\b' "$dir" >/dev/null; then
    fail "a media station file carries a roadmap id: $(grep -rEn '\b[FERST]-[0-9]+\b' "$dir" | head -1)"
  fi
}

test_media_agents_install_and_uninstall() {
  home="$(mktemp -d "$TMP_ROOT/media-install.XXXXXX")"
  HOME="$home" CLAUDE_DIR="$home/.claude" bash "$ROOT/install.sh" --legacy >/dev/null
  for a in brigade-media-cook brigade-media-critic; do
    [ -f "$home/.claude/agents/$a.md" ] || fail "install.sh did not install $a"
  done
  HOME="$home" CLAUDE_DIR="$home/.claude" bash "$ROOT/install.sh" --uninstall >/dev/null
  for a in brigade-media-cook brigade-media-critic; do
    [ ! -e "$home/.claude/agents/$a.md" ] || fail "install.sh --uninstall left $a behind"
  done
}

run_test test_media_station_doctor
run_test test_media_station_no_real_data
run_test test_media_agents_install_and_uninstall
