---
title: Scripts
description: Reference for the helper scripts Brigade runs at zero model tokens, with every subcommand, flag, exit code and an example.
---

Brigade does its mechanical work with small scripts instead of model calls: reading state, resolving config, checking artifacts, holding leases, gating scope and PR descriptions. This page lists each one with its synopsis, flags, exit codes and an example.

## How to run them

The scripts live in the plugin's `scripts/` folder. They are not on your `PATH`. Inside a Claude Code session the plugin root is in `CLAUDE_PLUGIN_ROOT`, so commands, skills and agents call them like this:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-status"
```

From your own terminal, set the variable to the plugin's install folder first, or use the full path:

```bash
CLAUDE_PLUGIN_ROOT=/path/to/brigade
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate" .brigade/dishes/acme-42
```

What they have in common:

- **Zero model tokens.** Every script here except `brigade-eval` is plain Node or shell. Nothing calls a model.
- **No dependencies.** Node scripts use only the standard library. `brigade-status --json` is the one path that needs `jq`.
- **They find the repo for you.** Most look for the repo in `BRIGADE_PROJECT_DIR`, then `CLAUDE_PROJECT_DIR`, then `CODEX_PROJECT_DIR`, then the nearest folder above the current one that has a `.brigade/` folder, then the git top level.
- **`--json` for machines.** Most scripts print short text by default and structured JSON with `--json`.

## At a glance

| Script | What it answers |
| --- | --- |
| [`brigade-status`](#brigade-status) | What state are the dishes, worktrees and retros in? |
| [`brigade-config`](#brigade-config) | What settings win, from which layer, and are they valid? |
| [`brigade-validate`](#brigade-validate) | Do these artifacts match their schemas? |
| [`brigade-coord`](#brigade-coord) | Who holds this dish, and which paths are leased? |
| [`brigade-evidence`](#brigade-evidence) | What does a verification command actually prove? |
| [`brigade-job`](#brigade-job) | Is a background job still running, and how did it end? |
| [`brigade-risk`](#brigade-risk) | Should this change escalate? |
| [`brigade-scope`](#brigade-scope) | Did an item change only the files its packet lists? |
| [`brigade-rehearse`](#brigade-rehearse) | Will this plan survive dispatch? |
| [`brigade-plan-view`](#brigade-plan-view) | What does this plan look like as a page? |
| [`brigade-pr`](#brigade-pr) | Is the PR description complete, the layer small, the red team set up? |
| [`brigade-onboard`](#brigade-onboard) | Is this repo set up for the installed version? |
| [`brigade-roadmap`](#brigade-roadmap) | Is this roadmap sound, and what gets drilled next? |
| [`brigade-roadmap-view`](#brigade-roadmap-view) | What does this roadmap look like as a page? |
| [`brigade-eval`](#brigade-eval) | Do the skills and agents still answer their eval cases? |
| [`brigade-bundle`](#brigade-bundle) | Are the generated workflow files up to date? |
| [`brigade-busser`](#brigade-busser) | What can be cleared from finished dishes, and how much space is that? |

## brigade-status

A snapshot of dish state for context injection: config pairs, the service tier, each dish's items and their status with totals, report files, the Planner's live ledger, efficiency numbers from analyst retros, worktrees, stale worktrees with a cleanup command, and the latest learnings headers. `/brigade:status` is built on it.

```text
brigade-status [--json]
```

- `--json`: structured output for tooling. Needs `jq`.

Exit codes: 0 normally, including when the repo has no `.brigade/` (it prints nothing, or `{"brigade": false}` with `--json`). 1 when `--json` is asked for and `jq` is missing.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-status" --json
```

## brigade-config

Resolves the layered configuration: the built-in defaults (`config/config.json` in the plugin), then `.brigade/config.md` (only `tier`, `verification_gate`, `main_branch` and `station` from its `## Repo` section), then `~/.brigade/config.json`, then the plugin menu's station (`BRIGADE_USER_STATION`, shown as `userConfig`), then `brigade.config.json`, then `.brigade/config.local.json`. Later layers win key by key. A station is a profile of the same config: each location can hold a station file beside its base file (`config-<id>.json` in the plugin and `~/.brigade`, `brigade.config-<id>.json` at the repo root, `.brigade/config.local-<id>.json`), which merges right after that location's base file. A `.md` file with the same name is guidance for the planner, not config. The station is picked by `--station`, then `BRIGADE_STATION`, then the `station` key in the base files, then `code`. Prompt and agent overrides stack instead: every layer's text is appended in order. See [Configuration](configuration.md) and [Overrides](overrides.md).

```text
brigade-config resolve [--json]
brigade-config get <dotted.key> [--json]
brigade-config layers [--json]
brigade-config prompts [--json]
brigade-config prompt <name>
brigade-config doctor [--json]
brigade-config writing [--json] [--preset <name>]
brigade-config profile-fields
brigade-config stations [--json]
brigade-config station show [<id>]
brigade-config station guidance [<id>]
```

Every command also takes `--station <id>` (or `--station=<id>`) to resolve a station other than the one the layers pick, and `--set <dotted.key>=<value>` (repeatable; the value is JSON when it parses, else a string), which wins over everything. After the files come `BRIGADE_<PATH>` environment variables, bound by the schema: `BRIGADE_MAXPARALLEL=2` sets `maxParallel`, `BRIGADE_MODELS_COOKHEAVY=opus` sets `models.cookHeavy`. Lists and maps do not bind (use `--set`), names the tools use for their own work (such as `BRIGADE_STATION`, `BRIGADE_USER_STATION`, `BRIGADE_HOME`, `BRIGADE_EVAL_*`) never bind, and a name that matches no key is ignored; doctor notes one that nearly matches. Provenance and `origins` name these sources `env BRIGADE_...` and `--set <key>`.

Every file and the resolved config are checked against `schemas/brigade-config.schema.json`, generated from `types/config.d.ts`, so a wrong type, an unknown key or a missing required key fails doctor with the source, the key path and the file. Station asset paths (`packet.template`, `packet.rules`, a kind's `prompt` and `rubric` path) resolve against the folder of the file that set them. `events.sink` is `{ "file": "<path>" }` or `{ "command": ["program", "arg"] }` (no shell); it never blocks the fleet, a failure gives one warning, and doctor refuses a command sink from the committed team files or a shipped station file.

- `resolve`: the merged settings and where each key came from. This is the default when no subcommand is given. `--origins` adds the file behind each source. `--json` prints `config`, `provenance`, `layers`, `origins` (source name to file), `station` (id, how it was picked, its files and guidance files), `valid` and `problems`; that shape is kept stable (see `types/config.d.ts`).
- `get <dotted.key>`: one value and the layer that set it.
- `layers`: which layer files exist, in precedence order.
- `prompts`: the override stacks, by name.
- `prompt <name>`: the resolved override text for one name.
- `doctor`: validates every layer and explains what is wrong. Advisory notes never fail it.
- `doctor` also checks the resolved station profile as one whole, after every layer has merged: each field's shape, unknown fields, a kind with no `id` or `agent`, an empty `gate`, an `apply` with no `dryRun`, a resource kind other than `mutex`, `capacity` or `budget`, a reviewer kind on a haiku-class model, settings whose names nest inside each other, setting values the station does not declare or allow, and overrides that name an unknown setting or would leave the profile broken. So a layer that adds half a kind fails here instead of at dispatch.
- `get stationSettings.<id>.<name>`: the value chosen for one of a station's own settings and the layer that chose it, or the station's declared default (`from: "station default"` with `--json`).
- `profile-fields`: every field a station profile accepts, as dotted names, one per line.
- `stations`: every station any location defines, read from file names, so it never resolves each station in full. `--json` gives each station's id, whether it is active, its files with their source (`defaults:code`, `team:java`), whether a guidance file exists, and the kind ids its files define or change.
- `station show [<id>]`: `resolve --json` for one station. `station guidance [<id>]`: its guidance files, least specific first, each under a marker naming the source.
- `doctor` names the source and file behind each station problem, rejects a station no location defines (the id must match the file name exactly, case included), and rejects a station file that sets `station` itself.
- `writing`: the writing rules and checks for each artifact type. `--preset <name>` (or `--preset=<name>`) picks a preset; the shipped ones are `none` and `ste-80`.

Exit codes: 0 ok. 1 when `doctor` finds problems, `get` can't find the key, or `writing` gets an unknown preset. 2 for a usage or I/O error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" get tier
```

## brigade-validate

Checks dish and roadmap artifacts against [the schemas](artifacts.md): the envelope keys, required keys per type, enum values, plan DAG sanity, plan tables, and body length budgets. `/brigade:validate` runs it with no arguments.

```text
brigade-validate [--json] [--ticket <ticket.md>] [<path>...]
```

What it checks depends on what you pass:

- Nothing: every dish and roadmap under `.brigade/`.
- A markdown file: that artifact.
- A dish folder: `PLAN.md`, `analyst.md`, `DESIGN.md` and the `.md` files in `briefs/`, `reports/`, `research/` and `state/`.
- A roadmap folder: `ROADMAP.md` and the `.md` files in `nodes/`, `batches/` and `briefs/`.
- Any other folder: the `.md` files directly inside it.

Flags:

- `--json`: machine-readable results.
- `--ticket <ticket.md>`: on a markdown board, also checks that the plan carries exactly as many `TP<k>` lines as the ticket's own test plan has items.

Each artifact prints as `ok`, `FAIL` or `warn`, then a count of nonconforming files. Writing checks on packets (from a plan's `writing:` preset) only ever add warnings.

Exit codes: 0 all conforming (warnings allowed), 1 violations found, 2 usage or I/O error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate" --ticket tickets/ACME-42.md .brigade/dishes/acme-42/PLAN.md
```

## brigade-coord

Atomic single-writer leases, shared by Claude and Codex sessions. A lease protects one dish's control plane (or a review or roadmap key), so two sessions never write the same dish. Leases don't expire on a timer: a paused human checkpoint is not proof the owner died. Output is JSON. See [Architecture](architecture.md).

```text
brigade-coord key <source> <ticket-id>
brigade-coord review-key <ref>
brigade-coord acquire <dish> claude|codex
brigade-coord status <dish>
brigade-coord heartbeat <dish> <owner>
brigade-coord release <dish> <owner>
brigade-coord break <dish> --force
brigade-coord recover-lock <dish> --force
brigade-coord list
brigade-coord watch [--runtime <name>] [--interval <seconds>] [--once --state <file>]
brigade-coord preflight <dish> --branch <name> [--json]
brigade-coord path-acquire <dish> <owner> <path>...
brigade-coord path-release <dish> <owner>
brigade-coord path-list
brigade-coord hot-files [--days <n>] [--min <n>] [--json]
```

- `key`: the dish slug for a ticket. Reuses an existing dish whose `PLAN.md` names the same source and ticket, else derives one.
- `review-key`: the slug and lease name for a review ref. `feature/Foo_Bar` becomes `feature-foo-bar`.
- `acquire`: takes the lease and returns an `owner` token. Keep it: `heartbeat`, `release` and the path commands need it.
- `status`: whether a dish is held, and by whom.
- `heartbeat`: refreshes the lease timestamp.
- `release`: drops the lease and the dish's path leases.
- `break --force`: archives a lease someone else holds, for operator-approved recovery. The evidence is kept, not deleted.
- `recover-lock --force`: archives a stuck operation lock. Pass `.path-leases` to clear the shared path-lease lock.
- `list`: every lease.
- `watch`: a change feed of what the other runtime does: leases taken, released or changing hands, and reports landing in dishes this session doesn't hold. The plugin's monitor runs it. `--runtime` names your own runtime (default `claude`), `--interval` sets the poll in seconds (default 5, minimum 2), and `--once --state <file>` runs a single diff against a saved state file.
- `preflight`: before cutting a delivery branch, checks for local and remote branch collisions, an open PR on the branch, files another active dish still has in flight, and two dishes racing for the same branch. A check that can't run (no remote, no `gh`) is reported as unchecked with a reason.
- `path-acquire`: leases repo paths for a dish so no other live dish edits them. Needs the dish lease first. Absolute paths and `..` are refused.
- `path-release`: drops a dish's path leases.
- `path-list`: every dish's leased paths and whether its lease is live.
- `hot-files`: files several dishes changed on the main branch lately. `--days` sets the window (default 30) and `--min` the dish count (default 3).

Dish names must match `[a-z0-9][a-z0-9._-]*`.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Usage error, bad input, or `preflight` found conflicts |
| 2 | Owner token mismatch, `path-acquire` without a held dish lease, or a `preflight` usage error |
| 3 | `acquire` found the lease held, or `path-acquire` found a path another dish holds |
| 4 | No lease to act on, an invalid lease, or an ambiguous existing dish for `key` |
| 5 | Another coordination operation is running on the same lock |

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" acquire acme-42 claude
```

## brigade-evidence

Classifies what a verification command proves, so a green exit never reads as more than it is. Each command gets a kind (`lint`, `typecheck`, `build`, `format`, `check`, `test`) and a scope: `full`, or `targeted` when it names files or uses a narrowing flag such as `--filter`, `--workspace` or `-k`. It inspects the command text only and runs nothing.

```text
brigade-evidence classify [--json] [--station <id>] <command>...
brigade-evidence cover [--json] [--station <id>] --claim <kind>[,<kind>...] -- <command>...
```

- `classify`: kind, scope, targets and narrowing flags for each command.
- `cover`: whether each claimed kind has at least one full-scope command. With no `--claim`, it checks every kind the commands cover.
- `--station <id>`: also classifies by the kinds that station declares as `evidence.kinds` (for example `metric` or `render-check`), read from `brigade-config resolve --station <id> --json`. Each kind has an `id` and a list of `patterns`; a pattern is a case-insensitive regular expression matched against the whole command, so a plain phrase like `job status` works as a substring. Station kinds are tried before the shipped ones. Without the flag, or for a station with no evidence kinds, classification is unchanged.

Exit codes: 0 clean, 1 a claimed kind is missing or only covered by a targeted run, or bad usage.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-evidence" cover --claim test,lint -- "npm test" "npm run lint"
```

## brigade-job

Starts a long job in the background and keeps track of it, so a dish can launch something slow (a build, a benchmark, a data load), end its turn, and come back to a clear answer about how it went. Each job gets its own run folder at `.brigade/dishes/<dish>/runs/<run-id>/` in the main checkout; the script finds the main checkout through git, so a command run inside a linked worktree still uses the main repo's `.brigade/`.

A launch starts a small wrapper process for that one job and returns at once. The wrapper starts the job in its own process group, touches a heartbeat file while the job runs, stops the job when it passes its wall-clock limit, and writes the exit file when the job ends. It is a per-job process, not a daemon: it exits with its job.

```text
brigade-job launch <run-dir> [--max-wall <sec>] [--heartbeat-sec <n>] [--resource <name>]... -- <cmd> [args...]
brigade-job status <run-dir> [--stale-sec <n>]
brigade-job kill <run-dir> [--grace-sec <n>]
brigade-job watch --all [--interval <sec>] [--once] [--count <n>]
brigade-job tab <dish-slug> <tab-id> [--title <text>]
```

- `launch`: checks the run folder's path, creates it, writes `job.json`, starts the wrapper and returns. The command runs as an argument list with no shell. `--max-wall` caps its run time in seconds, `--heartbeat-sec` sets how often the heartbeat is touched (default 15), and `--resource` names something the job holds, such as a GPU. Prints `{"run_dir", "pid", "started", "dish", "cmd_sha256", "already"}`. A run folder that already has a `pid` file is never launched twice: a retried launch prints the recorded values with `"already": true`.
- `status`: prints `{"run_dir", "state", "pid", "exit", "exit_code", "started", "heartbeat_age_sec", "stale_sec", "max_wall_sec", "elapsed_sec", "past_max_wall", "live_child"}`. `live_child` says whether anything besides the wrapper still runs in the job's process group.
- `kill`: stops the job's whole process group: TERM first, then KILL after the grace period (default 5 seconds), and records `killed` as the exit. It only signals a pid that is running this run folder's wrapper, or a group whose wrapper is gone but whose processes live on. A pid that now belongs to something else (a reused pid, or a pid file naming some shell) is refused with exit 3 and `"refused": "command-mismatch"`, and so are pid 1 and the caller's own process group. It never takes a bare pid.
- `watch --all`: scans every run folder in every dish and prints one plain line per state change, such as `brigade-job: acme/build-1 running -> done (exit 0); resume it with brigade-execute resume`. On its first scan it reports runs that are running or stalled, and finished runs whose exit landed after it started. `--once` prints the current state of every run and exits, `--count` stops after that many scans, and `--interval` sets the pause between scans (default 15 seconds). It never writes anything. This is the session monitor: the plugin starts `brigade-job watch --all` when the brigade skill runs, so a job ending turns into a line in the session.
- `tab`: records a Rex terminal tab the dish opened, as a line in the dish's `processes.jsonl`. Nothing ever closes tabs.

`launch`, `status`, `kill` and `tab` print one JSON object and accept `--json`, which changes nothing.

**The run folder.**

| File | What it holds |
| --- | --- |
| `job.json` | The command (`argv`), its working folder, `cmd_sha256` (the sha256 of the argv as JSON), `max_wall_sec`, `heartbeat_sec`, the launch time, the dish and any resources |
| `pid` | The wrapper's pid, which is also the job's process group id |
| `started` | When the wrapper started |
| `heartbeat` | Touched every `heartbeat_sec` while the job runs |
| `child_pid`, `child_command` | The job's own pid and its command line, captured right after it started |
| `stdout.log`, `stderr.log` | The job's output |
| `wrap.log` | The wrapper's own output |
| `exit` | Written once when the job ends: its exit code, `timed-out`, or `killed` |

**The processes.jsonl line.** Each launch appends exactly one line to `.brigade/dishes/<dish>/processes.jsonl`: `{"run_dir", "pid", "started", "dish", "cmd_sha256"}`, plus `"resources"` when `--resource` was given. A `tab` call appends `{"rex_tab", "title", "opened", "dish"}`. Nothing else is written outside the run folder.

**States.**

| State | What it means | What happens to the item |
| --- | --- | --- |
| `running` | The wrapper is alive and the heartbeat is fresh | Nothing yet; wait |
| `done` | The job ended on its own; `exit_code` holds its code | The item reads the code and its evidence as usual |
| `timed-out` | The job passed `--max-wall` and was stopped | The item fails, and the escalation ladder decides any retry |
| `dead` | The job was killed, or the wrapper is gone (or its pid now runs something else) with no exit recorded | The item fails, and the ladder decides any retry. When `live_child` is true, stop the leftovers with `kill` first |
| `stalled` | The wrapper is alive but the heartbeat is older than `stale_sec` (default three heartbeats, at least 60 seconds), confirmed by a second look a moment later | The item fails, and the ladder decides any retry; `kill` the job before relaunching |

Exit codes: 0 ok, 2 usage error or a run folder outside `.brigade/dishes/<dish>/runs/`, 3 `kill` refused to signal.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-job" launch .brigade/dishes/acme-42/runs/bench-1 --max-wall 3600 -- npm run bench
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-job" status .brigade/dishes/acme-42/runs/bench-1
```

## brigade-risk

Decides whether a change escalates, using the policy table in [`skills/brigade/policies/risk-escalation.md`](../skills/brigade/policies/risk-escalation.md). A change escalates when it touches more files than the threshold or any path matches a risk category such as auth, secrets or CI. Paths that match a design-review category are listed separately. Set `BRIGADE_RISK_POLICY` to point at a different policy file.

```text
brigade-risk [--json] --files <path>...
brigade-risk [--json] --range <A..B>
```

- `--files`: the changed paths.
- `--range`: takes the changed paths from `git diff --name-only` over the range.
- `--json`: the full result, including `escalate`, the matches and any design-review matches.

Text output lists each `category  path` match, a `design-review:` line when one applies, the file count against the threshold, and `escalate: yes` or `no`.

Exit codes: 0 evaluated (whatever the answer), 1 the policy file or the git range could not be read, 2 usage error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-risk" --range main...feature/checkout-retry
```

## brigade-scope

Checks the files an item changed against its packet's `files` list in `PLAN.md`. A changed path outside the list is out of scope. A changed path that a `contract: true` item lists is contract-owned, unless the item being checked is itself a contract item. An entry ending in `/` covers everything under that folder.

```text
brigade-scope [--json] [--base <ref>] [--head <ref>] <PLAN.md> <item-slug>
```

- `--base`: the ref to diff from. Defaults to the plan's `delivery_branch`.
- `--head`: the ref to diff to. Defaults to `HEAD`.
- `--json`: the item, refs, changed files, out-of-scope and contract-owned paths, and `ok`.

Exit codes: 0 scope holds, 1 violations found, 2 usage or I/O error (including no base and an unknown item).

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-scope" .brigade/dishes/acme-42/PLAN.md retry-backoff
```

## brigade-rehearse

Runs the pipeline's mechanical checks over a whole plan before anything is dispatched, so a wrong premise or a scope clash shows up while it's cheap to fix. It cooks nothing and changes nothing in your tree. Checks:

- `validate`: every FAIL from `brigade-validate`.
- `premise`: a path marked `(edit)` that is missing at the base, or one marked `(create)` that already exists.
- `owner`: a non-contract item listing a contract item's path.
- `overlap`: two items with no dependency path between them listing the same file.
- `chain`: a file listed by three or more items (warning).
- `risk`: `brigade-risk` escalates an item that isn't `heavy: true`.
- `pin`: test files the item doesn't list mention a file it edits (warning).
- `premise FAIL`: a packet's premise command exits non-zero on the base.
- `verify UNRUNNABLE`: a Verify command fails on the base for a reason the change can't fix.
- `verify incomplete`: a Verify line never ran because the block ended early.

Premise and Verify commands run in a temporary detached worktree of the base, reset before each packet and removed afterwards, with a 60 second limit each.

```text
brigade-rehearse <PLAN.md> [--base <ref>] [--station <id>] [--json] [--no-exec]
```

- `--base`: the ref to rehearse against. Defaults to the plan's `delivery_branch`; when that is unset or doesn't exist yet, it falls back to the main line and prints one `base:` line saying so.
- `--json`: one JSON object per finding, one per line.
- `--no-exec`: skips running premise and Verify commands and prints `premises: skipped`.
- `--station <id>`: reads the station's work-item kinds (`kinds` in `brigade-config resolve --station <id> --json`) and checks that every open item whose `kind` names one of them has a Verify that can run. A shell Verify block is dry-run as for any item and prints `OK <item>`. Without one, the kind's `verify.probe` is run (exit 0 is OK), or else `<verify.runner> --help`; the result is `OK <item>` or `UNRUNNABLE <item>: <reason>`. With no shell block and no `verify.runner`, a kind with `rubric` prints `RUBRIC <item>` (a reviewer judges it, exit unaffected) and any other kind is `UNRUNNABLE`. With `--no-exec` the probe is not run, only the declared runner is checked. Items with no kind, and plans rehearsed without `--station`, behave as before, prose-only Verify included.

Run it from inside the repository the plan describes.

Exit codes: 0 no findings (warnings allowed), 1 findings, 2 usage or I/O error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-rehearse" .brigade/dishes/acme-42/PLAN.md --no-exec
```

## brigade-plan-view

Renders a `PLAN.md` as one self-contained HTML page: dish facts, status counts, a dependency graph, the items table and parked questions. The same plan always gives the same bytes, and the page head names the plugin version that drew it. It prints the path it wrote.

```text
brigade-plan-view [--out <path>] <PLAN.md>
```

- `--out`: where to write. Defaults to `plan.html` next to the plan.

Exit codes: 0 written, 1 the plan has no parseable items, 2 usage or I/O error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-plan-view" .brigade/dishes/acme-42/PLAN.md
```

## brigade-pr

The PR description and the handoff red team. Everything it knows comes from the resolved config (`prTemplate` and `review.redTeam`), so a repo changes sections, lenses or review tools in a config layer. See [Reviews](reviews.md) and [Configuration](configuration.md).

```text
brigade-pr template
brigade-pr check <body-file> [--base <ref>] [--head <sha>] [--ready] [--ui | --no-ui] [--json]
brigade-pr check --pr <number> [--base <ref>] [--ready] [--ui | --no-ui] [--json]
brigade-pr size [--base <ref>] [--head <sha>] [--json]
brigade-pr redteam [--author <tool>] [--base <ref>] [--head <sha>] [--brief <file>] [--findings <file>] [--json]
brigade-pr commits [--base <ref>] [--head <ref>]
```

- `template`: prints the PR body skeleton from `prTemplate.sections`.
- `check`: checks a description against the template, from a file or from an open PR (`--pr`, read with `gh`). It also reports when the layer is over the size limit. `--ready` also requires a clean red-team verdict, or a human override, in the review section: run it before marking a PR ready. `--ui` or `--no-ui` says whether the change is a UI change, for sections that are required only then.
- `size`: changed lines in this layer against its parent, with excluded files listed.
- `redteam`: picks the find and verify tools, fills their commands, and with `--brief` writes the reviewers' brief. `--author` names the tool that wrote the code (default `claude`). `--findings` fills the findings path into the commands.
- `commits`: refuses `WIP`, `fixup!` and `squash!` commit subjects in the range before the branch is pushed.

`--base` defaults to the configured `mainBranch` (for `check --pr`, the PR's own base).

Exit codes: 0 ok. 1 a check failed, or no review tool is installed, or neither red-team pass runs in a Claude session. 2 usage or input error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-pr" check pr-body.md --ready
```

## brigade-onboard

Checks and applies the one-time setup a repo needs: a `.git/info/exclude` entry so `.brigade/` is never committed by accident, a record of which plugin version last touched the repo, and the board config the onboard skill walks you through. It also tracks how far open work has been upgraded against the ledger in [`skills/onboard/UPGRADES.md`](../skills/onboard/UPGRADES.md). `/brigade:onboard` and `/brigade:upgrade` read it. See [Installation](installation.md).

```text
brigade-onboard status [--json]
brigade-onboard apply [--json]
brigade-onboard detect [--json]
brigade-onboard work-record [--json]
brigade-onboard stale-pages [--json]
brigade-onboard git-init [--json] [--branch <name>]
brigade-onboard store-block [--json] [--station <id>]
```

- `status`: the state of each setup step and the open-work upgrade gap. The interactive `git-init` step is `pending` outside a git work tree and `ok` inside one.
- `apply`: converges the automatic steps and writes `.brigade/onboard.json`. It never touches the interactive board-config step.
- `detect`: reads repo signals, read-only, so onboarding only asks what it can't infer. `is_git_repo` says whether the folder is inside a git work tree (a subfolder of a repo counts), and `stations` lists the stations you can pick, as `brigade-config stations --json` reports them.
- `git-init`: makes the folder a repo on the main branch (`--branch`, else `main_branch` from `.brigade/config.md`, else `main`) with one empty commit, so worktrees work. Onboarding runs it only after you approve the plan; `apply` and the session-start hook never do. It refuses your home folder and a filesystem root, does nothing inside a work tree, and never edits git config: if the commit fails it says why and leaves the new repo in place.
- `store-block`: writes the picked station's `storage.patterns`, read from `brigade-config resolve`, into a block between `# brigade store` and `# brigade store end` in `.gitignore`, so large outputs never enter git. Onboarding runs it only with your consent. A second run changes nothing.
- `work-record`: marks open work as upgraded to the installed version in `.brigade/upgrade.json`.
- `stale-pages`: lists the generated pages whose `<meta name="generator">` stamp is missing or names another version than the installed one: `roadmap.html` in each roadmap folder under `roadmap_dir`, and `plan.html` in each dish that has a `PLAN.md`. Each comes with the command that re-renders it (`brigade-roadmap-view <dir>` or `brigade-plan-view <dish>/PLAN.md`), run from the repo root. Pages written elsewhere with `--out` are not looked for. It always exits 0; nothing stale prints `no stale pages`, or an empty `stale_pages` list with `--json`.

This script reads the repo from `CLAUDE_PROJECT_DIR`, else the current folder.

Exit codes: 0 ok, 1 a step failed to check, apply or write, 2 usage error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard" apply
```

## brigade-roadmap

Checks and walks a roadmap folder (`ROADMAP.md`, `nodes/`, `batches/`). See [Roadmaps](roadmap.md).

```text
brigade-roadmap check [--json] [--complete [--board <board_dir>]] <dir>
brigade-roadmap next [--json] <dir>
brigade-roadmap sync <dir> --board <board_dir> [--config <config.md>]
brigade-roadmap links [--json] <dir> [--board <board_dir>]
brigade-roadmap status <dir>
```

- `check`: fails on duplicate ids, dangling references, parent and dependency cycles, a leaf that isn't ready, a split node with no children, and files the parser couldn't read. `--complete` also fails on open or parked nodes, uncovered inventory rows, accepted requirements no leaf satisfies, and ready leaves with no ticket; with `--board` it runs `links` against that board too. Prints `roadmap OK: <n> nodes, <m> leaves ready` when clean.
- `next`: the next drill batch for the saved mode and focus, then the parked nodes and their open questions.
- `sync`: copies each published leaf's ticket status from a markdown board back into its node, translated through the board's status mapping in the nearest `.brigade/config.md` (or `--config`). Reads the board, never writes it.
- `links`: checks that every published node's prerequisites appear in its ticket's `blocked_by`, on the board file with `--board`, else in the node. A prerequisite with children stands for its leaves; a leaf not published yet prints a `pending:` line, which is not a failure. Run it after every publish batch.
- `status`: the derived status of every epic and every requirement.

Exit codes: 0 fine. 1 problems found by `check`, a frontier `next` can't answer, tickets `sync` couldn't match, or missing links. 2 usage or I/O error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-roadmap" check --complete .brigade/roadmaps/warehouse-migration
```

## brigade-roadmap-view

Renders a roadmap folder as one self-contained HTML page with four sections: Outline, Dependencies, Boards and Coverage. Problems with the roadmap are listed at the top and the page still renders. The same roadmap always gives the same bytes, and the page head names the plugin version that drew it. It prints the path it wrote.

```text
brigade-roadmap-view <dir> [--out <path>]
```

- `--out`: where to write. Defaults to `roadmap.html` inside the roadmap folder.

Exit codes: 0 written, 2 usage or I/O error (including a path that isn't a folder).

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-roadmap-view" .brigade/roadmaps/warehouse-migration
```

## brigade-eval

Runs prompt evals against the skills and agents the plugin ships. Each case sends a prompt to a model with the surface's file as its system prompt and checks the reply: contains a phrase, avoids one, matches a regex, or meets a criterion judged by a second model call. Cases live in `skills/*/evals.json` and `agents/evals.json`. This is the one script that spends model tokens. See [Experiments](experiments.md).

```text
brigade-eval [--json] [--only <case-name>] [--list]
```

- `--only`: run one case by name.
- `--list`: print the case names without running anything.
- `--json`: machine-readable output.

The backend is picked once at startup: `BRIGADE_EVAL_MOCK` (a folder of canned replies) wins, then `ANTHROPIC_API_KEY` for direct API calls, then a `claude` binary for headless runs. With none of them it prints `skipped` and exits 0. Each run leaves a record under `.brigade/evals/`.

Exit codes: 0 passed or skipped, 1 a case failed or the case files are invalid, 2 usage error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-eval" --list
```

## brigade-bundle

A contributor tool. Regenerates `workflows/brigade-*.js` from `workflows/src/*.js` and `workflows/config.js`, and rewrites the generated schema entries in `config.js` from `scripts/lib/schemas.mjs`. Never hand-edit the generated files. See [`CONTRIBUTING.md`](../CONTRIBUTING.md).

```text
brigade-bundle [--check]
```

- `--check`: regenerates in memory and compares with the committed files, writing nothing.

Exit codes: 0 written or up to date, 1 something is stale or missing, or the bundle failed.

```bash
scripts/brigade-bundle --check
```

## brigade-busser

Clears a finished dish's leftovers: merged item worktrees and branches, scratch folders and its own stale lease. Dry run by default; it writes nothing. Output is always JSON: one object for `--dish`, an array for `--all`. With `--json`, both print the same envelope, `{ "schema": 1, "tool": "brigade-busser", "mode": ..., "dishes": [...] }`, which is the shape to build tools on.

```text
brigade-busser (--dish <slug> | --all) [--apply [--from <dry-run.json>]] [--record] [--json]
brigade-busser [--dish <slug>] --manifest <paths.json> [--apply [--from <dry-run.json>]] [--json]
brigade-busser scratch-size
```

- `--dish <slug>`: one dish. The slug must match `^[a-z0-9][a-z0-9-]*$`.
- `--all`: every dish under `.brigade/dishes/`.
- `--apply`: act on the rows the dry run lists as removable. Each row is re-checked right before acting, and a row whose state changed is kept.
- `--from <dry-run.json>`: with `--apply`, act only on the `would_remove` rows saved from an earlier dry run.
- `--record`: write `.brigade/dishes/<slug>/reports/cleanup-<timestamp>.md` (doc `cleanup_report`), which `brigade-validate` checks.
- `--manifest <paths.json>`: also consider paths an outside tool lists, as a JSON array of `{ "path": "out/frames", "reason": "render frames" }` entries (reason optional). The same contract applies: a dry run lists them first and `--apply` acts only on listed rows. A path may go only when it is inside the repo, ignored by git and untracked. It is refused when it is a symlink (`symlink`), outside the repo (`outside-roots`), tracked (`tracked`), untracked but not ignored (`not-ignored`), a worktree or inside one (`inside-worktree`), or `.git`, coordination files or a dish's durable record (`off-limits`). Alone, the report's `dish` is null and `--record` is refused.
- `--json`: print the stable envelope above instead of the bare report or array. `--from` reads either form.
- `scratch-size`: print `{"bytes":N,"warnScratchMb":500}`; `brigade-status` uses it for its hint.

Only finished dishes are swept: one with `reports/acceptance-verdict.md`, an `ABANDONED` marker file (one line: date and reason), or an older dish whose plan items are all done and whose delivery branch is merged into main. An unfinished dish lists nothing.

**Removes:** item worktrees and branches the dish recorded in its cook reports' `branch` field, only when `git merge-base --is-ancestor` proves them merged into main or the delivery branch and the worktree is clean; scratch folders `runs/`, `frames/`, `tmp/`, `scratch/` (a run folder that lists artifacts it produced is kept as not-stored); the finished dish's own lease once its last heartbeat is older than `busser.staleLeaseHours`, released through `brigade-coord release` with the owner token the lease file names. Another dish's lease is never touched.

**Jobs, leases and tabs:** when the dish kept a processes registry (`processes.jsonl`, which `brigade-job launch` and `brigade-job tab` append to), the busser also looks at the runs listed there, and only those whose run folder really sits under this dish's `runs/`. It asks `brigade-job status` about each one. A job that finished but left processes running in its group, or one still going past its max wall time, is stopped through `brigade-job kill` (a `job` row); the busser never signals a pid itself, and a pid that now belongs to some unrelated program is left alone. A job still running within its time is kept as `job-running`, and its run folder stays. A run that is over (done, timed out or dead) gets its resource leases freed through `brigade-coord res-break --dead` (a `resource` row per lease), after its job is stopped. Only this dish's registry is read, so another dish's leases are never touched. Terminal tabs the dish opened are listed in `extra.tabs_listed` and never closed. `extra.stopped` and `extra.released` say what `--apply` did; both are empty in a dry run.

**Keeps:** `protected` (main, the delivery branch, the default branch); `not-created-by-dish` (a merged branch the dish never recorded); `not-contained` (squash-merged or unmerged); `unknown` (anything unrecognised in the dish folder); `retention` (scratch younger than `keepScratchDays`). **Refuses:** `dirty` (a dirty worktree), `symlink` (never followed) and `checked-out`: a recorded branch checked out in any worktree the dish does not own, including a worktree created after the dish finished, is refused along with that worktree, at the dry run and again at apply, so live work is never removed. The durable record always stays: `PLAN.md`, `plan.html`, `INTENT.md`, `DESIGN.md`, `ABANDONED`, `analyst.md`, `briefs/`, `packets/`, `reports/`, `state/`, `research/`, `processes.jsonl`.

**Never forces:** worktrees go through `git worktree remove` without `--force`, branches through `git branch -d` (never `-D`), and every file removal through one guarded helper that refuses `.`, `/`, the home folder, the repo root, paths outside the allowed roots and symlinks.

**Disk budget:** `extra.budget_used_pct` is the share of `busser.diskBudgetGb` that `.brigade/` plus the worktree root uses when that is set, otherwise the share of the disk in use from `df -k`. `budget_warning` is true at 90% or more. See [Configuration](configuration.md#busser) for the keys.

Exit codes: 0 ok, 2 usage or IO error (for example a `--dish` that does not match the slug pattern).

```bash
scripts/brigade-busser --dish acme-login
```

```json
{
  "dish": "acme-login",
  "mode": "dry-run",
  "finished": true,
  "removed": [],
  "kept": [
    { "path": "refs/heads/wip/acme-login/docs", "reason": "not-contained" },
    { "path": "refs/heads/wip/acme-login/ui", "reason": "checked-out" },
    { "path": "/path/to/repo/.brigade/dishes/acme-login/scratch", "reason": "retention" }
  ],
  "refused": [
    { "path": "/path/to/worktree-root/acme-login--ui", "reason": "dirty" }
  ],
  "bytes_freed": 0,
  "would_remove": [
    { "kind": "worktree", "path": "/path/to/worktree-root/acme-login--api", "branch": "wip/acme-login/api", "bytes": 48213504 },
    { "kind": "branch", "path": "refs/heads/wip/acme-login/api", "branch": "wip/acme-login/api", "bytes": 0 },
    { "kind": "scratch", "path": "/path/to/repo/.brigade/dishes/acme-login/runs", "bytes": 9437184 }
  ],
  "extra": {
    "finished_because": "acceptance-verdict",
    "budget_basis": "disk",
    "budget_used_pct": 61,
    "budget_warning": false
  }
}
```

## brigade-schema

Rebuilds `schemas/brigade-config.schema.json` from `types/config.d.ts` with ts-json-schema-generator, fetched through npx at a pinned version. It is a contributor tool: nothing at run time needs it.

```text
brigade-schema            regenerate the committed schema
brigade-schema --check    exit 1 when the committed schema no longer matches the types
```

With no network and no npm cache it prints a notice and exits 0.

## Other scripts

- `board-demo` is a contributor tool that draws the animated board shown in [Run a dish](usage.md#watch-the-live-board) through the board's own code. `--check` exits 1 if the committed picture is out of date; `--text` prints every frame as text.
- The agent-panel rows for Brigade's own subagents (role, packet or question, model, context use) are no longer a script: the hooks module `hooks/register.tsx` draws them, with the wording in `hooks/board/lib/agent-row.mjs`.
