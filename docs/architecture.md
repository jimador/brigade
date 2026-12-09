---
title: Architecture
description: How Brigade is built, from the Planner session and the workflow scripts to the artifacts on disk, the git model and the guard rails.
---

This page explains how the parts of Brigade fit together and why each one is built the way
it is. Read it when you want to change Brigade itself, or understand why it refuses
something.

![The Brigade pipeline: scouts fan out, the Planner decomposes, cooks implement in parallel, and the inspector gates every diff](assets/svg/ember-pipeline.svg)

## The shape of a dish

```mermaid
flowchart LR
    Board[board / ticket] --> Planner[Planner: plans once]
    Planner --> Research[brigade-research: scouts fan out]
    Research --> Plan[PLAN.md: DAG of work packets]
    Plan --> Execute[brigade-execute: cook, inspect, land]
    Execute -->|escalation ladder, circuit breaker| Execute
    Execute --> Delivery[delivery branch]
    Delivery --> PR[one PR]
    PR --> Human[human review]
    Human --> Retro[analyst retro]
    Retro -->|LEARNINGS + heuristics| Planner
```

Three workflow scripts drive the fleet, and none of them is a model deciding what to do next:

- **`workflows/brigade-research.js`** fans research questions out to scouts and collects
  their structured briefs.
- **`workflows/brigade-execute.js`** runs the whole item DAG: worktree creation, the
  escalation ladder, adversarial review, rebase-and-fast-forward landing, cleanup and the
  circuit breaker. It validates each cook report and verdict with `brigade-validate` before
  trusting it.
- **`workflows/brigade-review.js`** runs a standalone, tier-scaled advisory review of a
  branch, PR or commit range: findings only, never a PASS or FAIL gate, never a PR comment.

The Planner supplies the plan and the scripts drive the pipeline. Control flow lives in
JavaScript, so retries, ordering and failure handling are deterministic instead of being
re-decided by a model on every turn.

Some work runs beside the pipeline rather than inside it: `/brigade:review` for on-demand
review, `/brigade:roadmap` for planning an initiative across many tickets, and
`/brigade:design` and `/brigade:ui` for design work before a ticket is cooked.

## Roles

| Role | Runs as | Job |
| --- | --- | --- |
| Planner | the session itself | intake, decomposition, dispatch, merge coordination, ticket updates. Never implements; reads code only when that costs less than a scout |
| Scout | `brigade-scout` | answers one focused codebase question with a compact brief |
| Cook | `brigade-cook` | implements exactly one work packet in its own worktree |
| Heavy cook | `brigade-cook-heavy` | the same contract, for hard packets and rework after a FAIL |
| Inspector | `brigade-inspector` | adversarial PASS or FAIL on one diff; blind plan check; acceptance pass over a landed dish |
| Analyst | `brigade-analyst` | retro over a dish's artifacts with 1 to 3 process proposals; up to 5 in intensive mode |
| Design | `brigade-design` | design swag for one ticket; never claims or cooks |
| Designer | `brigade-designer` | the live UI design loop behind `/brigade:ui`; never edits product code on the ticket's branch |
| Steward | a general-purpose agent pinned to `sonnet` | worktree creation, rebase, landing, cleanup |
| Busser | `brigade-busser` | sweeps a finished dish's leftovers (merged worktrees and branches, scratch folders, a stale lease); dry run first, never decides what counts as accepted. In no tier ladder |
| Proxy | `brigade-proxy` (haiku), `brigade-proxy-heavy` (sonnet) | runs one local job (a render, a model run) from a locked run recipe for a station kind: launches it detached, then on resume measures it against the recipe's thresholds and writes a typed report. Never judges quality |

The Planner also keeps a ledger of its own at `state/planner.md`, which `brigade-status`
prints. Every subagent role is swappable: see [Configuration](configuration.md).

## The Planner's brain is a router

`skills/brigade/SKILL.md` stays under 500 lines. Standing rules come first, because they are
the part that survives context compaction. Then comes a phase-by-phase checklist where every
phase names what "complete" means and points at its companion: `DECOMPOSE.md`, `EXECUTE.md`,
`HANDOFF.md`, `COORDINATION.md` and `CONFIG.md`. Rule ids `P1` to `P7` and `D1` to `D7` live in
`DECOMPOSE.md` and never change, because retros and plan checks cite them.
`test/regression.sh` enforces the size, reference and description budgets, and `evals/` holds
the `claude plugin eval` suite that exercises the plugin in a fresh session.

## Why it is built this way

**The expensive model is the scarce resource.** The session model plans, and that is all.
Everything token-heavy runs on cheaper subagents. The granularity rules exist to make cheap
models viable: a packet that names exact files, pastes the contracts and gives a verification
command turns a weak model into a reliable one. Before dispatch, `brigade-rehearse` runs each
packet's `premise:` lines and Verify commands on the base branch, so a packet built on a false
premise is caught before a cook spends tokens on it.

**Reports are information, not instructions.** Scouts, cooks, inspectors and the analyst
report what they did and stop. They never direct the next action; the Planner decides every
next step. That keeps a confused subagent from steering the run.

**Blind derivation beats review.** The inspector's plan check sketches its own decomposition
before reading the Planner's, then compares. Reviewing a plan you have already read anchors
you to it; deriving one independently does not.

**State is on disk, not in the conversation.** `PLAN.md` frontmatter carries item statuses,
DAG edges, file ownership and attempt records. Reports and verdicts carry typed frontmatter.
So resume is mechanical: a new session reads the ledger, not the history. Where the filesystem
and the plan disagree, the filesystem wins.

**A refused write still lands.** When an agent's own file write is refused, it returns the
full artifact text, and the workflow writes it to disk verbatim with one closing line saying
it was transcribed. The artifact stays on disk even when the agent could not put it there.

**The wire protocol is runtime-neutral.** Claude and Codex use the same schemas, paths,
statuses, branch names and attempt records. A per-dish lease makes that shared state
single-writer: different dishes may run at once, but two runtimes cannot change the same dish
at once. Path leases go further and stop two dishes from editing the same hot file. A lease
never expires on its own; taking one over needs a check of the live repo and your approval.
Sharing a repo with a Codex Brigade session through leases is experimental and is not packaged.

**Failure is evidence, not noise.** The circuit breaker stops a run after repeated FAILs,
because that pattern almost always means the plan's premises were wrong. A subagent that ends
without its structured return, such as one that hit its turn cap mid-report, costs its item
one attempt and never aborts the other items in the run.

## Artifacts on disk

Everything lives under `.brigade/`, which is never committed: onboarding adds it to
`.git/info/exclude`.

```text
.brigade/
  config.md                  # board wiring: source, board id, identity, statuses, Repo keys
  config.local.json          # personal settings layer for this repo
  overrides/                 # personal prompt overrides for this repo
  coordination/              # dish leases, path leases and their mutexes
  LEARNINGS.md               # append-only retro notes
  roadmaps/<slug>/           # roadmaps, at roadmap_dir (this is the default)
  reviews/<slug>/            # standalone /brigade:review reports
  dishes/<slug>/
    PLAN.md                  # the DAG and every work packet
    plan.html                # optional page rendered by brigade-plan-view
    DESIGN.md                # design swag, when there was one
    CONTEXT.md               # gathered context sources
    briefs/                  # scout briefs
    reports/                 # cook reports, verdicts, plan checks, red-team records
    state/                   # working-memory ledgers, including the Planner's
    analyst.md               # retro
  worktrees/                 # the delivery worktree and per-item worktrees
```

Every artifact type has a fixed envelope, body outline, length budget and authority rule:
what counts as a valid source for that type's claims. The registry is
[`skills/brigade/SCHEMAS.md`](../skills/brigade/SCHEMAS.md), and `brigade-validate` checks
conformance mechanically, so the Planner never has to read artifacts to trust them. See
[Artifacts](artifacts.md) for a reader's tour.

## Git model

**Branches** are named for what they deliver, never for the process that made them, so no
branch name contains "brigade". Each dish has a delivery branch in the repo's own convention,
such as `feat/<slug>`, and each work packet has an item branch,
`wip/<delivery-slug>/<item-slug>`, deleted at landing.

**Worktrees** isolate cooks. The standing delivery worktree is created once per dish, and the
steward creates each item's worktree before its first cook attempt. Teardown refuses a dirty
worktree.

**Landing** is serialized behind a lock, one at a time, because the delivery branch is a single
moving target. Each landing first runs a contamination check against the main checkout:
anything modified or untracked outside `.brigade/` aborts it. Then it rebases the item branch,
fast-forwards delivery onto it, and confirms the branch really is contained in delivery before
deleting anything.

Claude Code's native worktree support was evaluated and not adopted. Its base ref is
`origin/HEAD` or `HEAD` rather than a moving delivery tip that dependent items branch from,
its branch names are generated rather than delivery-scoped, it lives in `.claude/worktrees/`,
and it has no rebase-then-fast-forward landing.

## Guard rails

A **PreToolUse** hook (`hooks/guard.sh`) blocks broad staging (`git add -A`, `git add .`,
`git commit -a`, git pathspecs it cannot inspect, and the same commands hidden in `env`,
`sh -c`, command substitution or heredocs) and refuses to let `.brigade/` be staged at all.
It fails closed: if it cannot parse a command, it blocks it.

A **SubagentStop** hook validates the artifacts a cook, heavy cook, inspector or scout just
wrote, and blocks the stop so the agent fixes its own malformed output while that is still
cheap. It also reads the output path from the agent's dispatch prompt and blocks when that
file was never written. It gives up after two rounds per agent rather than risk a stuck
subagent. Its matcher names each agent type in full, because a matcher containing the plugin
scope colon compiles to an unanchored pattern where a shorter name would swallow a longer one.

A **PostToolUse** hook (`hooks/turn-budget.mjs`) counts a running Brigade subagent's tool
calls, tells it its budget on the first call, and warns it twice as it nears `maxTurns`, so it
wraps up and reports instead of stopping silently. The `budgets` config key tunes it.
Contract-first planning rides the same
rails: an item marked `contract: true` owns its paths, and `brigade-scope` checks every later
item's diff against them.

The **SessionStart** hook matches `fork` as well as `startup`, `resume`, `clear` and
`compact`, so a forked session gets the same mechanical snapshot as its parent instead of
planning against stale worktree and lease state.

## The busser

The busser is the cleanup role, named after the restaurant busser who clears tables once the guests leave. `scripts/brigade-busser` does the work; `brigade-busser` the agent (haiku, 40 turns, dispatched as `brigade:brigade-busser`) only drives it. `/brigade:busser` is the command.

**Only finished dishes.** A dish is finished when it has `reports/acceptance-verdict.md`, an `ABANDONED` marker file, or (for older dishes) every plan item done and the delivery branch merged into main. An unfinished dish lists nothing. The busser never decides what counts as accepted; verdicts and the plan do.

**What it sweeps.**

- Item worktrees and item branches the dish recorded in its cook reports' `branch` field, only when `git merge-base --is-ancestor` proves them merged into main or the delivery branch and the worktree is clean.
- The delivery branch and its worktree, once main holds every commit of the branch (after a local handoff a person fast-forwarded main, say). A squash merge does not count. The worktree must be clean, under the worktree root, not the main checkout, and made before the dish finished.
- The dish folder's scratch folders: `runs/`, `frames/`, `tmp/`, `scratch/`. A run folder that lists artifacts it produced is kept as not-stored.
- The finished dish's own leftover lease, once its last heartbeat is older than `busser.staleLeaseHours`. It is released through `brigade-coord release` with the owner token the lease file names, so nothing is forced. Another dish's lease is never touched.
- With an artifact store, the `intermediate` and `lost` objects the dish stored after it started, pruned through `brigade-store prune` (bytes in `extra.bytes_freed_store`). `source`, `final`, `champion`, `superseded` and `evidence` objects, and anything stored before the dish began, are never touched.
- Caches the plan lists under `disposable_caches`, which the operator approved with the plan. Any other cache in the store's `cache/` folder is only listed with its size.

**What it keeps.** The durable record always stays, with every other file Brigade writes into a dish folder: `PLAN.md`, `plan.html`, `INTENT.md`, `DESIGN.md`, `CONTEXT.md`, `ABANDONED`, `analyst.md`, `events.jsonl`, `pr-body.md`, `lesson-proposal.md`, `bar.md`, `briefs/`, `packets/`, `reports/` (including a rebuilt report's `.invalid` original), `state/`, `research/`, `recipes/`, `champions/`, `compare/`, `prototypes/`, `trials/`, `processes.jsonl`. Every row it will not remove carries a reason: `protected` (main and the default branch), `not-created-by-dish`, `not-contained` (squash-merged or unmerged), `unknown`, `retention` (younger than `keepScratchDays`), or refused as `dirty`, `symlink` or `checked-out`. A recorded branch or the delivery branch checked out in any worktree the dish does not own, including the main checkout and one created after the dish finished, is refused along with that worktree, so live work is never removed.

**Dry run, then apply.** The default is a dry run that writes nothing and prints JSON. `--apply` acts only on rows the dry run lists as removable, or with `--from` only on the `would_remove` rows saved from an earlier dry run, and re-checks each row right before acting. A row whose state changed is kept. `--record` writes `reports/cleanup-<timestamp>.md`, which `brigade-validate` checks.

**It never forces.** Worktrees go through `git worktree remove` without `--force`, branches through `git branch -d` (never `-D`), and every file removal through one guarded helper that refuses `.`, `/`, the home folder, the repo root, paths outside the allowed roots and symlinks.

**Disk budget.** With a store budget set (`store.budgetGb`, or a station's `storage.budgetGb`), `extra.budget_used_pct` is the store's used share of it. Otherwise it is the share of `busser.diskBudgetGb` that `.brigade/` plus the worktree root uses, or the share of the disk in use from `df -k` when no budget is set. `budget_warning` turns true at 90% or more. `brigade-status` hints at `/brigade:busser` when finished dishes hold more scratch than `busser.warnScratchMb`. See [Scripts](scripts.md#brigade-busser) and [Configuration](configuration.md#busser).

## The proxy

Some work is a long local job rather than code: a render, a transcription, a model run. A
station kind can name the proxy as its agent (`brigade:brigade-proxy`, with
`brigade:brigade-proxy-heavy` as its heavy rung), and execute then runs the item as a job.

**Launch and return.** The proxy checks the run recipe against the hash locked with the plan,
checks the inputs and the tool, takes the item's resource leases, and starts the job with
`scripts/brigade-job launch`, which detaches it into its own process group and tracks it
through plain files in `.brigade/dishes/<slug>/runs/<id>/`. Execute returns with the item
`running`. No agent waits on the job and nothing runs as a daemon; the wrapper that writes the
heartbeat and the exit code is a small process that lives exactly as long as its job.

**Resume.** The `job-watch` monitor (`brigade-job watch --all`) prints a line when a job
changes state. The session then calls execute again with the run folder in `resume`. The
proxy reads the job's state, runs the recipe's metric commands, applies only the corrections
the recipe allows, records the run in the recipe ledger, stores the outputs, writes
`reports/<item>-proxy.md`, and releases the leases. The inspector then reviews that report.

**Measurements, not judgements.** A proxy reports each metric with its threshold and pass or
fail, and nothing else. `brigade-validate` rejects a proxy report that carries a verdict, a
quality call, a score, a winner or an approval. Whether the work is good stays with the
inspector and the reviewers, who run on sonnet or stronger.

**Failure is visible.** A job that dies, stalls or runs past its wall clock fails its item with
that state, and the item's ladder decides whether a fresh run follows. After the dish, the
busser stops any job process the dish recorded that outlived its run and frees leases whose
holder run is proven dead. See [Scripts](scripts.md#brigade-job) and
[Configuration](configuration.md#agents-per-role).

## The build step

`workflows/brigade-*.js` are generated. Workflow scripts cannot import at runtime, so
`scripts/brigade-bundle` splices `workflows/config.js` (tier policy, agent roles, config
merging, artifact schemas) verbatim into each script at the `//@BRIGADE_CONFIG@` marker.

Edit `workflows/src/*.js` and `workflows/config.js`, never the generated output.
`brigade-bundle --check` fails when the committed output has drifted, and `test/gate.sh` runs
it with the rest of the verification gate.
