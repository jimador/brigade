---
title: Configuration
description: Where Brigade reads its settings, every key you can set, and how to see which layer won.
---

Brigade runs with no configuration at all. When you want to change how it behaves, this page
shows where each setting lives, what every key does, and how to check which value won.

## How the layers stack

Settings come from these layers. Later layers win, key by key, so you can change one thing
without restating everything above it.

| # | Layer | File | Committed? | Scope |
| --- | --- | --- | --- | --- |
| 1 | defaults | shipped with the plugin | n/a | what Brigade does with no config |
| 2 | config.md | `.brigade/config.md`, `## Repo` section | no | only `tier`, `main_branch`, `verification_gate` and `station` |
| 3 | global | `~/.brigade/config.json` | no | you, every repo |
| 4 | `/config` | the plugin's **Default station**, **Store folder** and **Store disk budget** rows | n/a | only `station`, `store.root` and `store.budgetGb` |
| 5 | team | `brigade.config.json` at the repo root | yes | everyone in this repo |
| 6 | local | `.brigade/config.local.json` | no | you, this repo |

Each JSON location can also hold a station file, `config-<id>.json` beside its base file, that
merges right after that base file when station `<id>` is active. See [Stations](#stations).

### Stations

A station is a kind of work and the settings that suit it, kept as a profile of this same
config, the way Spring profiles work. Beside any base file you can put a station file
`config-<id>.json` with the keys that change for that station, and an optional guidance file
`config-<id>.md` that the Planner reads as a companion:

| Location | Station file | Guidance file |
| --- | --- | --- |
| plugin defaults | `<plugin>/config/config-<id>.json` | `<plugin>/config/config-<id>.md` |
| global | `~/.brigade/config-<id>.json` | `~/.brigade/config-<id>.md` |
| team | `<repo>/brigade.config-<id>.json` | `<repo>/brigade.config-<id>.md` |
| local | `.brigade/config.local-<id>.json` | `.brigade/config.local-<id>.md` |

The built-in `code` station is the defaults, so a repo with no station configured runs exactly
as before. The plugin also ships `java`, `python`, `typescript` and `kotlin` stations that only
add to code, and `home` and `lights` stations whose work is text in git. The full
field list, kinds, packets and handoff are in [Stations](stations.md) and
[`skills/brigade/STATIONS.md`](../skills/brigade/STATIONS.md).

**Which station is active.** The first of:

1. `--station <id>` or `--station=<id>` on any `brigade-config` command
2. the `BRIGADE_STATION` environment variable
3. a `station` key, merged from these sources, weakest first: the defaults (`code`),
   `- station: <id>` under `## Repo` in `.brigade/config.md`, `~/.brigade/config.json`, the
   **Default station** row in the plugin's `/config` menu, `brigade.config.json`, and
   `.brigade/config.local.json`
4. `code`

The `/config` row is your personal pick and sits with your global file: a station committed in
`brigade.config.json` still wins in that repo, and `BRIGADE_STATION` or `--station` win over
the menu. The menu offers a fixed list, so a team's own stations are chosen in config files,
not the menu. The menu's own default, `code`, counts as no pick, so it never hides a station
your repo config names.

**How values merge.** Sources merge weakest first: `defaults`, `defaults:<id>`, config.md,
`global`, `global:<id>`, the `/config` row, `team`, `team:<id>`, `local`, `local:<id>`, then
environment variables and `--set`. A station file merges right after its own base file, so a
later base file beats an earlier station file: a team's `maxParallel` beats your personal
station's. After everything merges, the whole result is checked, so a team or local file that
adds one field to a station kind is fine, but a kind left with no `agent`, or an empty `gate`,
fails.

A personal station in global, `~/.brigade/config-media.json`:

```json
{ "maxParallel": 2 }
```

The same station tuned for one repo, `.brigade/config.local-media.json`, and picked there in
`.brigade/config.local.json` with `{ "station": "media" }`:

```json
{ "maxParallel": 1 }
```

```bash
brigade-config stations                 # every station found, its files, and the active one
brigade-config station show media       # the station's resolved values, each with its origin
brigade-config station guidance media   # the stacked guidance files
brigade-config resolve --origins        # every value with the source and file that set it
```

Details people trip over:

- A station id is letters, digits, `-` and `_`, starting with a letter or digit, and must
  match the file name exactly, case included.
- A `station` key inside a station file does not change the pick; `doctor` reports it.
- `doctor` fails a picked id with no station file at any location, a file that is not a JSON
  object, an unknown key, a prototype key or a wrong type, and names the file.
- `--station` with no value exits 2 and prints a usage line.
- Relative paths in a station file (a template, a prompt, a script) resolve against the folder
  of the file that set them.
- Tools and agents read station values only from `brigade-config`, never from the files.

`brigade-config` answers every question about the stack at zero model tokens. Reach for it
before asking Claude to read config files.

```bash
brigade-config resolve          # merged settings, with the winning layer per key
brigade-config layers           # which layer files exist, in precedence order
brigade-config get tier         # one value, and the layer that set it
brigade-config doctor           # validate every layer
brigade-config prompts          # prompt override stacks, by role
brigade-config writing          # writing rules and checks per artifact
```

The helpers live in the plugin's `scripts/` folder and are not on your PATH. Inside a session
Brigade calls them as `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config"`, and the SessionStart
hook prints that folder. `/brigade:config` prints the same picture inside a session.

## Board wiring versus fleet behavior

Two kinds of file, two jobs.

`.brigade/config.md` is markdown, per repo, never committed. The onboarding interview
(`/brigade:onboard`) writes it from
[`skills/brigade/templates/config.md`](../skills/brigade/templates/config.md). It holds the
board wiring: the ticket source and transport, the board id, your identity on the board,
property names, the status mapping, and a `## Repo` section with repo facts.

The JSON layers hold fleet behavior: tier, agents per role, parallelism, thresholds, context
sources, review and PR settings, writing rules and prompt overrides. They are optional.

`brigade-config` reads four keys from the `## Repo` section of `config.md` as layer 3:
`tier`, `main_branch` (as `mainBranch`), `verification_gate` (as `gate`) and `station`. Any
JSON layer beats them. Unfilled template placeholders are ignored, so the layers below still show through.

### Repo keys in config.md

| Key | Read by | What it does |
| --- | --- | --- |
| `main_branch` | `brigade-config` | the line delivery branches are cut from |
| `tier` | `brigade-config` | the repo's default tier |
| `verification_gate` | `brigade-config` | the commands every cook runs and pastes output from |
| `station` | `brigade-config` | picks the active station; default `code` |
| `roadmap_dir` | `/brigade:roadmap` | where roadmap folders live; default `.brigade/roadmaps` |
| `test_convention` | the Planner | one line on how tests are written here |
| `remote_pr` | the Planner | `false` stops handoff at a local branch |
| `graphite_restack`, `graphite_platform` | the Planner | Graphite stacking, both off by default |

`roadmap_dir` is read once at the start of a `/brigade:roadmap` session, and every roadmap
folder sits at `<roadmap_dir>/<slug>/`. See [Roadmaps](roadmap.md).

## Fleet shape

```json
{
  "tier": "two-star",
  "plannerModel": null,
  "mainBranch": "main",
  "maxParallel": 4,
  "gate": ["bun run types", "bun test"],
  "worktreeRoot": null,
  "remotePr": true,
  "workingMemory": true
}
```

- `tier`: `three-star`, `two-star` or `one-star`. Sets model spend per dish; see
  [Tiers](tiers.md). Saying "brigade heavy" or "brigade light" beats it for one dish.
- `plannerModel`: the model the Planner session should run on, as a model alias or full id
  (`fable`, `opus`, `sonnet`, `haiku`, `claude-...`), never an agent type. `null` takes the
  tier's planning row.
- `mainBranch`: the line delivery branches are cut from.
- `maxParallel`: how many cooks run at once. Lower it on a laptop or with a slow test suite.
- `gate`: the verification commands every cook must run and paste real output from.
- `worktreeRoot`: where the delivery and item worktrees go.
  `null` is the default and means `.brigade/worktrees` in the repo.
  A relative path or `~` resolves against the repo, and `brigade-config get worktreeRoot`
  prints the absolute path execute uses. `doctor` rejects a root inside `.git` or equal to
  the repo root.
  Set it when the repo lives on a slow or size-capped volume.
- `remotePr`: `false` stops handoff at a local integration branch instead of a PR.
- `workingMemory`: `false` turns off the ledger the execute workflow attaches to heavy items
  and rework attempts, at every tier.

## Policy

```json
{
  "policy": {
    "scoutCap": null,
    "planCheck": null,
    "retro": null,
    "heavyShareWarn": 0.2,
    "plannerContextBudget": 120000
  }
}
```

`null` takes the tier's value. Set a key to decouple it from the tier, for example to keep
cheap cooks but always run the adversarial plan check on a repo where a bad decomposition is
expensive.

- `scoutCap`: the most scouts dispatched per research round.
- `planCheck`: `always`, `triggers` or `never`.
- `retro`: how often the analyst pass runs.
- `heavyFirst`: `true` sends every first attempt to the heavy cook, the old three-star ladder.
  Unset or `false` cooks first on the standard cook at every tier, and three-star retries on
  the heavy cook.
- `heavyShareWarn`: the share of `heavy` items above which the decomposition is probably
  too coarse.
- `plannerContextBudget`: the context size, in tokens, past which a planner finishes its wave,
  writes `state/planner.md` and resumes in a fresh session. A whole number from 20000 to 200000.
  `brigade-status` prints the session's size and a nudge once it is over.

## Agents per role

```json
{
  "models": {
    "scout": null,
    "cook": null,
    "cookRetry": null,
    "cookHeavy": null,
    "inspector": null,
    "analyst": null,
    "design": null,
    "designer": null,
    "steward": null,
    "busser": null,
    "proxy": null,
    "proxyHeavy": null
  }
}
```

Each key takes an agent type: the name the Agent tool dispatches, such as
`brigade:brigade-cook` or one of your own agents. `null` keeps the shipped agent. This is the
seam for a team-specific reviewer, a domain-trained cook or a cheaper steward, with no edit
to the workflow scripts.

The tier still sets the escalation ladder; these keys only decide which agent fills each rung.

| Key | Rung | Default |
| --- | --- | --- |
| `cook` | first attempt at every tier | `brigade:brigade-cook` |
| `cookRetry` | retry after an inspector FAIL at two-star and one-star | the same agent as `cook` |
| `cookHeavy` | the heavy rung everywhere, the three-star rework attempts, and every attempt when `policy.heavyFirst` is true | `brigade:brigade-cook-heavy` |

The `models.busser` key picks the agent for the cleanup role; `null` keeps `brigade:brigade-busser`. The busser is not in any tier ladder.

| Key | Role | Default |
| --- | --- | --- |
| `busser` | `models.busser`: cleanup of finished dishes (see [Busser](#busser)) | `brigade:brigade-busser` |
| `proxy` | `models.proxy`: the proxy rung of a station kind that runs a local job from a recipe | `brigade:brigade-proxy` |
| `proxyHeavy` | `models.proxyHeavy`: the heavy proxy rung, for recipes that need judgement about which allowed correction to apply | `brigade:brigade-proxy-heavy` |

A kind routes to a proxy when its `agent` is `brigade:brigade-proxy` (or its heavy rung is `brigade:brigade-proxy-heavy`); `models.proxy` and `models.proxyHeavy` then pick the agent that fills each rung. A proxy only measures against its recipe's thresholds, so it may run on haiku; it never fills a reviewer role.

Point `cookRetry` at a stronger agent to make the retry rung a real escalation instead of a
second roll of the same dice. The three-star ladder is `cook`, then `cookHeavy` twice, so it ignores `cookRetry`; pointing
`cook` at a cheap model makes every first attempt cheap at every tier.

Every verdict comes from a sonnet-class or stronger reviewer. `doctor` rejects a haiku-class
name in `models.inspector`, and a `brigade:<name>` agent whose agent file sets `model: haiku`.

Every Brigade agent except the steward picks its own model in its frontmatter. The steward is
a general-purpose agent with no model of its own, so Brigade pins it to `sonnet`. Without
the pin it would inherit the session's model, and a dish planned on the top-tier model would
run its `git worktree add` calls there too. Point `steward` at your own agent and the pin
drops away.

## Busser

```json
{
  "busser": { "warnScratchMb": 500, "staleLeaseHours": 24 }
}
```

The busser clears finished dishes (see [Architecture](architecture.md#the-busser)). It reads everything through `brigade-config`'s resolved config.

| Key | Scope | Default | Meaning |
| --- | --- | --- | --- |
| `busser.warnScratchMb` | global | `500` | `brigade-status` hints at `/brigade:busser` when finished dishes hold more scratch than this |
| `busser.staleLeaseHours` | global | `24` | a finished dish's own lease is freed once its last heartbeat is older than this |
| `busser.keepScratchDays` | per station | `0` | scratch younger than this many days is kept (reason: retention) |
| `busser.diskBudgetGb` | per station | `null` | the budget the used-percentage is measured against; `null` uses the share of the disk in use |

A station can set the last two (`busser.keepScratchDays` and `busser.diskBudgetGb`). `doctor` checks all four are non-negative numbers and that `diskBudgetGb` is `null` or above 0.

## Circuit breaker

```json
{
  "circuitBreaker": { "maxLadderExhausts": 2, "maxTotalFails": 4 }
}
```

How much failure a run absorbs before it stops and hands back to you. Repeated failures
usually mean the plan's premises were wrong, so the defaults are deliberately impatient.
Raise them only when you know the suite itself is flaky.

## Turn budgets

```json
{ "budgets": { "enabled": true, "softFraction": 0.75, "finalReserve": 3 } }
```

A PostToolUse hook (`hooks/turn-budget.mjs`) tells a running Brigade subagent its turn budget on
its first tool call (unless a warning claims that call), then warns it as it nears the
`maxTurns` in its agent file, so it can plan around the real limit and wrap up and report
instead of stopping mid-task. It covers the plugin's own agents and any user-level or
project-level agent that the `models` map names for a role, sized from its own file. The hook
looks in the `.claude/agents` folders from the agent's working folder up to its checkout root,
then in the main checkout, then in the user's agents folder, the order Claude Code uses. An item
agent from the execute workflow names its station on a `Brigade station: <id>` line in its
prompt, and the hook sizes it by that station's `models` map and budgets. Without that line, a
clone takes the default budgets when the default `models` map names it, and otherwise those of
the first station, in name order, whose map does. In a repo with a bare or separate git folder,
the main checkout comes from the session's project folder when that folder shares the git
folder. `softFraction` (above 0, below 1) sets the wrap-up warning at that share of `maxTurns`.
`finalReserve` (an integer of at least 1) sets the final warning that many tool calls before the
cap. `enabled: false` silences the notice and both warnings. The notice and each warning fire
once per agent, also when its tool calls run in parallel, and the count stays exact. If the
budget leaves no room for a wrap-up warning, the notice names only the final warning and the
wrap-up warning is skipped. This hook is Claude Code only.

## Graphite

```json
{ "graphite": { "restack": false, "platform": false } }
```

Both off by default. See [`skills/brigade/GRAPHITE.md`](../skills/brigade/GRAPHITE.md).

## Knowledge base

```json
{
  "kb": {
    "enabled": true,
    "cli": "your-kb-cli",
    "search_args": ["search", "--tags", "brigade,heuristic,active,station-{station}", "--json", "--limit", "50"],
    "ingest_args": ["ingest", "--tags", "brigade,heuristic,active,station-{station}"]
  }
}
```

Optional. When `enabled` is true and `cli` is on your PATH, Brigade runs it to pull
cross-repo heuristics at dish start and to file new ones at retro. When the CLI is missing,
Brigade skips it silently, so no vendor is ever required. Without a knowledge base,
heuristics collect in `.brigade/LEARNINGS.md`, and a team may commit them to
`skills/brigade/policies/heuristics.md`.

A comma-separated tag segment that holds `{station}` keeps a station's lessons apart from code
lessons. `brigade-config` fills it in for the active station: the station's `knowledge.tag`
when it sets one, otherwise the segment with the station id in place of `{station}`, so
`station-{station}` becomes `station-lights` on a `lights` station. On the code station the
segment is dropped with its comma, leaving `brigade,heuristic,active`. It works the same in a
joined `--tags=...` argument. An unknown station is an error (`resolve --json` reports
`valid: false`), and arguments with no placeholder are passed as written. Every reader gets the
expanded arguments from `brigade-config resolve --station <id> --json` or `get kb.search_args`.

## Leases

```json
{ "leases": { "staleAfterMinutes": 60 } }
```

Resource leases are the holds runs take on shared things such as a GPU, a render slot or a
budget (see `brigade-coord` in [Scripts](scripts.md#brigade-coord)). A lease never expires on
its own, so a run that died keeps its hold until someone proves it dead and releases it.

| Key | Default | Meaning |
| --- | --- | --- |
| `leases.staleAfterMinutes` | `60` | `brigade-status` adds `(stale)` to a hold whose run has not written a heartbeat for longer than this many minutes. A hint only; nothing is released. |

`doctor` fails a value that is not a number above 0.

## Context sources

Prior art pulled in before decomposition. Sources merge by `id`, so a later layer can retune
or disable one without restating the list.

```json
{
  "contextSources": [
    {
      "id": "repo-conventions",
      "type": "static-file",
      "enabled": true,
      "path": "docs/conventions.md",
      "preflight": ["research", "decompose"]
    }
  ]
}
```

- `type`: `static-file`, `mcp`, `skill` or `command`.
- `enabled`: `false` in a later layer switches off a source an earlier layer added.
- `localOnly`: never used by agents that run outside your machine.
- `preflight`: which phases pull this source.

Every source soft-fails: an unreachable MCP server or a missing file is logged, never fatal.
The Planner writes the gathered digest to `.brigade/dishes/<slug>/CONTEXT.md`.

## Resource leases

```json
{
  "leases": { "waitMinutes": 30 },
  "resources": [{ "name": "gpu", "kind": "capacity", "limit": 1, "unit": "slots" }]
}
```

Some work needs a scarce thing that several dishes share: a GPU, a render slot, a spending
budget. A station lists those in `resources` (`kind` is `mutex`, `capacity` or `budget`),
and a plan adds its own budgets, approved with the plan. Each plan item names the resources it
uses. Execute then never runs items past a resource's capacity or budget, and the cook running
an item holds a `brigade-coord` lease, so other dishes see the hold.

| Key | Default | Meaning |
| --- | --- | --- |
| `leases.waitMinutes` | `30` | how long an item waits for a resource other dishes hold before execute reports it blocked |

Waiting on another item of the same dish never times out, since that item always finishes. A
budget that runs out blocks only the items that draw on it; the rest of the dish carries on,
and nobody is asked for more budget mid-dish. `doctor` rejects a `waitMinutes` that is not a
number above 0. `brigade-coord res-status` shows every resource, what is left and who holds it
(see [Scripts](scripts.md#brigade-coord)).

## Review compare

`review.compare` tunes champion review, where a station kind's `compare` judges new work
against the current best (see [Stations](stations.md)).

```json
{ "review": { "compare": { "critics": null, "gating": false, "scoreRecord": null } } }
```

- `critics`: how many comparative critics run. `null` (the default) runs one per station
  review lens; otherwise a whole number, 1 or more.
- `gating`: whether the judge's outcome gates a promotion. `false` (the default) keeps the
  judge advisory and marks every promotion "judge unvalidated".
- `scoreRecord`: the path to a saved passing `brigade-judge-score` output, or `null`. A
  relative path resolves against the folder of the file that sets it; one from the
  environment or `--set` resolves against the repo root.

Only the operator sets `gating`, and only after a scored judge benchmark passes
(`brigade-judge-score`). Set it in `~/.brigade/config.json` or `.brigade/config.local.json`,
never in the committed `brigade.config.json` or a station file. `doctor` prints a note,
never a failure, when `gating` is true and `scoreRecord` is unset, missing, or not a passing
output, and when a committed or shipped file turns `gating` on.

Every comparison judge is a reviewer, so `doctor` rejects a `compare.agent` or
`compare.fallback.agent` on a haiku-class model: by its name, its `models` entry, or the
`model:` in its shipped agent file. A `compare.command` has no model class and passes.

## Review dimensions

`review.dimensions` follows the same merge-by-`id` shape for the eight lenses of
`/brigade:review`: `correctness`, `tests`, `architecture`, `maintainability`, `reuse`,
`duplication`, `security` and `product`.

```json
{ "review": { "dimensions": [{ "id": "security", "enabled": false }] } }
```

`enabled: false` turns off a built-in dimension, patching `title` or `lens` retunes it, and
an `id` outside the built-in set is added as a custom dimension. See [Reviews](reviews.md).

## Red team and PR template

`review.redTeam` sets the handoff red team: the lenses its find pass hunts through, the
severities, and the tools for each pass with their commands and the order they are tried in.
`prTemplate` sets the PR description: its sections, the commands whose output it must carry,
the paths that count as a UI change, and the size limit per layer. Lenses, severities,
sections and validation commands merge by `id`.

```json
{
  "review": { "redTeam": { "lenses": [{ "id": "concurrency", "enabled": false }] } },
  "prTemplate": { "sections": [{ "id": "screenshots", "enabled": false }], "size": { "maxChangedLines": 600 } }
}
```

Each reviewer's `{model}` is its `model`, or its `securityModel` for a security-relevant range.
At least one red-team pass must run in a Claude session, and `doctor` rejects a reviewer
command that names a haiku-class `--model`. `scripts/brigade-pr` reads both blocks at handoff,
at zero model tokens:

```bash
brigade-pr redteam --base main --brief <file> --json   # head, range, find, review and verify commands
brigade-pr template                                    # the PR body skeleton
brigade-pr check <body-file> --base main               # before the body is published
brigade-pr check --pr 123 --ready                      # before the PR leaves draft
brigade-pr size --base main                            # changed lines in this layer
```

Every key and its default is in
[`skills/brigade/CONFIG.md`](../skills/brigade/CONFIG.md) under Red team and PR template.

## Store

```json
{ "store": { "root": ".brigade/store", "budgetGb": 50 } }
```

The artifact store keeps large outputs, such as renders, frames and datasets, out of git, as
plain files with a manifest ([`brigade-store`](scripts.md#brigade-store)). Every worktree of a
repo shares one store.

| Key | Default | Meaning |
| --- | --- | --- |
| `store.root` | `.brigade/store` | The store folder. A relative path is read from the main checkout and `~` is your home folder. It may sit outside the repo. `brigade-config get store.root` prints the absolute path. |
| `store.budgetGb` | `null` | The disk the store may use, in GB. `brigade-store du`, `brigade-status` and the busser measure against it and warn at 90%. `null` sets no budget. |

A station can set its own budget as `storage.budgetGb` in its profile, and that wins over
`store.budgetGb` while the station is active. You can also set the folder and the budget in
the plugin's `/config` menu (**Store folder** and **Store disk budget**); like the station row,
they sit after your global file and before the repo's files.

`doctor` fails an unknown `store` key, a root that is the repo itself or sits inside `.git`,
and a budget that is not `null` or a number above 0. `brigade-store put` also refuses a root
that holds files git tracks.

## Writing rules

The `writing` block says how each artifact Brigade writes should read.

```json
{
  "writing": {
    "preset": "ste-80",
    "rules": { "ticket_comment": ["Write at most five sentences."] },
    "checks": { "packet": { "terms": { "work item": ["task", "slice"] } } }
  }
}
```

- `preset`: `none` (the default) or `ste-80`, a set of short-sentence rules the Planner
  writes packets to. A later layer replaces it.
- `rules.<artifact>`: plain sentences for whoever writes that artifact. Rules stack like
  prompt overrides: every layer adds, none removes.
- `checks.packet`: what a script can check on a packet. Checks replace key by key, and `0`
  or `false` turns one off. `terms` maps the one approved term to the words that must not
  stand in for it.

The artifacts are `packet`, `plan`, `brief`, `report`, `verdict`, `ticket_comment` and
`pr_body`. Each rule set reaches only the agent that writes that artifact.

## Prompt overrides

Short additions go inline; anything longer goes in a file. Both are covered in
[Overrides](overrides.md).

```json
{
  "prompts": {
    "cook": { "append": ["Never reformat lines the packet did not ask you to change."] }
  }
}
```

## Copy a starter file

Ready-to-copy files for each JSON layer:

- [`config.global.example.json`](../skills/brigade/templates/config.global.example.json)
- [`config.team.example.json`](../skills/brigade/templates/config.team.example.json)
- [`config.local.example.json`](../skills/brigade/templates/config.local.example.json)

## Validate before you commit

```bash
brigade-config doctor
```

`doctor` catches unparseable JSON, unknown top-level keys, bad enum values (`tier`,
`policy.planCheck`, context-source `type`), a `maxParallel` that is not a positive integer,
a non-boolean `workingMemory`, out-of-range `budgets`, a haiku-class reviewer, `kb.enabled`
with no `kb.cli`, duplicate or id-less context sources, `static-file` sources whose path does
not exist, and every bad red-team, PR template or writing setting. It exits 1 when anything
is wrong, so it works in a pre-commit hook or CI. It also prints advisory notes that never
fail, such as a resolved tier of three-star.
