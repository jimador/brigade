#!/usr/bin/env bash
# Runs the full verification gate from CONTRIBUTING.md, in the same order.
# Stops at the first failing command. Prints GATE OK when every check passes.
set -e
cd "$(dirname "$0")/.."
# Keep the session's plugin settings out of every check below.
. test/hermetic.sh

for f in install.sh scripts/brigade-status hooks/*.sh; do bash -n "$f" || exit 1; done
for f in scripts/* stations/*/checks/* stations/*/corrections/*; do
  [ -f "$f" ] || continue
  head -1 "$f" | grep -q node || continue
  node --check "$f" || exit 1
done
for f in scripts/lib/*.mjs; do node --check "$f" || exit 1; done
node --check hooks/turn-budget.mjs
node --check workflows/config.js
for f in hooks/board/lib/*.mjs; do node --check "$f" || exit 1; done
scripts/brigade-bundle --check
scripts/brigade-schema --check
if npx -y -p typescript@5.9.3 tsc --version >/dev/null 2>&1; then
  npx -y -p typescript@5.9.3 tsc --noEmit -p types
else
  echo "types: skipped (npx could not fetch typescript; offline?)"
fi
scripts/board-demo --check
python3 -c "import json; [json.load(open(f)) for f in ['.claude-plugin/plugin.json','.claude-plugin/marketplace.json','hooks/hooks.json','monitors/monitors.json']]"
claude plugin validate .claude-plugin/plugin.json
claude plugin validate .claude-plugin/marketplace.json
node --test test/board/*.test.mjs
node --test test/scripts/*.test.mjs
claude plugin test .
./test/regression.sh

echo "GATE OK"
