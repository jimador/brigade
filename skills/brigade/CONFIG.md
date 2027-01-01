# Configuration and prompt overrides

Read when: resolving settings at dish start; passing overrides into a workflow script; a
`doctor` failure.

Settings are resolved mechanically, never by reading the files. `brigade-config` does the
merge at zero model tokens; the Planner consumes its output.

## Layers

Settings come from six layers, later winning key by key: built-in defaults →
`.brigade/config.md` (its `## Repo` section's `tier`, `verification_gate`, `main_branch`
and `station` only) → `~/.brigade/config.json` (global personal) → the plugin's `/config`
menu (handed to scripts as `BRIGADE_USER_*` variables) → `<repo>/brigade.config.json` (team,
committed) → `<repo>/.brigade/config.local.json` (repo personal). A station's file merges
right after its location's base file. `brigade-config layers` prints the list in order.
`.brigade/config.md` stays the **board wiring** (source, board id, identity, status
mapping, gate commands). The JSON layers carry **fleet behavior** and win where both express
the same thing.

## Resolve once per dish

Three commands, zero model tokens: `resolve --json` (merged settings and the layer that set
each key), `prompts --json` (prompt-override stacks by role), `doctor` (validate every layer;
exit 1 on problems).

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" resolve --json
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" prompts --json
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" doctor
```

In Claude Code the read-only tool `mcp__brigade__brigade_config` returns the same JSON as
`resolve --json` (or `get <key> --json` with a key); use it when it is listed and fall back to
the script when it is not. `prompts` and `doctor` stay scripts.

Pass the resolved settings into the Workflow scripts as `overrides` and the prompt stacks
as `promptOverrides` (Phases 1 and 3–5). `overrides` is the `config` object from
`resolve --json`; passing the whole resolve output also works — the scripts unwrap
`.config`. The scripts fold them over the tier policy themselves — cook/inspector/steward
agent types, `scoutCap`, `maxParallel`, and the circuit-breaker thresholds are all
overridable without editing any script.

`models.<role>` points a role at a different agent type; `null` keeps the shipped agent. Every
value is a non-empty string. `models.inspector` must be sonnet or stronger: `doctor` rejects a
haiku-class name, and a `brigade:<name>` agent type whose `agents/<name>.md` sets `model: haiku`.
The cook ladder has three slots:

| key | rung | default |
| --- | --- | --- |
| `cook` | first attempt at every tier | `brigade:brigade-cook` |
| `cookRetry` | retry after an inspector FAIL at ★★ and ★ | the same agent as `cook` |
| `cookHeavy` | heavy rung everywhere; the ★★★ rework attempts | `brigade:brigade-cook-heavy` |

Set `cookRetry` to a stronger agent when the retry should escalate instead of rerunning
the first model. The `cook` prompt override stack applies to every cheap rung, retry
included.

A `doctor` failure is a readiness failure: fix it, or tell the user exactly which file and
key, before dispatching. The SessionStart hook already ran `layers` + `doctor`.

## Context sources and the knowledge base

Context sources merge by `id` across the same layers, so a later layer retunes or disables
one without restating the list. Types: `static-file`, `mcp`, `skill`, `command`
(`localOnly`). Every source soft-fails. Write the digest to
`.brigade/dishes/<slug>/CONTEXT.md` at dish or design start.

Knowledge base — if the resolved `kb.enabled` is true and `kb.cli` is on PATH, run it with
the configured `search_args` / `ingest_args`; otherwise skip silently. Never hard-require a
specific vendor CLI. A `{station}` tag segment arrives already expanded for the active station.

## Prompt overrides

Settings replace values; prompt overrides **stack**. Every layer with text for a role
contributes, appended after the shipped prompt in layer order:

- `~/.brigade/overrides/{agents,prompts}/<role>.md` — global personal
- `<repo>/.brigade-overrides/{agents,prompts}/<role>.md` — team, committed
- `<repo>/.brigade/overrides/{agents,prompts}/<role>.md` — repo personal
- config `prompts.<role>.append` — short inline additions

Roles: `scout`, `cook`, `cookHeavy`, `inspector`, `analyst`, `design`, `designer`,
`steward`, `planner`. Resolve with `brigade-config prompts --json` at dish start and pass
the result through; agents never read override files themselves. Your own `planner`
stack is the exception: nothing dispatches the Planner, so SessionStart inlines it into
the session. If that block is missing, run `brigade-config prompt planner` yourself at
dish start and follow it.

Overrides only ADD instructions. They never remove the Inspector gate, the Analyst pass,
or the evidence requirements — forking the agent file is the honest way to do that.

## Review compare

`review.compare` tunes champion review: the kinds whose `compare` judges new work against the
current best (`STATIONS.md`). It goes in any JSON layer; keys merge one by one.

```json
{ "review": { "compare": { "critics": null, "gating": false, "scoreRecord": null } } }
```

- `critics`: `null` (the default) runs one comparative critic per station review lens; a whole
  number, 1 or more, runs that many.
- `gating`: `false` (the default) keeps the judge advisory, and every promotion is marked
  judge unvalidated. `true` lets the judge's outcome gate promotions.
- `scoreRecord`: `null`, or the path to a saved passing `brigade-judge-score` output. A
  relative path resolves against the folder of the file that sets it.

Only the operator sets `gating`, and only after a scored judge benchmark passes
(`brigade-judge-score`). Never set it yourself, in a packet, or in a team or station file.
`doctor` notes `gating: true` with no passing `scoreRecord`, and `gating: true` from a
committed or shipped file. A comparison judge is a reviewer: `doctor` rejects a
`compare.agent` or `compare.fallback.agent` that is haiku-class by its name, its `models`
entry or its agent file. A `compare.command` has no model class and passes.

## Writing rules

The `writing` block says how each artifact is written. It goes in any JSON layer:

```json
{ "writing": { "preset": "ste-80", "rules": { "ticket_comment": ["Write at most five sentences."] }, "checks": { "packet": { "terms": { "work item": ["task", "slice"] } } } } }
```

- `preset`: `none` (the default), `ste-80`, the sentence rules in `writing/ste-80.md` that
  the Planner writes packets to, or `humanizer`, the plain-prose rules in `writing/humanizer.md`.
  A later layer replaces it. Under `humanizer` every artifact gets one drafting pass against
  those rules, and the preset puts its short rules at the front of the `report`, `verdict` and
  `brief` lists, ahead of any layer's. READMEs, docs pages and code comments get the full draft,
  audit and rewrite pass through the packet's conventions.
- `rules.<artifact>`: plain sentences for whoever writes that artifact. Rules **stack** like
  prompt overrides: every layer's list is appended in layer order, and no layer removes one.
- `checks.<artifact>`: what a script can check; only `packet` has checks. Checks **replace**
  key by key, `terms` whole; `0` or `false` turns a preset's check off. `terms` maps the one
  approved term to the words that must not stand in for it.

Artifacts: `packet`, `plan`, `brief`, `report`, `verdict`, `ticket_comment`, `pr_body`.
Resolve once per dish with `brigade-config writing --json`, which prints
`{ preset, presetFile, rules, checks }`. Each rule set goes only to the agent that writes
that artifact: `report` to the cook, `verdict` to the inspector, `brief` to the scout, and
`packet`, `plan`, `ticket_comment`, `pr_body` to you. An agent never pays context for rules
it does not use, and never follows rules meant for another artifact. When the Planner
dispatches an agent directly rather than through a workflow, it appends the resolved rules for
that agent's output artifact (`rules.report`, `rules.verdict` or `rules.brief`) the way the
workflows do.

## Turn budgets

The `budgets` block drives `hooks/turn-budget.mjs`, a PostToolUse hook that warns a running
brigade subagent as it nears the `maxTurns` in its agent file. It covers the plugin's own agents
and any user-level or project-level agent that the `models` map names, sized from its own file.
The hook looks for that file in the `.claude/agents` folders from the agent's working folder up
to its checkout root, then in the main checkout, then in the user's agents folder, the order
Claude Code uses. On the first tool call it sends a `Turns available:` notice, unless a warning
claims that call. The block goes in any JSON layer; keys merge one by one. Config is read from
the checkout the agent runs in; a clone that config does not name is also looked up in the main
checkout's config, so a local-only setting there still covers item worktrees. In a repo with a
bare or separate git folder, the main checkout comes from the session's project folder when that
folder shares the git folder. Counting and notices stay exact when tool calls run in parallel,
with no lock files: each notice goes out once.

The execute workflow starts each item agent's prompt with a `Brigade station: <id>` line. The
hook reads that line from the agent's transcript and uses that station's `models` map and
budgets. Without the line, a clone takes the default budgets when the default `models` map names
it, and otherwise those of the first station, in name order, whose map does.

```json
{ "budgets": { "enabled": true, "softFraction": 0.75, "finalReserve": 3 } }
```

`softFraction` (above 0, below 1) sets the wrap-up warning at `ceil(maxTurns * softFraction)` tool
calls; `finalReserve` (integer, at least 1) sets the final warning at `maxTurns - finalReserve`;
`enabled: false` silences the notice and both warnings. The notice and each warning fire once per
agent, also when its tool calls run in parallel, and the count stays exact. When the budget leaves
no room for a wrap-up warning, the notice names only the final warning and the wrap-up warning is
skipped. The budget counts tool calls, which are at least the turns, so a warning never comes late.
It is Claude Code only: Codex hook parity is unverified. Each warning also appends a line to
`.brigade/state/turn-budget.jsonl` when `.brigade/` exists. The first-call notice is not logged.
`doctor` rejects out-of-range values.

## Red team and PR template

Two blocks drive the handoff red team and the PR description (`HANDOFF.md` § 3 and § 4).
Both go in any JSON layer. Objects merge key by key. Lenses, severities, sections and
`prTemplate.validation` merge by `id`: a later entry patches the one with its id,
`"enabled": false` switches it off, and a new id is appended.

```json
{
  "review": { "redTeam": {
    "lenses": [{ "id": "concurrency", "enabled": false },
               { "id": "migrations", "title": "Migrations", "lens": "Stored data a deploy leaves half moved." }],
    "reviewerOrder": ["claude", "codex"],
    "reviewers": { "cursor": { "enabled": false } }
  } },
  "prTemplate": {
    "sections": [{ "id": "screenshots", "enabled": false }],
    "validation": [{ "id": "e2e", "run": "npm run e2e", "paths": ["web/**"] }],
    "uiPaths": ["web/src/**"],
    "size": { "maxChangedLines": 600 }
  }
}
```

`review.redTeam`:

- `required`: `true` (default) makes a clean verdict or a human override a condition of a
  ready PR. `false` makes the review advisory; the PR may record n/a with a reason.
- `lenses`: what the find pass hunts for. Seven by default: `correctness`, `failure`,
  `security`, `concurrency`, `compatibility`, `tests`, `scope`. Each is `{ title, lens }`.
  The active station's `review.lenses` (`STATIONS.md`) are added after them; a station lens
  with the same id replaces the red-team one.
- `severities`: `error` blocks, `warning` is fixed or recorded as a decision, `note` is advice.
- `findingFormat` (`compiler` or `plain`) and `ruleNamespace` shape each finding line.
- `reviewerOrder` and `reviewers.<tool>`: `{ name, bin, model, securityModel, find, review,
  verify, enabled }`. `bin` is
  looked up on PATH; a tool that is not installed is skipped. Commands take `{base}`,
  `{head}`, `{brief}`, `{findings}`, and `{briefDir}` / `{findingsDir}` (the folders holding
  those two files, outside the delivery worktree, which the default Claude verify grants with
  `--add-dir`); `verify` must take `{findings}`. At least one pass must
  run in a Claude session, meaning its command invokes the `claude` executable, whatever the
  reviewer's id: the program word must have basename exactly `claude`, after leading
  `NAME=value` assignments and the wrappers `env`, `timeout`, `nice`, `command` and `exec`, or
  behind `npx` / `bunx` naming `claude` or `@anthropic-ai/claude-code`. `brigade-pr redteam`
  exits 1 when Codex or another tool would review alone, and `doctor` rejects a reviewer
  command that runs `claude` with a haiku-class `--model` (only the model argument is read,
  never prompt text). `{model}` in a command is `model` (`sonnet` for Claude), or `securityModel`
  (`opus`) when `brigade-risk` marks the range security-relevant or `redteam --security` says so;
  Brigade fills the model only there, never reading it out of a command, so `redteam` warns on a
  security range about a Claude command without `{model}`. `review` is the
  review pass: it must read `{brief}`, and the first installed reviewer whose `review` runs Claude
  does it. `securityModel` always wins on a security range, so raise it too when you raise `model`.
  The default find commands for Codex and Claude Code use their own reviewers and do not read the
  brief, so custom lenses reach the review pass, and reach the find pass only through a command
  that reads `{brief}`, such as
  `codex exec "Find pass. Read {brief}, then review git diff {base}...{head} through every lens in it." < /dev/null`.

`prTemplate`:

- `sections`: `{ title, kind, required, requiredWhen, hint }`; `kind` is `text`, `stack`,
  `validation`, `screenshots` or `review`; `requiredWhen: "ui"` requires it only for a UI
  change. The `stack` and `validation` sections, and `review` while the red team is
  required, cannot be switched off or made optional.
- `validation`: `{ run, required, paths }` per command whose output the PR must carry; a
  command with `paths` is required only when a changed file matches. Empty means every
  `gate` command is required.
- `uiPaths`: globs; a change to a match needs screenshots, and is ready only after a hands-on
  pass and a product review.
- `size`: `maxChangedLines` (400), `maxStackDepth` (5), `enforce` (`error` or `warning`),
  `exclude` (globs not counted).

`brigade-pr` reads both through `brigade-config` and refuses to run while `doctor` reports a
problem in either.