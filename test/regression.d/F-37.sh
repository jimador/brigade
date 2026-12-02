# Pins for the orchestration proxy agents: the plain and heavy proxies, their tools and models,
# the commands inside their numbered launch and resume steps, the rules that keep them from
# judging quality, and the wiring that gives them the same checks as the other agents.

proxy37_steps() {
  # Prints the numbered steps (and their continuation lines) of one "## <mode> mode" section.
  awk -v want="## $2 mode" '
    $0 == want { on = 1; next }
    on && /^## / { exit }
    on && /^[0-9]+\. / { step = 1 }
    on && step { print }
  ' "$1"
}

proxy37_test_frontmatter() {
  local plain="$ROOT/agents/brigade-proxy.md" heavy="$ROOT/agents/brigade-proxy-heavy.md"
  [ -f "$plain" ] && [ -f "$heavy" ] || fail "proxy agent files missing"
  grep -q '^model: haiku$' "$plain" || fail "brigade-proxy is not haiku"
  grep -q '^model: sonnet$' "$heavy" || fail "brigade-proxy-heavy is not sonnet"
  for f in "$plain" "$heavy"; do
    grep -q '^tools: Bash, Read, Write$' "$f" || fail "$f tools must be Bash, Read and Write only"
    grep -Eq '^maxTurns: [1-9][0-9]*$' "$f" || fail "$f has no maxTurns"
  done
  grep -q 'only chooses among the corrections the recipe allows' "$heavy" || fail "heavy proxy does not limit itself to the recipe's corrections"
}

proxy37_test_commands_in_steps() {
  local f steps
  for f in "$ROOT/agents/brigade-proxy.md" "$ROOT/agents/brigade-proxy-heavy.md"; do
    steps="$(proxy37_steps "$f" Launch)"
    for cmd in 'brigade-coord res-acquire' 'brigade-job launch' 'brigade-job status'; do
      printf '%s' "$steps" | grep -Fq "$cmd" || fail "$f launch steps miss $cmd"
    done
    steps="$(proxy37_steps "$f" Resume)"
    for cmd in 'brigade-job status' 'brigade-store put' 'brigade-coord res-release'; do
      printf '%s' "$steps" | grep -Fq "$cmd" || fail "$f resume steps miss $cmd"
    done
    printf '%s' "$steps" | grep -q 'brigade-ledger append.*--metrics' || fail "$f resume steps miss brigade-ledger append --metrics"
  done
}

proxy37_test_rules() {
  local f
  for f in "$ROOT/agents/brigade-proxy.md" "$ROOT/agents/brigade-proxy-heavy.md"; do
    grep -q 'recipe_sha256' "$f" || fail "$f does not check the recipe against recipe_sha256"
    grep -q 'locked with the approved plan' "$f" || fail "$f does not say the recipe is the one locked with the plan"
    grep -q '\*\*Judge quality\.\*\*' "$f" || fail "$f does not forbid judging quality"
    grep -q '\*\*Pick the next creative step\.\*\*' "$f" || fail "$f does not forbid picking the next creative step"
    grep -q '\*\*Delete anything outside your run folder\.\*\*' "$f" || fail "$f does not limit deletes to its run folder"
  done
}

proxy37_test_wiring() {
  local matcher
  matcher="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["hooks"]["SubagentStop"][0]["matcher"])' "$ROOT/hooks/hooks.json")"
  for a in brigade:brigade-proxy brigade:brigade-proxy-heavy; do
    printf '%s' "$matcher" | tr '|' '\n' | grep -qx "$a" || fail "SubagentStop matcher misses $a"
  done
  grep -q "'brigade-proxy': 'proxy'" "$ROOT/hooks/board/lib/agent-row.mjs" || fail "agent rows miss brigade-proxy"
  grep -q "'brigade-proxy-heavy': 'proxy'" "$ROOT/hooks/board/lib/agent-row.mjs" || fail "agent rows miss brigade-proxy-heavy"
  grep -q "proxy: 'brigade:brigade-proxy'" "$ROOT/workflows/config.js" || fail "DEFAULT_AGENTS has no proxy"
  grep -q "proxyHeavy: 'brigade:brigade-proxy-heavy'" "$ROOT/workflows/config.js" || fail "DEFAULT_AGENTS has no proxyHeavy"
  for f in config/config.json skills/brigade/templates/config.global.example.json; do
    python3 - "$ROOT/$f" <<'PY' || fail "$f lacks models.proxy and models.proxyHeavy"
import json, sys
m = json.load(open(sys.argv[1]))["models"]
assert "proxy" in m and "proxyHeavy" in m
PY
  done
  grep -q '^## Proxy rungs$' "$ROOT/skills/brigade/TIERS.md" || fail "TIERS.md has no Proxy rungs section"
  "$ROOT/scripts/brigade-config" doctor >/dev/null 2>&1 || fail "brigade-config doctor fails with the proxy defaults"
}

run_test proxy37_test_frontmatter
run_test proxy37_test_commands_in_steps
run_test proxy37_test_rules
run_test proxy37_test_wiring
