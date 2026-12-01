# Pins for checking the config against the schema generated from types/config.d.ts, binding
# BRIGADE_ environment variables and --set values, and resolving station asset paths.

type stations_setup >/dev/null 2>&1 || fail "config schema pins need the helpers from F-40.sh"

test_schema_is_current() {
  out="$("$ROOT/scripts/brigade-schema" --check 2>&1)" || fail "the committed schema is stale: $out"
}

test_schema_errors_name_source_and_path() {
  base="$(stations_setup schema)"
  printf '%s\n' '{ "maxParallel": "two", "prTemplate": { "size": { "enforce": "loud" } } }' >"$base/home/config.json"
  out="$(stations_cfg "$base" doctor 2>&1 || true)"
  printf '%s' "$out" | grep -Fq '[global] maxParallel: want number, got "two"' || fail "doctor did not name the source and path of a wrong type: $out"
  printf '%s' "$out" | grep -Fq 'prTemplate.size.enforce: must be one of "error", "warning"' || fail "doctor did not check an enum deep in a core key: $out"
  printf '%s' "$out" | grep -Fq '/home/config.json)' || fail "doctor did not name the file: $out"
  rm -f "$base/home/config.json"
  printf '%s\n' '{ "kinds": [{ "id": "extra", "enabled": "no" }] }' >"$base/repo/.brigade/config.local.json"
  out="$(stations_cfg "$base" doctor 2>&1 || true)"
  printf '%s' "$out" | grep -Fq '[local] kinds[extra].enabled: want boolean' || fail "doctor did not check a kind field by schema: $out"
  printf '%s' "$out" | grep -Fq '[local] kinds[extra].agent: missing' || fail "the resolved check did not find the half kind: $out"
  json="$(stations_cfg "$base" resolve --json)"
  printf '%s' "$json" | grep -Fq '"valid": false' || fail "resolve --json did not report an invalid config"
}

test_schema_env_and_set_binding() {
  base="$(stations_setup env)"
  get() { env BRIGADE_PROJECT_DIR="$base/repo" BRIGADE_HOME="$base/home" "$@"; }
  out="$(get env BRIGADE_MAXPARALLEL=2 BRIGADE_MODELS_COOKHEAVY=opus node "$ROOT/scripts/brigade-config" get maxParallel --json)"
  printf '%s' "$out" | grep -Fq '"value": 2' || fail "BRIGADE_MAXPARALLEL did not bind as a number: $out"
  printf '%s' "$out" | grep -Fq '"from": "env BRIGADE_MAXPARALLEL"' || fail "the env source was not named: $out"
  out="$(get env BRIGADE_MODELS_COOKHEAVY=opus node "$ROOT/scripts/brigade-config" get models.cookHeavy)"
  [ "$out" = opus ] || fail "BRIGADE_MODELS_COOKHEAVY did not bind (got $out)"
  out="$(get env BRIGADE_MAXPARALLEL=2 node "$ROOT/scripts/brigade-config" get maxParallel --json --set maxParallel=1)"
  printf '%s' "$out" | grep -Fq '"from": "--set maxParallel"' || fail "--set did not beat the environment: $out"
  json="$(get env BRIGADE_MAXPARALLEL=2 node "$ROOT/scripts/brigade-config" resolve --json --set kb.enabled=true)"
  printf '%s' "$json" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"))
    if (!d.origins["env BRIGADE_MAXPARALLEL"] || !d.origins["--set kb.enabled"]) throw new Error(JSON.stringify(d.origins))
    if (d.config.kb.enabled !== true) throw new Error("kb.enabled did not become true")
  ' || fail "origins did not show the environment and --set sources"
  # Reserved names never bind, even when one looks like a key.
  printf '{}\n' >"$base/repo/brigade.config-alpha.json"
  out="$(get env -u BRIGADE_STATION BRIGADE_USER_STATION=alpha BRIGADE_EVAL_MOCK=/path/to/x node "$ROOT/scripts/brigade-config" get station --json)"
  printf '%s' "$out" | grep -Fq '"from": "userConfig"' || fail "BRIGADE_USER_STATION bound as an env key instead of userConfig: $out"
  out="$(get env BRIGADE_MODELS_COK=x node "$ROOT/scripts/brigade-config" doctor 2>&1)" || fail "a half-matching env name failed doctor: $out"
  printf '%s' "$out" | grep -Fq 'note: BRIGADE_MODELS_COK looks like a config key' || fail "doctor did not note a half-matching env name: $out"
}

test_schema_relative_asset_paths() {
  base="$(stations_setup paths)"
  printf '%s\n' '{ "packet": { "template": "packets/work.md" }, "kinds": [{ "id": "render", "agent": "brigade:brigade-cook", "prompt": "prompts/render.md" }] }' >"$base/home/config-demo.json"
  printf '%s\n' '{ "packet": { "rules": "rules/packet.md" } }' >"$base/repo/brigade.config-demo.json"
  json="$(stations_cfg "$base" resolve --station demo --json)"
  printf '%s' "$json" | node -e '
    const path = require("path")
    const c = JSON.parse(require("fs").readFileSync(0, "utf8")).config
    const [home, repo] = process.argv.slice(1)
    const want = [[c.packet.template, path.join(home, "packets/work.md")], [c.packet.rules, path.join(repo, "rules/packet.md")], [c.kinds[0].prompt, path.join(home, "prompts/render.md")]]
    for (const [got, exp] of want) if (path.resolve(got) !== path.resolve(exp)) throw new Error(got + " != " + exp)
  ' "$base/home" "$base/repo" || fail "relative asset paths did not resolve against the folder of the file that set them"
}

run_test test_schema_is_current
run_test test_schema_errors_name_source_and_path
run_test test_schema_env_and_set_binding
run_test test_schema_relative_asset_paths
