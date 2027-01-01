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
| [`brigade-store`](#brigade-store) | Where are the large outputs kept outside git, and how much room do they take? |
| [`brigade-config`](#brigade-config) | What settings win, from which layer, and are they valid? |
| [`brigade-validate`](#brigade-validate) | Do these artifacts match their schemas? |
| [`brigade-coord`](#brigade-coord) | Who holds this dish, and which paths are leased? |
| [`brigade-event`](#brigade-event) | What happened in this dish, phase by phase, for a mirror to follow? |
| [`brigade-evidence`](#brigade-evidence) | What does a verification command actually prove? |
| [`brigade-job`](#brigade-job) | Is a background job still running, and how did it end? |
| [`brigade-risk`](#brigade-risk) | Should this change escalate? |
| [`brigade-scope`](#brigade-scope) | Did an item change only the files its packet lists, and leave its tests whole? |
| [`brigade-rehearse`](#brigade-rehearse) | Will this plan survive dispatch? |
| [`brigade-plan-view`](#brigade-plan-view) | What does this plan look like as a page? |
| [`brigade-pr`](#brigade-pr) | Is the PR description complete, the layer small, the red team set up? |
| [`brigade-onboard`](#brigade-onboard) | Is this repo set up for the installed version? |
| [`brigade-roadmap`](#brigade-roadmap) | Is this roadmap sound, and what gets drilled next? |
| [`brigade-roadmap-view`](#brigade-roadmap-view) | What does this roadmap look like as a page? |
| [`brigade-wait`](#brigade-wait) | Has this PR, run, file, lock or job finished, in one blocking call? |
| [`brigade-run-quiet`](#brigade-run-quiet) | How do I run a build once and read only the failures? |
| [`brigade-usage`](#brigade-usage) | What did these sessions, or this dish, cost? |
| [`brigade-eval`](#brigade-eval) | Do the skills and agents still answer their eval cases? |
| [`brigade-bundle`](#brigade-bundle) | Are the generated workflow files up to date? |
| [`brigade-busser`](#brigade-busser) | What can be cleared from finished dishes, and how much space is that? |
| [`brigade-champion`](#brigade-champion) | Does new work beat the current best for a quality dimension? |
| [`brigade-judge-score`](#brigade-judge-score) | Is this comparison judge accurate and consistent enough to trust? |
| [`brigade-ledger`](#brigade-ledger) | Did each experiment run change only the variables it declared? |
| [`brigade-media-check`](#brigade-media-check) | Does this clip meet its spec, and which of two takes is better? |
| [`brigade-trial`](#brigade-trial) | Does this design change move the result, and can the trial be trusted? |

## brigade-status

A snapshot of dish state for context injection: config pairs, the service tier, each dish's items and their status with totals, report files, the Planner's live ledger, efficiency numbers from analyst retros, worktrees, stale worktrees with a cleanup command, the artifact store and resource leases when there are any, and the latest learnings headers. `/brigade:status` is built on it.

Two sections appear only when there is something to show. `## store` prints `brigade-store du`: the store's size by retention class against its disk budget. `## resources` prints `brigade-coord res-status`, and adds `(stale)` to a hold whose run has not written a heartbeat for longer than `leases.staleAfterMinutes` (default 60). That mark is a hint for you and the busser; a lease never expires on its own. Text mode needs only Node and the usual shell tools, never `jq` or Python.

```text
brigade-status [--json]
```

- `--json`: structured output for tooling. Needs `jq`.

Exit codes: 0 normally, including when the repo has no `.brigade/` (it prints nothing, or `{"brigade": false}` with `--json`). 1 when `--json` is asked for and `jq` is missing.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-status" --json
```

## brigade-store

Keeps large outputs out of git. A file goes in by its sha256, with a row in an append-only manifest that records its retention class, the dish and item that stored it, and the name the item gave it. Labels are free text in a file beside the manifest; the store gives none of them a meaning. Everything is plain files under `store.root` (default `.brigade/store` in the main checkout), so a command run inside a worktree uses the same store as the repo it belongs to.

```text
brigade-store classes [--json]
brigade-store put <file> --class <c> --dish <d> --by <item> [--name <n>] [--label <l>]... [--json]
brigade-store get <id> [--out <file> | --path]
brigade-store label <id> <label>
brigade-store labels <id>
brigade-store list [--class <c>] [--dish <d>] [--json]
brigade-store du [--json] [--if-any]
brigade-store prune (--dish <d> | --all) --class <c> --before <YYYY-MM-DD> [--since <time>] [--id <id>]... [--apply] [--json]
brigade-store reclass <id> <class> [--json]
brigade-store root
brigade-store recover-lock [--force]
```

- `classes`: the retention classes, one per line: `source`, `final`, `champion`, `superseded`, `evidence`, `lost`, `intermediate`.
- `put`: hashes the file while copying it to `tmp/`, renames it to `objects/<aa>/<sha256>`, and appends `{ id, sha256, bytes, class, dish, by, name, path, created }` to `manifest.jsonl`. `--name` defaults to the file's name; use the path the item declared in its `outputs`. Storing the same file with the same class, dish, item and name again finds the first row and adds nothing. Each `--label` adds a row to `labels.jsonl`. Prints the id, or the row with `--json`.
- `get`: checks the object's size and sha256 against its row, then writes it to stdout, to `--out <file>`, or prints its path with `--path`. A mismatch exits 1 and prints nothing.
- `label` and `labels`: add a label to a stored object (a label it already has is not added twice), or print its labels one per line.
- `list`: live rows, filtered by class and dish: id, class, dish, item, bytes, created and name, tab separated.
- `du`: objects and bytes per class and in total, against the disk budget: a station's `storage.budgetGb` when set, else `store.budgetGb`. Content stored twice counts once. `--if-any` prints nothing when there is no store yet; `brigade-status` uses it.
- `prune`: removes objects of one class stored before a UTC date. Only `intermediate` and `lost` can be pruned; `source`, `final`, `champion`, `evidence` and `superseded` are refused in any spelling, before anything is read. Without `--dish` it needs `--all`, and it is always a dry run unless `--apply`. `--since` leaves out rows stored before that time and `--id` narrows it to the rows a dry run listed. Pruning appends a `{ id, pruned }` mark, never rewrites a row, and an object another live row still uses stays on disk. A row whose path climbs out with `..`, is absolute outside the store, or is a symlink that leads out is skipped and reported, and nothing outside the store is touched.
- `reclass`: moves a stored object to another class by appending a copy of its row with the new class. Champion review uses it to mark the new champion `champion` and the one it replaced `superseded`. Moving an object to the class it already has changes nothing, so a re-run is safe.
- `root`: the absolute store folder.
- `recover-lock`: writers take a `.lock` folder while they append. This clears one whose holder is gone (or that is more than ten minutes old and names no holder), moving it aside rather than deleting it. `--force` clears it even when its holder looks alive.
- `--station <id>` on any command passes the station to `brigade-config`, so its `storage.budgetGb` applies.

`put` refuses a store root that is the repo root, inside `.git`, or holds files git tracks; a root outside the repo is fine.

Exit codes: 0 ok, 1 refused or a failed check (a tracked root, a hash mismatch, a protected class, an unknown id), 2 usage or I/O error, 5 the store stayed locked for 15 seconds.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-store" put out/teaser.mp4 --class final --dish acme-42 --by render-teaser --name out/teaser.mp4 --label "warm grade"
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-store" prune --dish acme-42 --class intermediate --before 2026-08-01
```

## brigade-config

Resolves the layered configuration: the built-in defaults (`config/config.json` in the plugin), then `.brigade/config.md` (only `tier`, `verification_gate`, `main_branch` and `station` from its `## Repo` section), then `~/.brigade/config.json`, then the plugin menu's settings (`BRIGADE_USER_STATION`, `BRIGADE_USER_STORE_ROOT` and `BRIGADE_USER_DISK_BUDGET_GB`, shown as `userConfig`), then `brigade.config.json`, then `.brigade/config.local.json`. Later layers win key by key. A station is a profile of the same config: each location can hold a station file beside its base file (`config-<id>.json` in the plugin and `~/.brigade`, `brigade.config-<id>.json` at the repo root, `.brigade/config.local-<id>.json`), which merges right after that location's base file. A `.md` file with the same name is guidance for the planner, not config. The station is picked by `--station`, then `BRIGADE_STATION`, then the `station` key in the base files, then `code`. Prompt and agent overrides stack instead: every layer's text is appended in order. See [Configuration](configuration.md) and [Overrides](overrides.md).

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

Every command also takes `--station <id>` (or `--station=<id>`) to resolve a station other than the one the layers pick, and `--set <dotted.key>=<value>` (repeatable; the value is JSON when it parses, else a string), which wins over everything. After the files come `BRIGADE_<PATH>` environment variables, bound by the schema: `BRIGADE_MAXPARALLEL=2` sets `maxParallel`, `BRIGADE_MODELS_COOKHEAVY=opus` sets `models.cookHeavy`. Lists and maps do not bind (use `--set`), names the tools use for their own work (such as `BRIGADE_STATION`, the `BRIGADE_USER_` menu variables, `BRIGADE_HOME`, `BRIGADE_EVAL_*`) never bind, and a name that matches no key is ignored; doctor notes one that nearly matches. Provenance and `origins` name these sources `env BRIGADE_...` and `--set <key>`.

Every file and the resolved config are checked against `schemas/brigade-config.schema.json`, generated from `types/config.d.ts`, so a wrong type, an unknown key or a missing required key fails doctor with the source, the key path and the file. Station asset paths (`packet.template`, `packet.rules`, a kind's `prompt` and `rubric` path) resolve against the folder of the file that set them. `events.sink` is `{ "file": "<path>" }` or `{ "command": ["program", "arg"] }` (no shell); it never blocks the fleet, a failure gives one warning, and doctor refuses a command sink from the committed team files or a shipped station file.

- `resolve`: the merged settings and where each key came from. This is the default when no subcommand is given. `--origins` adds the file behind each source. `--json` prints `config`, `provenance`, `layers`, `origins` (source name to file), `station` (id, how it was picked, its files and guidance files), `valid` and `problems`; that shape is kept stable (see `types/config.d.ts`).
- `get <dotted.key>`: one value and the layer that set it. `get worktreeRoot` and `get store.root` print absolute paths; a relative `store.root` is read from the main checkout, so every worktree of a repo shares one store.
- `layers`: which layer files exist, in precedence order.
- `prompts`: the override stacks, by name.
- `prompt <name>`: the resolved override text for one name.
- `doctor`: validates every layer and explains what is wrong. Advisory notes never fail it.
- `doctor` also checks the resolved station profile as one whole, after every layer has merged: each field's shape, unknown fields, a kind with no `id` or `agent`, an empty `gate`, an `apply` with no `dryRun`, a resource kind other than `mutex`, `capacity` or `budget`, a reviewer kind on a haiku-class model, settings whose names nest inside each other, setting values the station does not declare or allow, and overrides that name an unknown setting or would leave the profile broken. So a layer that adds half a kind fails here instead of at dispatch.
- `get stationSettings.<id>.<name>`: the value chosen for one of a station's own settings and the layer that chose it, or the station's declared default (`from: "station default"` with `--json`).
- `profile-fields`: every field a station profile accepts, as dotted names, one per line.
- `stations`: every station any location defines, read from file names, so it never resolves each station in full. `--json` gives each station's id, whether it is active, its files with their source (`defaults:code`, `team:java`), whether a guidance file exists, the kind ids its files define or change, and `overrides`: the sorted top-level keys each of its files sets, keyed by source (`{ "defaults:java": ["evidence", "gate", "prompts"] }`). `schemas/brigade-stations.schema.json` describes this output.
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

Atomic single-writer leases, shared by Claude and Codex sessions. A lease protects one dish's control plane (or a review or roadmap key), so two sessions never write the same dish. Leases don't expire on a timer: a paused human checkpoint is not proof the owner died. Output is JSON. Sharing a repo with a Codex Brigade session through leases is experimental and is not packaged. See [Architecture](architecture.md).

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
brigade-coord res-acquire <name> <dish> --kind mutex|capacity|budget [--amount <n>] [--limit <n>] [--unit <u>] --run-dir <dir>
brigade-coord res-release <name> <dish> [--run-dir <dir>]
brigade-coord res-reserve <name> <owner> --kind budget --amount <n> --limit <n> [--unit <u>] --run-dir <dir>
brigade-coord res-finalize <name> <owner> --run-dir <dir>
brigade-coord res-status [<name>] [--json]
brigade-coord res-break --dead <name> <run-dir>
```

Every command also takes `--repo <folder>`. Without it the repo is the one `CLAUDE_PROJECT_DIR` names, else the git repo around the working directory; a linked worktree or a subfolder resolves to its main checkout, where the leases live.

- `key`: the dish slug for a ticket. Reuses an existing dish whose `PLAN.md` names the same source and ticket, else derives one.
- `review-key`: the slug and lease name for a review ref. `feature/Foo_Bar` becomes `feature-foo-bar`.
- `acquire`: takes the lease and returns an `owner` token. Keep it: `heartbeat`, `release` and the path commands need it.
- `status`: whether a dish is held, and by whom.
- `heartbeat`: refreshes the lease timestamp.
- `release`: drops the lease, the dish's path leases and its resource holds.
- `break --force`: archives a lease someone else holds, for operator-approved recovery. The evidence is kept, not deleted. The dish's resource holds are dropped.
- `recover-lock --force`: archives a stuck operation lock. Pass `.path-leases` to clear the shared path-lease lock, or `.res-<name>` for a resource's lock.
- `list`: every lease, and every resource with its holds under `resources`.
- `watch`: a change feed of what the other runtime does: leases taken, released or changing hands, and reports landing in dishes this session doesn't hold. The plugin's monitor runs it. `--runtime` names your own runtime (default `claude`), `--interval` sets the poll in seconds (default 5, minimum 2), and `--once --state <file>` runs a single diff against a saved state file.
- `preflight`: before cutting a delivery branch, checks for local and remote branch collisions, an open PR on the branch, files another active dish still has in flight, and two dishes racing for the same branch. A check that can't run (no remote, no `gh`) is reported as unchecked with a reason.
- `path-acquire`: leases repo paths for a dish so no other live dish edits them. Needs the dish lease first. Absolute paths and `..` are refused.
- `path-release`: drops a dish's path leases.
- `path-list`: every dish's leased paths and whether its lease is live.
- `hot-files`: files several dishes changed on the main branch lately. `--days` sets the window (default 30) and `--min` the dish count (default 3).
- `res-acquire`: takes a hold on a shared resource for a dish. A `mutex` has one holder, a `capacity` resource shares its `--limit` between holders, and a `budget` draws its amount down for good. The first acquire records the kind, limit and unit; a later one that disagrees exits 2. The run folder is where the holder shows it is alive: the mtime of `heartbeat`, a `pid` file, and an `exit` file when it is done.
- `res-release`: ends a dish's hold (one run folder, or all of them). Capacity comes back; a budget stays drawn.
- `res-status`: each resource's use and what remains, and each hold's heartbeat age and run state (`exited`, `dead`, `alive` or `unknown`).
- `res-reserve`: holds part of a budget without drawing it, for work that may still be turned away. The amount counts against the limit at once, so reserves never overcommit. A reserve past the limit exits 3 and changes nothing; reserving again for the same owner and run folder returns the hold it has. Releasing the hold gives the amount back.
- `res-finalize`: draws a reserved hold once its work is accepted. The amount is then spent for good, and finalizing a hold that is already drawn draws nothing more.
- `res-break --dead`: releases the holds of a run folder only when its `exit` file exists or the process in its `pid` file is gone.

Dish and resource names must match `[a-z0-9][a-z0-9._-]*`.

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Usage error, bad input, or `preflight` found conflicts |
| 2 | Owner token mismatch, `path-acquire` without a held dish lease, a `preflight` usage error, a `res-acquire` or `res-reserve` that disagrees with the resource's recorded kind, limit or unit, or a `res-reserve` or `res-finalize` on a resource that is not a budget |
| 3 | `acquire` found the lease held, `path-acquire` found a path another dish holds, `res-acquire` or `res-reserve` would go past the resource's limit, or `res-break --dead` found the run not proven over |
| 4 | No lease or hold to act on (including a `res-finalize` with no matching hold), an invalid lease, or an ambiguous existing dish for `key` |
| 5 | Another coordination operation is running on the same lock |
| 6 | No repository found from the working directory, the project variables or `--repo` |

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" acquire acme-42 claude
```

## brigade-event

Adds the planner's dish and phase changes to a dish's event log, `.brigade/dishes/<slug>/events.jsonl`, in the same format the execute workflow uses for item and attempt changes, so one file tells the whole story of a dish. The Planner runs it at each phase boundary.

```text
brigade-event emit <dish-dir> <event> [--station <id>] [--status <s>] [--detail <text>] [--json]
brigade-event last <dish-dir>
```

- `emit`: appends one line, `{ "v": 1, "dish", "seq", "event", "role": "planner", "station"?, "status"?, "detail"?, "ts" }`. `<event>` is one of `intake`, `plan-approved`, `execute`, `handoff`, `retro` and `resumed`. `seq` carries on from the last line in the file that parses, whoever wrote it, so a resumed dish never repeats a number and readers can dedupe on `dish` and `seq`.
- `last`: prints the last `seq` in the file, or 0.
- `--station`: resolve the config, and so `events.sink`, for that station.
- `--json`: print the line that was written.

After the local file is written, the same line goes to `events.sink` when one is set: `{ "file": <path> }` gets it appended, and `{ "command": [program, arg, ...] }` runs that program directly, never through a shell, with the line on its stdin. A command sink runs only when it comes from your own config (global, local, the environment or `--set`); one from a committed team file or a shipped station file is refused. A sink that fails or is refused prints one warning and changes nothing else.

Exit codes: 0 written (sink warnings included), 1 the event log could not be written, 2 usage error or an unknown event.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-event" emit .brigade/dishes/acme-42 plan-approved
```

## brigade-evidence

Classifies what a verification command proves, so a green exit never reads as more than it is. Each command gets a kind (`lint`, `typecheck`, `build`, `format`, `check`, `test`) and a scope: `full`, or `targeted` when it names files or uses a narrowing flag such as `--filter`, `--workspace` or `-k`. It inspects the command text only and runs nothing.

```text
brigade-evidence classify [--json] [--station <id>] <command>...
brigade-evidence cover [--json] [--station <id>] --claim <kind>[,<kind>...] -- <command>...
```

- `classify`: kind, scope, targets and narrowing flags for each command.
- `cover`: whether each claimed kind has at least one full-scope command. With no `--claim`, it checks every kind the commands cover.
- Station kinds: the active station's `evidence.kinds` (for example `metric` or `render-check`) are tried before the shipped ones, read from `brigade-config resolve --json`, so the station `BRIGADE_STATION` or the `station` key picks applies without a flag. Each kind has an `id` and a list of `patterns`; a pattern is a case-insensitive regular expression matched against the whole command, so a plain phrase like `job status` works as a substring. On the code station, or a station with no evidence kinds, classification is unchanged.
- `--station <id>`: uses that station's kinds instead of the active one's, read from `brigade-config resolve --station <id> --json`.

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
- `watch --all`: scans every run folder in every dish and prints one plain line per state change, such as `brigade-job: acme/build-1 running -> done (exit 0); resume it with brigade-execute resume`. On its first scan it reports runs that are running or stalled, and finished runs whose exit landed after it started. `--once` prints the current state of every run and exits, `--count` stops after that many scans, and `--interval` sets the pause between scans (default 15 seconds). It never writes anything. This is the session monitor: the plugin starts `brigade-job watch --all` when the brigade skill runs, so a job ending turns into a line in the session. When the hooks module already watches jobs (it sets `BRIGADE_JOB_WATCHER=module`), the monitor stands down, so each change is told once.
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
- `--json`: the full result, including `escalate`, the matches, any design-review matches, and `security` with `security_matches`: paths in a category the policy marks `security: true`, stylesheets left out. With `--range` a moved file's old name counts too; `--files` knows only the names you give it.

Text output lists each `category  path` match, a `design-review:` and a `security:` line when they apply, the file count against the threshold, and `escalate: yes` or `no`.

Exit codes: 0 evaluated (whatever the answer), 1 the policy file or the git range could not be read, 2 usage error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-risk" --range main...feature/checkout-retry
```

## brigade-scope

Checks the files an item changed against its packet's `files` list in `PLAN.md`. A changed path outside the list is out of scope. A changed path that a `contract: true` item lists is contract-owned, unless the item being checked is itself a contract item. An entry ending in `/` covers everything under that folder.

```text
brigade-scope [--json] [--base <ref>] [--head <ref>] <PLAN.md> <item-slug>
brigade-scope [--json] --tests [--base <ref>] [--head <ref>] <PLAN.md> <item-slug>
brigade-scope [--json] --report <report.md> --item <item-slug> [<PLAN.md>]
```

- `--base`: the ref to diff from. Defaults to the plan's `delivery_branch`.
- `--head`: the ref to diff to. Defaults to `HEAD`.
- `--json`: the item, refs, changed files, out-of-scope and contract-owned paths, and `ok`.
- `--tests`: checks the same diff for weakened tests instead of scope. It flags a deleted test file (`test deleted: <path> (<n> tests)`), a test file with fewer test cases than before (`tests removed: <path> (<before> -> <after>)`), and a test file with more skip or focus markers than before (`test disabled: ...`). A file counts as a test file when it sits under `test/`, `tests/`, `__tests__/` or `spec/`, or is named like one (`*.test.ts`, `test_*.py`, `*_test.go`, `*Test.java` and so on); a renamed file is compared with its old self, and a file that had no test cases is never flagged. Counting is by line pattern for the common frameworks, not by parsing. An item marked `drops_tests: true` passes. The execute workflow runs both checks after every cook and before inspection: a scope failure sends the attempt back for rework, while test flags go to the inspector to rule on.
- `--report <report.md>` with `--item <slug>`: checks the artifacts a cook report says it stored instead of the git diff. Each artifact's `name` must fall inside the item's `outputs`, read the same way as `files` (an entry ending in `/` covers that folder). The plan defaults to the `PLAN.md` beside the report's `reports/` folder. Text output is `artifacts OK: ...` or one `artifact outside outputs: <name> (<id>)` line per stray artifact; `--json` prints the item, report, plan, outputs, artifacts, the ones outside, and `ok`.

Exit codes: 0 scope (or, with `--tests`, the tests) holds, 1 violations found, 2 usage or I/O error (including no base and an unknown item, and with `--report` a missing report or plan, or a report whose `item` is not `--item`).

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
brigade-pr redteam [--author <tool>] [--base <ref>] [--head <sha>] [--brief <file>] [--findings <file>] [--fixes] [--security] [--json]
brigade-pr commits [--base <ref>] [--head <ref>]
```

- `template`: prints the PR body skeleton from `prTemplate.sections`.
- `check`: checks a description against the template, from a file or from an open PR (`--pr`, read with `gh`). It also reports when the layer is over the size limit. `--ready` also requires a clean red-team verdict, or a human override, in the review section, a `Review pass:` line that says `at <commit>` (every pass that read code says it so, or as `<from>..<commit>`, each names a commit of the branch and one names the head), and a `Fix pass:` line (`none, nothing was fixed` when that is so): run it before marking a PR ready. `--ui` or `--no-ui` says whether the change is a UI change, for sections that are required only then.
- `size`: changed lines in this layer against its parent, with excluded files listed.
- `redteam`: picks the find, review and verify tools, fills their commands, and with `--brief` writes the reviewers' brief. The review pass reads that brief, looks for missing tests, bugs, stale docs and patterns, and reports without editing. `--author` names the tool that wrote the code (default `claude`). `--findings` fills the findings path into the commands. `--fixes` is for a range that answers those findings: no find pass, and one Claude pass whose brief asks whether each finding is fixed and what the fixes break and cost. It needs `--findings` and `--brief`, and `--base` at the head that was reviewed before. It reads the `red-team-<head7>.md` records beside the brief, starting at the `--base` head and going back through each record's `follows`. When that head and the two before it all have `verdict: open`, it is refused (exit 2) until the record of the `--base` head has a `## Design` section with text under `### Intent`, `### Pattern` and `### Design`. The brief then carries that design and asks whether the whole change follows it, over a range that starts where the first round's did. `--security` runs the Claude passes on the reviewer's `securityModel`. A range `brigade-risk` marks as security gets that without it, and so does every later run that writes the same brief file. The brief's lenses are the `review.redTeam` lenses followed by the active station's `review.lenses`, if it has any.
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

- `check`: fails on duplicate ids, dangling references, parent and dependency cycles, a leaf that isn't ready, a split node with no children, and files the parser couldn't read. `--complete` also fails on open or parked nodes, uncovered inventory rows, accepted requirements no leaf satisfies, ready leaves with no ticket, and split nodes with no ticket; with `--board` it runs `links` against that board too. Prints `roadmap OK: <n> nodes, <m> leaves ready` when clean.
- `next`: the next drill batch for the saved mode and focus, then the parked nodes and their open questions.
- `sync`: copies each published leaf's ticket status from a markdown board back into its node, translated through the board's status mapping in the nearest `.brigade/config.md` (or `--config`). Reads the board, never writes it.
- `links`: checks that every published node's prerequisites appear in its ticket's `blocked_by`, on the board file with `--board`, else in the node. A prerequisite with children stands for its leaves; a leaf not published yet prints a `pending:` line, which is not a failure. Run it after every publish batch. With `--board` it also reports a ticket whose `parent_ticket` does not name its parent node's ticket, and two tickets that name the same node. Links may be wikilinks, by ticket id or by note file name, or bare ids.
- `status`: the derived status of every epic, of every feature and story that has a ticket, and of every requirement.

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

Clears a finished dish's leftovers: merged item worktrees and branches, the delivery branch and its worktree once main holds them, scratch folders and its own stale lease. Dry run by default; it writes nothing. Output is always JSON: one object for `--dish`, an array for `--all`. With `--json`, both print the same envelope, `{ "schema": 1, "tool": "brigade-busser", "mode": ..., "dishes": [...] }`, which is the shape to build tools on.

```text
brigade-busser (--dish <slug> | --all) [--apply [--from <dry-run.json>]] [--record] [--items-only] [--json]
brigade-busser [--dish <slug>] --manifest <paths.json> [--apply [--from <dry-run.json>]] [--json]
brigade-busser scratch-size
```

- `--dish <slug>`: one dish. The slug must match `^[a-z0-9][a-z0-9-]*$`.
- `--all`: every dish under `.brigade/dishes/`.
- `--apply`: act on the rows the dry run lists as removable. Each row is re-checked right before acting, and a row whose state changed is kept.
- `--from <dry-run.json>`: with `--apply`, act only on the `would_remove` rows saved from an earlier dry run.
- `--record`: write `.brigade/dishes/<slug>/reports/cleanup-<timestamp>.md` (doc `cleanup_report`), which `brigade-validate` checks.
- `--manifest <paths.json>`: also consider paths an outside tool lists, as a JSON array of `{ "path": "out/frames", "reason": "render frames" }` entries (reason optional). The same contract applies: a dry run lists them first and `--apply` acts only on listed rows. A path may go only when it is inside the repo, ignored by git and untracked. It is refused when it is a symlink (`symlink`), outside the repo (`outside-roots`), tracked (`tracked`), untracked but not ignored (`not-ignored`), a worktree or inside one (`inside-worktree`), or `.git`, coordination files or a dish's durable record (`off-limits`). Alone, the report's `dish` is null and `--record` is refused.
- `--items-only`: the limited mode `brigade-execute` runs at handoff (dry run, then `--apply --record`). It needs no acceptance verdict. It lists only item worktrees and item branches whose cook report (`status: done`) names them, that sit in the dish's namespace, are ancestors of the plan's delivery branch, and whose worktree is clean, under the worktree root and still on that branch. Each row is re-evaluated right before it is removed. The delivery branch, scratch, runs, jobs, resources, leases, caches and the store are never listed, and a `--from` preview can only narrow this set. A branch held by a paused rebase or bisect counts as checked out in that worktree even though its HEAD is detached, so the branch and the checkout are both kept. Without the flag the full scope above applies. It does not go with `--manifest`.
- At handoff `brigade-execute` binds its two phases with `--from`: the dry run's JSON is saved to a fresh `mktemp` receipt, and the apply runs `--items-only --apply --from <receipt> --record`. Anything that becomes removable after the preview stays put, and a failed dry run or an empty `would_remove` ends the step without an apply. Running the Busser by hand is unchanged.
- `--json`: print the stable envelope above instead of the bare report or array. `--from` reads either form.
- `scratch-size`: print `{"bytes":N,"warnScratchMb":500}`; `brigade-status` uses it for its hint.

Only finished dishes are swept: one with `reports/acceptance-verdict.md`, an `ABANDONED` marker file (one line: date and reason), or an older dish whose plan items are all done and whose delivery branch is merged into main. An unfinished dish lists nothing.

**Removes:** item worktrees and branches the dish recorded in its cook reports' `branch` field, only when `git merge-base --is-ancestor` proves them merged into main or the delivery branch and the worktree is clean; the dish's delivery branch (the plan's `delivery_branch`) and its worktree, only when main holds every commit of it (a squash merge does not count), the worktree is clean, sits under the worktree root, is not the main checkout and was made before the dish finished; scratch folders `runs/`, `frames/`, `tmp/`, `scratch/` (a run folder that lists artifacts it produced is kept as not-stored); the finished dish's own lease once its last heartbeat is older than `busser.staleLeaseHours`, released through `brigade-coord release` with the owner token the lease file names. Another dish's lease is never touched.

**Jobs, leases and tabs:** when the dish kept a processes registry (`processes.jsonl`, which `brigade-job launch` and `brigade-job tab` append to), the busser also looks at the runs listed there, and only those whose run folder really sits under this dish's `runs/`. It asks `brigade-job status` about each one. A job that finished but left processes running in its group, or one still going past its max wall time, is stopped through `brigade-job kill` (a `job` row); the busser never signals a pid itself, and a pid that now belongs to some unrelated program is left alone. A job still running within its time is kept as `job-running`, and its run folder stays. A run that is over (done, timed out or dead) gets its resource leases freed through `brigade-coord res-break --dead` (a `resource` row per lease), after its job is stopped. Only this dish's registry is read, so another dish's leases are never touched. Terminal tabs the dish opened are listed in `extra.tabs_listed` and never closed. `extra.stopped` and `extra.released` say what `--apply` did; both are empty in a dry run.

**Keeps:** `protected` (main and the default branch, also when the plan names one of them as the delivery branch); `not-created-by-dish` (a merged branch the dish never recorded); `not-contained` (squash-merged or unmerged; for the delivery branch, any commit main lacks); `unknown` (anything unrecognised in the dish folder); `retention` (scratch younger than `keepScratchDays`). **Refuses:** `dirty` (a dirty worktree), `symlink` (never followed) and `checked-out`: a recorded branch, or the delivery branch, checked out in any worktree the dish does not own (the main checkout, one outside the worktree root, or one created after the dish finished) is refused along with that worktree when it sits under the worktree root, at the dry run and again at apply, so live work is never removed. The durable record always stays, as do the other files Brigade writes into a dish folder: `PLAN.md`, `plan.html`, `INTENT.md`, `DESIGN.md`, `CONTEXT.md`, `ABANDONED`, `analyst.md`, `events.jsonl`, `pr-body.md`, `lesson-proposal.md`, `bar.md`, `briefs/`, `packets/`, `reports/` (including a rebuilt report's `.invalid` original), `state/`, `research/`, `recipes/`, `champions/`, `compare/`, `prototypes/`, `trials/`, `processes.jsonl`. Anything else there is kept as `unknown`.

**Never forces:** worktrees go through `git worktree remove` without `--force`, branches through `git branch -d` (never `-D`), and every file removal through one guarded helper that refuses `.`, `/`, the home folder, the repo root, paths outside the allowed roots and symlinks.

**The artifact store:** when the repo has one, a finished dish's `intermediate` and `lost` objects stored since the dish started (the plan's `created` time) are listed as `store` rows with their size, and `--apply` prunes them through `brigade-store prune`, so the store's own rules and lock apply. Their bytes go to `extra.bytes_freed_store`, not `bytes_freed`. Older rows are kept as `predates-dish`; objects of any other class never appear. A row `brigade-store` skips is refused with its reason (`dot-dot`, `outside-root`, `symlink-out`, `path-mismatch`).

**Caches:** a plan may list `disposable_caches`, paths relative to the repo that the operator approved with the plan. Each is a `cache` row and goes on `--apply` when it is inside the store's `cache/` folder, or inside the repo and passing the same checks as a `--manifest` path; otherwise it is refused (`outside-roots`, `symlink`, `off-limits`, `tracked`, `not-ignored`, `inside-worktree`). Every other folder in the store's `cache/` is kept as `cache-not-disposable` with its `bytes` and never removed. `extra.caches` lists them all as `{ path, bytes, disposable }`.

**Disk budget:** with a store budget (`store.budgetGb`, or a station's `storage.budgetGb`), `extra.budget_used_pct` is the store's used share of it and `budget_basis` names the key. Otherwise it is the share of `busser.diskBudgetGb` that `.brigade/` plus the worktree root uses when that is set, or the share of the disk in use from `df -k`. `budget_warning` is true at 90% or more. See [Configuration](configuration.md#busser) for the keys.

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

## brigade-champion

Keeps the best output so far for one quality dimension, the champion, and decides whether new work, the challenger, takes its place. Execute runs it around a champion review; see [Stations](../skills/brigade/STATIONS.md) § Champion review for the whole loop.

```text
brigade-champion prepare --dish-dir <dir> --item <slug> --target <dimension> --challenger <recipe id>
    --challenger-pack <path> --bar <path> --metrics <file> --seed <n> --out <pairing file>
    [--require-labels l1,l2] [--json]
brigade-champion decide --pairing <file> --verdicts <dir> --bar <path> --metrics <file> --target <dimension> [--json]
brigade-champion record --dish-dir <dir> --decision <decide --json output> [--judge <name>] [--judge-validated true|false] [--json]
brigade-champion current --dish-dir <dir> --target <dimension> [--json]
```

- `prepare`: checks the bar's metric gates against the metrics report (JSON, or a markdown proxy report with `metrics` in its frontmatter). When a gate fails it writes nothing and prints `gates: "fail"`; `gateDetail` is one line naming each failing gate and why (`loudness_lufs: value -20 is below min -16`). Otherwise it reads the current champion from `<dish-dir>/champions/<target>.md`, writes the pairing file, and links each side's pack under a neutral name beside it, `packs/q1-A` and `packs/q1-B` (an old link is replaced, a real file never). A seeded random number picks the champion's side, so a seed always gives the same sides. It prints `{ gates, gateDetail, champion, pairing, pairs: [{ pair_id, a_pack, b_pack }], missingLabel }` and never prints which side holds the champion. With no champion it writes a pairing with no pairs. `--require-labels` asks the store for each side's labels and sets `missingLabel` to the first one missing.
- `decide`: reads every verdict for each pair (`<pair_id>.md` or `<pair_id>--<lens>.md`), turns the A and B scores into challenger and champion with the pairing's `champion_side`, and averages challenger minus champion per dimension. LOSE when a metric gate fails, any dimension's mean is -1.0 or lower, or the challenger shows a blocker the champion does not; otherwise WIN when the target's mean is above 0, LOSE below 0, TIE at 0 (a tie keeps the champion). With no champion, passing gates WIN as the first champion. The first line of the text output is the outcome; `--json` prints `{ outcome, reason, target, challenger, champion, challenger_pack, means, verdicts, pairing }`.
- `record`: promotes a WIN only. It writes `champions/<target>.md` (doc `champion`) through a temporary file, then runs `<store> reclass <new> champion` and, when there was one, `<store> reclass <old> superseded`. LOSE and TIE print `nothing promoted: <outcome>`. A re-run after a crash keeps the record and its `previous` and repeats both store calls. It refuses a decision made against a champion that has since changed.
- `current`: prints `{ champion, champion_pack }`, both null when the target has no champion.

The store is `BRIGADE_STORE` when set, otherwise `brigade-store` beside the script. Pairing file:

```json
{ "item": "teaser-cut", "target": "motion", "seed": 7, "champion": "recipe-a", "challenger": "recipe-b",
  "challenger_pack": "/path/to/packs/recipe-b", "champion_pack": "/path/to/packs/recipe-a",
  "pairs": [{ "pair_id": "q1", "a": "recipe-b", "b": "recipe-a",
    "a_pack": "/path/to/compare/teaser-cut/packs/q1-A", "b_pack": "/path/to/compare/teaser-cut/packs/q1-B",
    "a_pack_source": "/path/to/packs/recipe-b", "b_pack_source": "/path/to/packs/recipe-a", "champion_side": "B" }] }
```

Exit codes: 0 done, whatever the outcome; 1 when `record` wrote the record but a store call failed or there is no store (run it again once the store works); 2 for a usage error or unreadable input, including a pair with no verdict and a target that is not a bar dimension.

```bash
scripts/brigade-champion decide --pairing compare/teaser-cut/pairing.json --verdicts compare/teaser-cut/verdicts   --bar bar.md --metrics reports/teaser-cut-metrics.md --target motion
```

```text
WIN
motion: +0.50 (target)
framing: 0.00
reason: motion rose by 0.50 on average
```

## brigade-judge-score

Scores a comparison judge before anyone trusts it: on pairs whose right answer is known, how often it picks right, per group and overall, and how often it keeps its pick when the same two outputs come back with the sides swapped. A judge that always picks A scores about half and never agrees with itself on a swap.

```text
brigade-judge-score <pairs.json> <verdicts-dir> --threshold <file> [--json]
```

- `<pairs.json>`: `[{ "id": "p1", "group": "reel-vs-render", "a": "<path>", "b": "<path>", "label": "A|B|TIE", "swap_of": "p0" }]`; `swap_of` is optional and names the pair this one swaps.
- `<verdicts-dir>`: one verdict per pair, `<id>.md`, carrying `comparison.outcome`: WIN means the judge picked A, LOSE means B, TIE a tie. A TIE is right only against a TIE label. A pair with no usable verdict counts as wrong, and the output names it.
- `--threshold <file>`: `{ "min_accuracy": 0.95, "min_swap_agreement": 0.9, "min_pairs": 30 }`. FAIL when there are fewer pairs than `min_pairs`, overall or any group's accuracy is under `min_accuracy`, swap agreement is under `min_swap_agreement`, or there are no swapped pairs to measure while `min_swap_agreement` is above 0.
- `--json`: print `{ result, pairs, accuracy, groups: { <name>: { pairs, correct, accuracy } }, swap: { pairs, agree, agreement }, reasons, missing }`.

The text output ends with the line `result: PASS` or `result: FAIL`; save it and point `review.compare.scoreRecord` at the file (see [Configuration](configuration.md)). Exit codes: 0 PASS, 1 FAIL, 2 unreadable or malformed input.

```text
pairs: 40
group reel-vs-render: 20/20 correct, accuracy 1.000
group render-vs-render: 19/20 correct, accuracy 0.950
accuracy: 39/40, 0.975 (min 0.95)
swap agreement: 19/20, 0.950 (min 0.9)
min pairs: 30
result: PASS
```

## brigade-ledger

Keeps a station's recipe ledger: one JSON line per run with the full recipe, its hash, its parent and the delta from it, the experiment it belongs to and any metric values. It lints the ledger as a designed experiment and writes a champion's recipe as a knowledge-base note. Plain files only; the row format is in [`skills/brigade/STATIONS.md`](../skills/brigade/STATIONS.md#recipe-ledger).

```text
brigade-ledger append <ledger> <recipe.json> --experiment <id> [--parent <row-id>] [--vary k1,k2] [--metrics <file.json>] [--id <row-id>] [--json]
brigade-ledger lint <ledger> [--ignore k1,k2] [--json]
brigade-ledger note <ledger> <row-id> --champion <champions/<target>.md> --out <file> [--supersedes <path>] [--station <id>]
```

- `append`: records one run. The first row of an experiment declares its variables with `--vary` (none when left out); a later `--vary` that differs is refused. A change outside the declared variables is still recorded, with a warning, and `lint` fails it. `--metrics` takes a file mapping each metric name to `{ value, unit, tool, tool_version }`.
- `lint`: recomputes every hash and delta and checks each row's changes against its experiment's declared variables. `--ignore` replaces the default ignore list, which is `out`. Prints `ok: <n> rows, <m> experiments`, or one line per problem naming the row and the key.
- `note`: writes a pattern-kind note for a champion (recipe, parent, delta, metrics, the champion record's scores and its why paragraph) to `--out`, and prints the one ingest command that would file it: `kb.cli` and `kb.ingest_args` with `--kind pattern --tags <station tag>,recipe,champion --file <file>`. The station tag is the station's `knowledge.tag`, else `station-<id>`, and none on code. `--supersedes` records the previous champion's note in the new one. It never runs the command and never writes to a knowledge base.

Exit codes: 0 ok, 1 refused or lint problems, 2 usage error.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-ledger" append recipes/show.jsonl recipe.json --experiment tempo-sweep --parent r1 --vary tempo
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-ledger" lint recipes/show.jsonl
```

## brigade-media-check

Runs the media station's checks and corrections with ffmpeg and local tools on this machine. It never calls a hosted service. Each metric prints as one JSON line, `{ name, value, unit, tool, tool_version }`, with `pass` added when a threshold was given. See [Stations](stations.md#media-station).

```text
brigade-media-check metrics [--json]
brigade-media-check qa <clip> --spec <json or file> [--cmd <recipe command>]
brigade-media-check wer <clip> --script <text file> [--transcript <text file>]
brigade-media-check syncnet <clip>
brigade-media-check identity <reference image> <image or clip>
brigade-media-check judge --bar <path> --a <pack> --b <pack> --lens <id> --out <verdict.md> [--mode separate|pairwise] [--tie-margin <n>]
brigade-media-check sync-offset <clip> <measurements.json> --max-ms <n> --out <file>
brigade-media-check beat-align <music> <beats.json> <marks.json> --max-stretch <percent> --out <file>
```

- `metrics`: lists the metric ids, their units, and their directions.
- `qa`: checks format, size, fps, frame count, duration, black and frozen frames, cuts, loudness, and true peak against the spec. With `--cmd`, it also refuses a frame-rate chain that uses `minterpolate`.
- `wer`, `syncnet`, `identity`: optional checks for word error rate, lip sync offset, and similarity to a reference image. Each needs a local tool. See [media adapters](stations.md#media-adapters).
- `judge`: writes a comparative verdict from a local vision runner on this machine. `separate` mode, the default, scores each pack on its own. `pairwise` shows the runner both packs at once.
- `sync-offset`, `beat-align`: apply a measured correction, and refuse one past its bound.

A check whose local tool is missing prints `{ name, unavailable: "<reason>" }`. Exit codes: 0 pass. 1 a check failed. 2 a usage error, a correction past its bound, or a tool answer that could not be read. 3 a local tool or runner is unavailable.

## brigade-schema

Rebuilds `schemas/brigade-config.schema.json` from `types/config.d.ts` with ts-json-schema-generator, fetched through npx at a pinned version. It is a contributor tool: nothing at run time needs it.

```text
brigade-schema            regenerate the committed schema
brigade-schema --check    exit 1 when the committed schema no longer matches the types
```

With no network and no npm cache it prints a notice and exits 0.

## brigade-trial

Does the bookkeeping for a design trial. It proves that a stand-in can tell a careful answer from a hasty one, turns a trial's declaration into a priced table of runs, scores one finished build into the trial's run ledger, and reads the scored runs back as factor effects against their noise. It never calls a model and never touches the network: it only runs a stand-in's own `build.sh` and `judge.sh` and does arithmetic. The builds themselves come from [`/brigade:trial`](commands.md#brigadetrial), which hands each run to a plain agent.

```text
brigade-trial check <standin dir>... [--out <file>] [--json]
brigade-trial plan  <trial.md> [--standins <dir>] [--json]
brigade-trial todo  <trial dir> [--json]
brigade-trial judge <trial dir> <run id> <build folder> [--tokens <n>] [--standins <dir>]
brigade-trial read  <trial dir> [--json]
```

- `check`: builds each item of each stand-in three times in fresh temporary folders, once untouched, once with the item's reference answer laid over it and once with its weak answer, and has the stand-in's judge score all three. An item fails unless the untouched build falls short of full marks, the reference scores full marks and is marked valid, and the weak answer scores below the reference. Scores are compared as shares of the checks run, and an item whose three builds report different totals fails whatever its counts say. A stand-in holding a `case.yaml`, a `prompt.md` or a `graders` folder anywhere inside is refused, because a plugin eval would run it as an eval case. It prints one `ok` or `FAIL` line per item and always removes its temporary folders. `--out` also writes those lines to a file, which a trial keeps as `check.txt`; `--json` prints the scores instead of the lines.
- `plan`: reads `trial.md` and picks a layout. One or two factors run every combination, three to seven two-level factors use an 8-row array, and three or four three-level factors use a 9-row array. Every factor needs two or three levels, all the same count, and a trial too big for any array is a usage error that asks you to split it. It prints which effects the layout mixes, then the runs: a pilot (setting 1 on the first model, each item twice, at most 12 runs), the main runs (every setting for every item, model and repeat) and, for an 8-row or 9-row layout, confirmation runs that check the best setting against setting 1. Until `confirm_setting` in `trial.md` names that best setting, the confirmation runs are counted but not listed. It writes the table to `plan.json` beside `trial.md` and prints the run total and a token guess (`cost.tokens_per_run`, 90k a run when unset). Over 60 runs without `cost.cap_reason` it still writes `plan.json` but says the plan is over the cap and exits 1. It also says when `cost.approved_runs` is not recorded yet. A stand-in is looked up in the first place that exists: the entry's own `path` (read from the trial's folder), then the folder `--standins` names by id, then `evals/standins/<id>` under the working folder, then the copy that ships with the plugin. `--json` prints `plan.json` plus the run counts and the token total. It refuses, before it writes `plan.json`, a `trial.md` whose `layout` and `columns` differ from what the factors need, a factor id that a run detail already uses (`standin`, `item`, `model`, `repeat`, `phase`, `setting`) or that is given twice, a factor with no id, a factor that lists the same level value twice, a model listed twice, a trial name the run ledger cannot take as an experiment id (letters, digits, dots, dashes and underscores, starting with a letter or digit), and two runs that would share an id. It also refuses a plan that would drop a run already recorded in `runs.jsonl`, and names the first such run; keep the factors, levels, stand-ins, models and repeats that the recorded runs used.
- `todo`: lists the planned runs that have no row in `runs.jsonl` yet, in plan order, and prints one run id per line. It stops at the number of runs the operator approved, so the runs left over are counted as needing approval, and the last line says how many to build, how many approved runs are left and how many need approval. `--json` prints the list with `remaining` and `unapproved`. It refuses wherever `judge` would: no `plan.json`, no `cost.approved_runs`, or a plan over the run cap with no `cost.cap_reason`. The `/brigade:trial` command builds exactly the ids it prints.
- `judge`: has the stand-in's judge score one build folder for one planned run, then appends the row to `runs.jsonl` through `brigade-ledger`; it never writes the row itself. The row carries the run's settings and its score, passed, total and valid metrics, plus `--tokens` when given. Before judging it refuses when `plan.json` is missing, the run id is not in it, the plan is over the run cap with no `cost.cap_reason`, the run is already recorded, `trial.md` has no `cost.approved_runs`, `runs.jsonl` already holds that many runs, or `check.txt` beside `trial.md` does not show the run's stand-in item passing or holds any `FAIL` line. A lock file beside `runs.jsonl` means two judges racing for the last approved run record only one row. `--standins` works as in `plan`.
- `read`: refuses to rank while any planned main run has no score, and says how many are missing; a missing pilot run does not count. It also refuses to rank when a recorded run is missing from `plan.json` (the plan changed after that run was judged), names the run and exits 1. It also refuses to rank when a recorded run's experiment, factor levels or run details differ from `plan.json` (the trial was replanned after those runs were judged), and names the first run that differs. It names and sets aside each stand-in, item and model cell where every main run scored full marks or every one scored zero. Then, for each factor, it compares each level with level 1: the difference in points beside its noise line (two standard errors of the difference), the same difference per model and per stand-in, a mixed-direction flag when one of those moves up by the bar and another moves down by it, and a call: holds, over the bar but inside the noise, or below the bar. The bar is `min_effect` in `trial.md`, 0.15 when unset. It also prints each setting's mean score and its weakest stand-in and model, and, once confirmation runs are scored, whether the confirmation holds. `--json` gives the same numbers. A difference with fewer than two runs on either side prints `noise n/a` where its noise figure would go, and when it is over the bar its call is `too few runs to estimate noise`. The confirmation holds only when the chosen setting beat setting 1 in the main runs and its confirmation runs show a positive difference that reaches the bar and is at least its noise. When the setting did not beat setting 1 in the main runs, the line says `does not hold` whatever the confirmation runs show. Until every planned confirmation run is scored, the confirmation line reads `confirmation: incomplete, k of n confirm runs scored` and makes no call.

Exit codes: 0 ok. 1 refused, a stand-in proof failed, a plan over the run cap, or `read` with main runs missing. 2 usage error, a broken stand-in (a build or judge that fails, or a judge line the script cannot read), or `brigade-ledger` failing for a reason other than refusing the row.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial" check evals/standins/queue-on-disk --out .brigade/dishes/acme-42/trials/storage-format/check.txt
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial" plan .brigade/dishes/acme-42/trials/storage-format/trial.md
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial" read .brigade/dishes/acme-42/trials/storage-format
```

## brigade-wait

`brigade-wait pr|run|file|lock|job <target> [--repo <owner/name>] [--timeout 30m] [--interval 2] [--grace 60s]`

Waits in one blocking call instead of one turn per check. `pr <number>` runs `gh pr checks --watch`, `run <id>` runs `gh run watch --exit-status`, `file <path>` waits for a file or folder to appear, `lock <path>` waits for a lock file or folder to go away, and `job <run-dir>` waits for the `exit` file a heavy run writes in its run folder (a non-zero code there is a failed finish). When `gh` says a PR has no checks reported, `pr` keeps looking for a grace period (`--grace`, 60 seconds by default) and then finishes with outcome `no-checks` and exit 0; only a failed check is exit 1. It prints one line, `waited on <what>: <outcome> after <elapsed>`, and exits 0 on success, 1 on a failed finish, 2 on bad usage and 124 on timeout. The timeout is 30 minutes unless you pass a number of seconds or a value like `90s`, `30m` or `2h`.

## brigade-run-quiet

`brigade-run-quiet [--log <file>] [--tail <n>] [--max-fail <n>] -- <command> [args...]`

Runs the command once with all its output in a log file (a temp file by default), then prints the exit code, the log path, the lines that look like failures (on a non-zero exit) and the last lines. It exits with the command's own code, so nothing reads the status through a pipe. Read more of the log by range only when that summary is not enough.

## brigade-usage

`brigade-usage [--root <dir>] [--days <n> | --since <date>] [--dish <slug> | --cwd <text> | --match <regex>] [--prices <json or file>] [--json]`

Reports what Claude Code sessions cost, from the transcript files under `--root` (the projects folder of the Claude Code config dir by default). Each assistant message counts once by its message id across all the files in the run (a resumed session that repeats earlier messages is not double counted) and is priced for input, output, cache reads and cache writes (5 minute and 1 hour). The dollar figures are estimates from a built-in price table, not a bill. The result is split by session, by agent type (a subagent transcript's sibling `.meta.json` names it; the main conversation is `main`) and by model. The window is `--days` (7 by default) or `--since`. `--cwd` and `--match` keep only transcripts whose working folder or path contains the text or matches the regex. `--dish <slug>` keeps a transcript when the slug is a whole folder name in any working folder it visited, or its first prompt names `.brigade/dishes/<slug>`; `acme-4` never matches `acme-42`. The dish's own agents show up under `--dish`; for the whole window including the planner, which works in the repo root, use `--since <dish start>` with `--cwd <repo>`. Prices live in the `PRICES` table at the top of the script; `--prices` or `BRIGADE_USAGE_PRICES` (JSON, or a path to a JSON file) overrides them, by family or by exact model id (an exact id wins over a family), for example `{"sonnet":{"input":3}}` or `{"claude-sonnet-4-5":{"input":3}}`; use it when the built-in estimates are off. It reads transcripts and writes nothing.

## Other scripts

- `board-demo` is a contributor tool that draws the animated board shown in [Run a dish](usage.md#watch-the-live-board) through the board's own code. `--check` exits 1 if the committed picture is out of date; `--text` prints every frame as text.
- The agent-panel rows for Brigade's own subagents (role, packet or question, model, context use) are no longer a script: the hooks module `hooks/register.tsx` draws them, with the wording in `hooks/board/lib/agent-row.mjs`.
