# Pins for installing and documenting the proxy agents: the legacy install puts both agent files
# in place and the uninstall removes them, and the docs describe the proxy role and its settings.

install58_test_install_and_uninstall() {
  local home="$TMP_ROOT/install58-home"
  mkdir -p "$home"
  bash -n "$ROOT/install.sh" || fail "install.sh does not parse"
  HOME="$home" CLAUDE_DIR="$home/.claude" bash "$ROOT/install.sh" --legacy >/dev/null || fail "legacy install failed"
  for a in brigade-proxy brigade-proxy-heavy; do
    [ -f "$home/.claude/agents/$a.md" ] || fail "install did not copy $a"
  done
  HOME="$home" CLAUDE_DIR="$home/.claude" bash "$ROOT/install.sh" --uninstall >/dev/null || fail "uninstall failed"
  for a in brigade-proxy brigade-proxy-heavy; do
    [ ! -e "$home/.claude/agents/$a.md" ] || fail "uninstall left $a behind"
  done
}

install58_test_docs() {
  grep -q '^## The proxy$' "$ROOT/docs/architecture.md" || fail "architecture.md has no proxy section"
  grep -q '^| Proxy | ' "$ROOT/docs/architecture.md" || fail "architecture.md roles table has no proxy row"
  grep -q '^\*\*Proxy\.\*\* ' "$ROOT/docs/concepts.md" || fail "concepts.md has no proxy entry"
  grep -q '^| `proxy` | `models.proxy`' "$ROOT/docs/configuration.md" || fail "configuration.md has no models.proxy row"
  grep -q '^| `proxyHeavy` | `models.proxyHeavy`' "$ROOT/docs/configuration.md" || fail "configuration.md has no models.proxyHeavy row"
  grep -q '`busser`, `proxy` or `planner`' "$ROOT/docs/overrides.md" || fail "overrides.md does not list the proxy role"
  grep -q '^The `proxy` role' "$ROOT/docs/overrides.md" || fail "overrides.md does not describe the proxy stack"
}

run_test install58_test_install_and_uninstall
run_test install58_test_docs
