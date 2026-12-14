# Contributing

Brigade is markdown and dependency-free scripts. There is no build system to install and
no package to publish, but there are a few rules that keep it working.

## Layout

```
skills/brigade/     the planner's router + phase companions (DECOMPOSE, EXECUTE, HANDOFF,
                    COORDINATION, CONFIG), schemas, tier policy, source adapters, templates
skills/groom/       the board-grooming session
skills/onboard/     the onboarding skill behind /brigade:onboard
agents/             one file per subagent role
commands/           slash commands (thin wrappers over the scripts/ helpers)
output-styles/      opt-in Planner output style (users pick it in /config; never forced)
monitors/           background coord watch (starts on brigade skill invoke)
CONNECTORS.md       connector categories brigade binds to (~~tickets, ~~kb)
*/evals.json        prompt-eval seed cases for agents/ and skills/brigade/
                    (scripts/brigade-eval)
scripts/            brigade-status, brigade-config, brigade-validate, brigade-bundle,
                    brigade-coord, brigade-risk, brigade-evidence,
                    brigade-onboard, brigade-eval, brigade-pr, brigade-scope,
                    brigade-plan-view, brigade-roadmap, brigade-roadmap-view,
                    brigade-wait (one blocking wait), brigade-run-quiet (quiet command runner),
                    brigade-usage (transcript cost report)
scripts/lib/        plan.mjs, the shared PLAN.md parser (brigade-scope, brigade-plan-view);
                    roadmap.mjs, the roadmap directory parser; dag.mjs, the shared graph
                    layout (brigade-plan-view, brigade-roadmap-view)
hooks/              SessionStart state injection, PreToolUse git guard,
                    SubagentStop artifact-validate gate, PostToolUse turn-budget warning;
                    register.tsx, the one hooks module, which loads the board and draws
                    Brigade's rows in the agent panel
workflows/src/      hand-edited Workflow script sources
workflows/config.js policy consts + config merging, spliced into all three scripts
workflows/*.js      GENERATED: never hand-edit
docs/               the documentation set
test/regression.sh  operational regressions
test/scripts/       node tests for brigade-pr and its config blocks
evals/              claude plugin eval cases (opt-in, real model calls; see the eval tier)
```

## The one build step

Workflow scripts cannot import at runtime, so `scripts/brigade-bundle` splices
`workflows/config.js` verbatim into each script at the `//@BRIGADE_CONFIG@` marker.

Edit `workflows/src/*.js` or `workflows/config.js`, then:

```bash
scripts/brigade-bundle          # regenerate
scripts/brigade-bundle --check  # fail if committed output is stale
```

Commit the regenerated output. `--check` is part of the verification gate, so drift fails
the build. After changing anything under `hooks/board/lib/`, run `scripts/board-demo` to
regenerate the README's board demo, which `scripts/board-demo --check` holds to the same rule.

## Verification gate

Run `./test/gate.sh` before calling a change done. It runs every command below, in this order,
and prints `GATE OK` when they all pass. The script is the source of truth; the list is here so
you can read what it checks.

```bash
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
test/plugin-test.sh
./test/regression.sh
```

The gate starts by sourcing `test/hermetic.sh`, which clears `BRIGADE_STATION` and every
`BRIGADE_USER_*` setting a Claude Code session with the plugin loaded exports, so it gives the
same result from inside a session as from a plain shell. `test/regression.sh` does the same when
run alone. The suite also points `TMPDIR` at a folder inside its own scratch directory, so its temp
files and the post-cook hook's loop-guard counters stay with that run and go when it ends. Two
runs at once, from different worktrees on one machine, are safe.

Tests that time their work take their budgets from `test/timing.mjs`: a budget is what the test
says on a quiet machine and stretches by the load average per core when the machine is busier
than that. `BRIGADE_TEST_TIME_SCALE=1` holds a busy machine to the quiet budgets.
`test/plugin-test.sh` runs `claude plugin test .`, whose kit limits every test to 5 seconds;
when every failure is that limit and the machine is busy, it says so and runs the tests once more.

The config contract lives in `types/config.d.ts`. `scripts/brigade-schema` turns it into the
committed `schemas/brigade-config.schema.json` (run it after editing the types), `--check`
fails when the two drift, and `tsc` checks the types and the fixtures in
`types/config.fixtures.ts`. Both fetch their tool through npx and skip with a notice when offline.

The `node --check` loop covers every script under `scripts/` and every station check or
correction whose first line names `node`, so a new script is checked without editing this list;
bash scripts are left to `bash -n`. Regression pins live in their own files under
`test/regression.d/`, which `./test/regression.sh` sources (see the README there).

The board's `.tsx` files are checked by `claude plugin validate` and `claude plugin test`,
since `node --check` cannot read them.

**Eval tier (opt-in).** `scripts/brigade-eval` runs prompt evals against skill and agent
surfaces; it needs either `ANTHROPIC_API_KEY` or an authenticated Claude Code CLI (`claude`
on PATH) and Node 18+. Run `node scripts/brigade-eval` to try it. With neither a key nor
the CLI available, it skips cleanly (exit 0) and prints `brigade-eval: skipped (no
ANTHROPIC_API_KEY and no claude CLI)`. Results land in `.brigade/evals/` and are never
committed. A full sweep is operator-invoked, not part of the per-commit gate. The
plugin-level suite is `claude plugin eval . --trust-plugin --scaffold --runs 1
--allow-tools Write Edit --model sonnet --judge-model haiku --no-publish --max-cost-usd
25`. It loads the plugin the way a user's session does and reports a with/without delta
per case; `--max-cost-usd 0` is a free load check (exit 2 = every case loaded). The
manifest's `experimental.evals` names the `evals/` folder, so `claude plugin eval .` finds the
suite with no `--eval-dir`. Agent cases ported from `agents/evals.json` carry an `agent-`
prefix (`evals/agent-busser-*` dispatch the busser agent and grade its reply). Results
land in `evals/results/` and are never committed. The writing-rules experiment kit in
`evals/experiments/writing-rules/` (E-004) and the mutant-kill kit in
`evals/experiments/contract-tests/` (E-005) are operator-run too: nothing in the gate runs
them, and each README says how to run the grid by hand. Prove a kit with its `selfcheck.sh`
before spending runs on it.

Workflow scripts are not run through `node --check`: they execute inside an async
function the Workflow tool builds, where a top-level `return` is legal, and Node 22+
rejects that once it detects the ESM `export`. `test/regression.sh` parses them the way
the runtime does instead.

`claude plugin validate` is the only check that reads the manifests and every skill,
command, and agent the way the runtime does. It is how a command whose frontmatter fails
to parse, and therefore loads with its description silently dropped, gets caught. Don't
use `--strict` here: the repo's own `CLAUDE.md` draws an intentional warning (it is
contributor instructions, not shipped context), and `--strict` turns that into an error.

There is no unit-test framework. `test/regression.sh` covers the behaviors that have
broken before: `brigade-status` parsing of both inline and block-style plan items,
`brigade-config` layer precedence and prompt stacking, cross-runtime lease contention and
handoff, and the git guard's block/allow policy including the smuggling paths (`env`,
`sh -c`, command substitution, heredocs).

**A bug that got past the gate gets a regression test in the same change.** That is the
only way this file stays honest.

## Changing tier policy

Tier policy lives in two places that must agree: `skills/brigade/TIERS.md` (the human
reference) and `workflows/config.js` (what the scripts actually run). Change both in the
same commit, then re-bundle.

## Changing artifact schemas

`skills/brigade/SCHEMAS.md` is the registry, `scripts/brigade-validate` enforces it, and
`workflows/config.js` carries the blocks pasted into subagent prompts. All three move
together.

## Style

Scripts are dependency-free and BSD/macOS compatible. No code path that must work without
`jq` requires it, and no script uses GNU-only flags. Node scripts use only the standard
library.

Docs and prompts are terse and imperative. Say what the thing does and what breaks if you
get it wrong. No filler, no hedging, no restating the obvious.

Never use "mise" or "mise en place" vocabulary. The `mise` dev-tool manager owns that
word, and colliding vocabulary between installed tools confuses sessions.

## Releasing

Marketplace installs are **cached copies**. After changing anything the plugin ships:

1. Bump `version` in `.claude-plugin/plugin.json`.
2. Rename the `### Unreleased` entry in `skills/onboard/UPGRADES.md` to that version. Changes
   collect under `### Unreleased` between releases, so the bump turns them into one versioned entry.
3. `claude plugin update brigade@brigade`.

Until you do, sessions keep running the old cached version. That is the most common way a
change appears to do nothing.

## No real data anywhere

No real names, handles, repos, orgs, emails, paths, or tokens in any file: prompts,
docs, examples, or test fixtures. Use neutral placeholders (`alex`, `acme`,
`/path/to/repo`, `<your-handle>`). Prompts are shipped text; anything in them travels to
every session in every repo.
