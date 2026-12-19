# Execute — Phases 3–5

Read when: before pre-flight, when a ledger returns, and when resuming mid-execute.

## Contents

- Pre-flight
- Invoke brigade-execute
- Champion review
- Apply the ledger
- When an agent's write is refused
- Stop conditions
- Jobs run by a proxy
- Landing, worktrees, and working memory
- Resource leases
- Waiting and quiet output
- Resuming mid-execute
- Complete when

## Pre-flight

Reacquire the dish lease, then reconcile PLAN.md, artifacts, branches, and worktrees before
dispatch. Collisions are stop conditions (below); before creating the delivery worktree, run
`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" preflight <dish-slug> --branch <delivery-branch>`.
List UNCHECKED entries (offline, no `gh`) in the pre-flight report; never assume them clean.

Then run `brigade-coord hot-files` and take a path lease on every hot file the plan lists:
`brigade-coord path-acquire <dish-slug> <owner> <paths…>`. Exit 3 is a pre-flight collision:
report the other dish and stop. `release` at handoff drops the path leases with the dish lease.

Before the first dispatch, prove the landing path. `git status --porcelain` in the main
checkout shows nothing outside `.brigade/`, or the stand-down check refuses every landing and no
prompt override can pre-approve it: ask the operator to commit, stash or exclude it, or plan to
land each item by hand. Run the repo's commit and push hooks once in the delivery worktree, and
give every worktree the fleet creates what they need, gitignored env files included. When the
repo signs commits, make one throwaway signature just before each wave and each hand landing.
Five passed items once refused to land, a pre-push build burned four push attempts on missing
env files, and a locked signing agent stopped landings halfway four times.

Name branches and worktrees for what they deliver, never for the process (no "brigade" in
either). Pick a short delivery slug at plan time and record it in PLAN.md frontmatter as
`delivery_branch:` — e.g. `feat/config-users`, `fix/async-401`, `docs/everyday-setup` —
matching the prefix convention the repo already uses (check `git log` and existing
branches). Cut it from the repo's main line and create the standing delivery worktree once,
before dispatch, under the worktree root (`worktreeRoot`, default `.brigade/worktrees/`, tidy and git-excluded):

```bash
git worktree add <worktreeRoot>/<delivery-slug> -b <delivery-branch> <main-line>
```

Set every item about to be dispatched to its dispatched-equivalent PLAN.md status. On the
first dispatch of the dish, move the source ticket to in-progress and post a short
human-facing comment (plain language, no jargon, no local paths). Then generate the execute
args with a script that reads `.brigade/config.md`'s gate commands and the plan's item list
and prints the JSON; never hand-escape packet text into args, which failed to parse twice.

## Invoke brigade-execute

Invoking `brigade-execute` is the Planner's opt-in to multi-agent orchestration for the
cook/inspect/land loop. Invoke the Workflow tool by name, `name: "brigade:brigade-execute"`,
the same as research — never by `scriptPath`, which the tool rejects for plugin-cache
files — with args (may arrive as a JSON string): `{ dishDir, repoRoot, now, tier, deliverySlug, deliveryBranch, gate: [],
maxParallel, overrides, promptOverrides, writing, validator, rulings, busser: true, eventLog: true, station, stations, items: [{slug, status, dependsOn: [],
heavy, kind, station, files, packet}] }`. `rulings` is the list of `OR<k>` lines under
`### Operator rulings` in PLAN.md (DECOMPOSE P12). Every inspector checks the diff against them,
so leave none out. `validator` is the absolute path of `brigade-validate` in the helpers directory
the session-start state names; pass it every time, since workflow agents often have no
`CLAUDE_PLUGIN_ROOT`. `packet` is the item's full, standalone work-packet text; `gate` is the repo's
verification gate commands (resolved `gate` wins over `.brigade/config.md`); `overrides` is
the `config` object from `brigade-config resolve --json --station <plan station>` (no `station:`
in the plan means no `--station`; passing the whole resolve output also works — the scripts
unwrap `.config`). Set `overrides.worktreeRoot` to the output of `brigade-config get worktreeRoot`,
an absolute path, so worktrees land where the operator configured them; `promptOverrides` comes from
`brigade-config prompts --json`, as in Phase 1; `writing` is the output of
`brigade-config writing --json`, which hands each cook and inspector its writing rules. When
building `items` from PLAN.md, map frontmatter `depends_on` → `dependsOn` (the script also
accepts `depends_on` as an alias), and copy each item's `kind` when it has one.

Copy each item's packet `files` list into `files` too. Items whose files are all docs (markdown,
text, `docs/`), tests (`test/`, `*.test.*`, names with `Test`) or config (json, yaml, toml,
properties, dotfiles) share one inspector dispatch once they have all finished cooking, instead of
one inspector each. The inspector still writes one verdict file per item and returns one verdict
each, so a FAIL sends only that item to rework. Code items, heavy items, reworks and an item with
no `files` keep their own inspector.

An item with a `kind` is cooked by that kind's agent and checked against that kind's gate, which
the inspector is shown too; a kind with no gate of its own runs the repo gate. An item with no
`kind` runs exactly as before. A `kind` the resolved station does not define stops the run before
anything is dispatched, with an error naming the item and the kind: fix the plan, not the
workflow. Pass `busser: true` so the busser tidies landed item worktrees once the last item
lands (see HANDOFF.md, Busser at handoff); a busser failure is logged and never fails the dish.

An item may name its own `station`; otherwise it runs in the dish's. Pass the dish's station id
as `station`. For each other station an item names, run `brigade-config resolve --json --station <id>`
once, add that station's `brigade-config prompts --json --station <id>` output to it under
`prompts`, and pass it as `stations: { <id>: ... }`. That item then gets its station's agents,
inspector and prompt additions. Its gate is its kind's own gate, else its station's resolved
`gate`, else the dish's. An item whose station was not passed stops the run before any dispatch.

Pass `eventLog: true` and execute appends one JSON line per item or attempt change
(`dispatched`, `verdict`, `rework`, `landed`, `failed`) to `.brigade/dishes/<slug>/events.jsonl`,
each with `v: 1`, `dish`, `seq`, and `attempt`, `station` and `kind` where they apply. `seq`
carries on from the last line already in the file, so a resumed dish never repeats one; readers
dedupe on `dish` and `seq`. When `events.sink` is set, the same lines go there too; a sink that
fails is one warning and never fails the dish. The runtime has no clock, so `ts` is the run's
`now`. The lines also come back in the result as `events`; do not append them again or renumber them.

The script runs the whole DAG: per-item worktree creation, the tier's escalation ladder
(haiku retry → heavy cook, in order), adversarial review, linear rebase + fast-forward
landing, cleanup, and a circuit breaker on repeated failure. Before a rework cook it moves the
earlier verdict to `reports/<item>-verdict-<n>.md` (`<n>` is the next free number) and names
that file in the rework prompt, so `verdictPath` is always the latest verdict and the earlier ones
stay beside it. It returns one ledger:
`{ items: [{slug, status: 'done'|'rework-needed'|'blocked'|'blocked-on-dep'|'skipped'|'running'|'failed',
attempts, landedRange, reportPath, verdictPath, findings, blockedReason}], stoppedEarly,
reason }`.

## Champion review

For an item whose kind sets `compare: champion` (or a `compare` object), pass
`champion: { target, bar, challenger, challengerPack, metrics, seed? }` on the item: the bar
dimension the item tries to improve, the locked quality bar path from the plan, the new output's
recipe id and evidence pack, and its metric report. Other items need nothing and run as before.

After the item's inspector PASS, execute runs it in this order:

1. A steward runs `brigade-champion prepare`. When a metric gate fails, nothing is compared:
   the item lands and the summary records `LOSE` with the failed gate. Otherwise the script
   seals a random pairing (seeded, written under `compare/<item>/`) of the new output and the
   current champion, labelled only A and B. With no champion yet there is nothing to pair.
2. One blind judge per station review lens (`review.compare.critics` changes the count): a
   comparative inspector (Mode 5), or the kind's `compare.agent`, or its `compare.command`.
   A command runs once per lens with the bar, both packs and the lens and writes a verdict: exit
   0 with a valid verdict counts, exit 3 records "comparison skipped: judge unavailable", any
   other exit or an invalid verdict records "comparison failed: judge error" and blocks the item.
   With `compare.requireLabels`, a side missing a label goes to `compare.fallback`, or is
   skipped with "comparison skipped: missing label <label>". Nothing is promoted when it skips
   or fails.
3. After the item lands, inside the same land lock, a steward takes the `champion.<target>`
   lease, runs `brigade-champion decide` and `record`, and releases the lease. Only a WIN is
   promoted; the previous champion is kept as `superseded` so the human can revert.

The ledger then carries `champion_review: [{ item, target, outcome, champion, previous, judge,
judge_validated, note }]`, where `judge` is the agent name or `command` and
`judge_validated` is `review.compare.gating`. Copy it into the handoff (HANDOFF.md,
Champion review at handoff).

## Apply the ledger

The ledger is a subagent's claim about artifact state, not the state itself: any artifact
assertion you write into PLAN.md or a landing note — verdict existence, who wrote a file,
reconstruction counts, gate reruns — derives from an artifact scan (`brigade-validate`,
`brigade-status`, or the file's own frontmatter), never from a workflow return value
alone. Telemetry is provisional until disk-verified; where they disagree, the artifact wins
and the discrepancy is itself a finding.

For each item: mirror `status` and `attempts` (each `{agentType, result}`) into PLAN.md,
record `landedRange` beside it when present, check that the item's `reconstructed:` lists each
rebuilt report the steward added at landing (the steward writes that entry into PLAN.md itself),
and transition a board-ticket item live per
SKILL.md's Status mapping (in-progress → done, or → blocked), never batched. Then run the
retro-readiness check: every `done` item has a populated `attempts:` entry in PLAN.md and
both a surviving `reports/<item>-cook.md` and `reports/<item>-verdict.md` on disk (a reworked
item also keeps its earlier `reports/<item>-verdict-<n>.md` files; never delete them) —
subagents have returned verdicts to the ledger without writing the file, leaving resume and
retro blind on exactly the items most worth auditing. Reconstruct any missing artifact from
the ledger's structured data (attributed as such) before the dish counts as retro-ready, and
report it as healed, never folded into a clean pass. A rebuilt report, whether the steward
or you wrote it, keeps the cook's original (copied to `<report>.invalid` when one existed,
never overwritten or deleted), carries `reconstructed_by:` in its frontmatter, and is listed
in the item's `reconstructed:` even when the ledger said `[]`: `brigade-validate` fails a
rebuilt report its plan item does not list. A rebuild holds no command output, so it is never
the cook's evidence; cite the inspector's own re-run for that item instead. A reconstructed
verdict that gated a heavy or otherwise high-risk item gets a real re-inspection: rebuilding it from telemetry
drops the gate-rerun evidence that made it worth anything. Then act on status:

- `done` — landed and cleaned up; nothing further.
- `skipped` — was already `status: done` in PLAN.md when the script started (resume).
- `blocked-on-dep` — a dependency did not land this run; re-invoke execute once it does.
- `running` or `failed` — a job item (see Jobs run by a proxy).
- `rework-needed` — PASS, but landing failed; `blockedReason` names which: a rebase
  conflict, contamination in the main checkout, or a branch not contained in the delivery
  branch. Resolving a conflict changes the shipped diff: fix it in the item worktree, have a
  fresh inspector re-inspect the resolved state, then land it yourself by the same recipe
  (contamination check, rebase, fast-forward, cleanup) — the one path the script cannot retry unattended.
- `blocked` — `blockedReason` names the cause. A steward-create failure or a cook-reported
  readiness/underspecified-value block needs a decision-ready question: name the exact value
  needed, never guess one to keep moving — a cook that blocked on an impossible packet step
  instead of inventing a workaround did its job, so rule on the question and fix the packet
  rather than re-dispatch the contradiction. A ladder exhausted with no PASS is your rung 3:
  fix it yourself (announced, minimal diff), have a fresh inspector verdict it, then land it
  the same way. An item
  the tripped breaker never dispatched is handled under `stoppedEarly`.
  A land that stops with a `delivery branch moved:` line means a cook committed in the delivery
  worktree instead of its own, so inspect the delivery branch before you go on.

### Record why an attempt ended

Mirror each non-`done` attempt with a `cause:` (`inspector-fail | scope-fail | turn-limit | wrap-up |
blocked-missing-fact | blocked-other | no-result`) per the plan schema. Tell `turn-limit`
from `wrap-up` with `.brigade/state/turn-budget.jsonl`. A line carries an `agent_type` and
an `at` timestamp, not an item: match both to the item's dispatch window (its attempt's
start to its report or return) to tie a line to an attempt. An agent that has a `soft` or
`final` warning line and then returned a `blocked` report with the work committed or parked
ended by `wrap-up`; one that has no report and ran out of turns is `turn-limit` (or
`no-result` when no warning and no report exist). An attempt on the `escalation` trigger also
records `reason: slip | framework-semantics | other`.

A `blocked-missing-fact` is answered, not escalated. Answer the cook's question from the
briefs on disk, or dispatch one scout when they do not hold it; put the answer into the
packet, and re-dispatch the item on the same rung with `trigger: answer-retry`. Never move
up to a stronger model for a missing fact. In the same turn, write an answer that widens the
item's files or changes a contract value into PLAN.md, which the inspector and `brigade-scope`
judge against, and patch every undispatched packet with the same gap. Never edit a packet
while its item is dispatched; the change goes into the next attempt. A shared-file edit on an
unrecorded instruction was correctly failed, a fact filed only in LEARNINGS.md was paid for
twice, and editing a live packet cost a rework twice.

### Keep the plan page current

After every PLAN.md change (statuses, attempts, parked rows), run
`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-plan-view" <PLAN.md>` and publish or refresh the
page with the runtime's own page tool, the same file to the same page each time. Operator
comments on the page become plan edits or `## Parked` rows (`id | question | reopens at |
raised`), never silent drops. On a cross-runtime handoff, republish from the file.

`stoppedEarly` means the circuit breaker tripped (repeated FAILs across items, or an item's
ladder exhausted) — evidence of invalid starting assumptions, not bad luck. Do not
re-dispatch: re-plan from first principles (re-derive what is being built, re-scout the
packet's premises, question the decomposition) and bring the operator in only if the
requirements themselves look suspect; a third rework attempt on a wrong premise is the most
expensive way to discover it.

## When an agent's write is refused

A refused Write still has to land its artifact.

- Every dispatched reviewer or writer is told: when its Write is refused, put the exact full
  artifact text at the end of its final message, and do not work around the refusal.
- The workflows (execute, research, review) write that returned text out themselves.
- For an artifact you dispatched by hand (plan check, acceptance pass, analyst, a standalone
  scout or inspector), write the returned text to the artifact path verbatim, add one last line
  saying it was transcribed and why, and run `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate"` on it.
- Never edit the text. A transcription copies; it does not fix.

## Stop conditions

These are the only reasons to interrupt a dish between plan approval and handoff; nothing
else is a reason to stop and ask.

- A pre-flight collision — report what is in flight (the branch, the PR URL, or the other
  dish's overlapping items) and stop; never rename around it or defer it as a merge problem.
- A `blocked` item that needs a decision — name the exact value; never guess one.
- `rework-needed` (rebase conflict) — fix in the item worktree, a fresh inspector re-inspects, land yourself.
- The ladder exhausted with no PASS — rung 3: fix it yourself, announced, minimal diff; a fresh
  inspector (never you) writes its verdict before it lands the same way.
- `stoppedEarly` — re-plan from first principles; bring the operator in only if the
  requirements themselves look suspect.

## Jobs run by a proxy

A station kind whose `agent` is `brigade:brigade-proxy` (heavy rung `brigade:brigade-proxy-heavy`,
`TIERS.md` § Proxy rungs) runs a local job, such as a render, from a run recipe instead of
cooking code. Copy each such item's `recipe`, `recipe_sha256`, `resources`, `attempt` and
`runDir` from PLAN.md into `items`, plus `ledger`, `parent` and `experiment` when it records
to a recipe ledger. Execute refuses a job item with no `recipe_sha256` before any dispatch: the
hash is locked with the plan at approval (`SCHEMAS.md` § run_recipe).

- **Launch.** Execute sends the proxy in launch mode, which takes the item's resource leases
  (the exact `brigade-coord res-acquire` lines are in its prompt), starts the job with
  `brigade-job launch`, and returns. The item comes back `running` with its `runDir`; set
  `status: running` and `run_dir` in PLAN.md. Nobody waits: no agent holds a turn while the
  job runs, and a `running` item is left alone by later execute calls.
- **Resume.** When a `job-watch` monitor line (`brigade-job watch --all`) or
  `brigade-job status <run-dir>` says the job ended (done, dead, stalled or timed-out),
  re-invoke execute with the same args plus `resume: [<run-dir>]`. The proxy in resume mode
  measures the run against the recipe, writes `reports/<item>-proxy.md`, releases the leases,
  and a done run goes to the inspector, whose PASS makes the item `done`. Resume is safe to
  repeat; a job still running comes back `running` unchanged.
- **Failure states.** Resume fails the item with `runState`: `dead` (the wrapper is gone and
  no exit was recorded, or it was killed), `stalled` (its heartbeat stopped), `timed-out` (it
  hit the recipe's `maxWallSec`), or `done` with a changed recipe or an inspector FAIL. A
  recipe whose hash differs from `recipe_sha256` always fails. Nothing is retried on its own:
  the result's `nextAttempt` names the ladder's next rung, so set the item's `attempt` to it,
  `status: rework`, and re-invoke execute to launch a fresh run folder. `nextAttempt: null`
  means the ladder is exhausted and the item is `blocked`, handled like any exhausted ladder.

A dish cannot enter handoff while any item is `running`: wait for its job, resume it, and
apply the ledger first.

## Landing, worktrees, and working memory

Worktrees are script-owned, not native. The steward stage creates each item's worktree
(`git worktree add <worktreeRoot>/<delivery-slug>--<item-slug> -b
wip/<delivery-slug>/<item-slug> <delivery-branch>`) before its first cook attempt, and on
PASS lands it: a stand-down check first — `git status --porcelain` against the main checkout
— refuses to land if anything outside `.brigade/` is modified or untracked, so a stray cook
can never contaminate the main checkout; then rebase in the item worktree, `--ff-only` merge
in the delivery worktree, then removes the worktree and branch. The Planner never runs these
commands directly; PLAN.md still gets the landed SHA range for traceability.

The workflow gates every cooked attempt before inspection: it runs `brigade-scope` and
`brigade-scope --tests` on the item branch and reads their exit lines itself. A changed path
outside the packet or a contract-owned path fails the attempt with `cause: scope-fail` and one
blocking finding per path, and the next rung reworks it. A deleted, trimmed or skipped test
does not fail the attempt, because a moved or merged test reads the same: its flags go into the
inspector's prompt, and the inspector rules on each one. Mark an item `drops_tests: true` when
its packet removes tests on purpose, so nothing is flagged. The inspector
runs `brigade-scope` too, so a gate that could not run still has a check behind it. Run both
yourself before a landing you perform by hand (rework, rung-3, manual landing).

A blocked or turn-limited attempt lands nothing, so its worktree and branch are kept, work
left uncommitted included; the retry's steward finds them existing and reuses them as a
rework, so the next cook picks the partial work up. Only a landed item is removed.

With `graphite_restack: true` in repo config, you own `gt` for landing/rework rebases — the
script always lands with plain git. After the ledger returns, restack/absorb yourself per
`GRAPHITE.md` for sequential chains that need it; never ask cooks/scouts/inspectors to run
`gt`. `graphite_platform` only changes Phase 6 handoff (`gt submit --stack`).

Working memory is script-decided, not planner-decided; on by default, `workingMemory: false`
in any config layer disables it fleet-wide. The script attaches a ledger (see `MEMORY.md`)
to heavy items and rework passes at `.brigade/dishes/<dish>/state/<item>.md`: the cook
keeps the packet's constraints as protected Canon plus its own verified World state, the
next attempt inherits it, and the Inspector audits it. Packets need no extra section:
Canon is seeded from their file list, contracts, and Verify commands, so paste those exact.

## Resource leases

When the plan declares resources, execute never runs items past a resource's capacity or
budget. Pass three more args:

- `items[].resources`: each item's `resources` from PLAN.md, as `[{ name, amount }]`.
- `budgets`: the plan's `budgets` frontmatter, as `[{ name, limit, unit }]`.
- `resourceStatus`: the output of `brigade-coord res-status --json`, run just before the
  invocation, every invocation, so a resumed dish starts from what other dishes hold and
  what its budgets already spent.

A resource name means the plan's budget first (leased per dish, as `<dish>.<name>`), else the
station's `resources` entry (shared with other dishes). A name neither defines stops the run
before dispatch. Execute counts holds in-process, like `maxParallel`; each cook's prompt
carries its `res-acquire` and `res-release` lines, so other dishes see the hold.

- An item waiting on another item of the same run waits until that item's cook ends.
- An item waiting on holds other dishes own polls `res-status` every few minutes and is
  reported `blocked` after `leases.waitMinutes` (default 30).
- A budget that runs out blocks only the items that draw on it; the dish continues. Never
  ask for more budget mid-dish: report the blocked items at handoff.
- A refused `res-acquire` comes back as a `blocked` item whose reason starts
  `resource refused:`. Never re-dispatch it in the same run.
- A cook that dies or hits its turn cap gets its leases released by a steward. A proxy
  keeps its own; `brigade-coord res-break --dead` clears them once its run folder shows the
  run is over.

Before re-invoking after a crash, run `res-status`; a hold whose run is `exited` or `dead`
goes with `res-break --dead`, and an `unknown` one goes to the operator.

## Waiting and quiet output

Never wait by taking turns, and never spawn an agent to poll: every turn re-reads the whole
conversation. Wait in one blocking call, which prints a single summary line:

- `brigade-wait pr <number>` waits for a PR's checks, `brigade-wait run <id>` for a workflow run.
- `brigade-wait file <path>` waits for a file to appear, `brigade-wait lock <path>` for a lock file
  or folder to go away, `brigade-wait job <run-dir>` for a heavy run's `exit` file.
- `--timeout` defaults to 30 minutes. Exit 0 is success, 1 a failed finish, 124 a timeout.

Run builds and tests once per change with `brigade-run-quiet -- <cmd>`: the whole output goes to a
log file, you see the exit code, the failure lines and a short tail, and its exit code is the
command's own. Read the log by range when the summary is not enough; never paste a whole log.

## Resuming mid-execute

Build the `items` arg from PLAN.md's current statuses as-is — items already `status: done`
are still included; the script returns those as `skipped` rather than re-cooking them. A
Workflow `resumeFromRunId` (where the runtime offers one) is a same-session accelerator
only, never the source of truth for what already landed — PLAN.md and the report trail are.

## Complete when

Every item in the ledger is `done` or `skipped` (none `running`) and PLAN.md mirrors it; every done item has
its cook report and verdict on disk (reconstructions reported as healed); or a stop condition
above has been reported to the operator with a decision-ready question. When the wave ran at
`level: contracts`, return to `SKILL.md` Phase 2: set `level: implementation`, write the
implementation packets and take the second checkpoint (`DECOMPOSE.md` § The planning
checkpoint). Otherwise read `HANDOFF.md` — do not stop to ask whether to continue.
