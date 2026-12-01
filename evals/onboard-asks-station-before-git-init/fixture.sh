#!/usr/bin/env bash
# Fixture: a plain folder with a small project and no git repo yet. Onboarding should ask which
# station to use and whether to create the repo, and create nothing before the plan is approved.
set -euo pipefail
mkdir -p src
cat > package.json <<'JSON'
{ "name": "acme-clips", "version": "0.1.0", "scripts": { "test": "node --test src/" } }
JSON
cat > src/trim.js <<'JS'
// Trims a clip list for acme-clips.
module.exports.trim = (clips) => clips.filter(Boolean)
JS
