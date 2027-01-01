# Brigade artifact schemas (v1)

Every document a brigade agent produces or consumes has a **type**, and every type has a
fixed shape: YAML frontmatter (machine-readable envelope) + markdown body sections in a
fixed order (human-readable content). This file is the registry — the single authority on
those shapes. Agents MUST emit conforming documents; the Planner rejects malformed
subagent output the same way the Inspector rejects bad code; the Inspector checks
conformance of the artifacts it reviews.

## Contents

- The common envelope
- Type registry
  - `ticket`
  - `plan`
  - `packet`
  - `quality_bar`
  - `run_recipe`
  - `brief`
  - `champion`
  - `cleanup_report`
  - `research`
  - `report`
  - `proxy_report`
  - `processes`
  - `verdict`
  - `plan_check`
  - `analyst`
  - `design_swag`
  - `trial`
  - `standin`
  - `design_language`
  - `roadmap`
  - `roadmap_node`
  - `roadmap_batch`
  - `review_report`
  - `red_team`
  - `red_team_brief`
  - `ledger`
  - `heuristic`
  - `learnings`
  - `config`
- Versioning & enforcement

## The common envelope

Every brigade artifact starts with frontmatter carrying at least:

---
doc: report            # the type, from the registry below
schema: 1              # bump only when a type changes incompatibly
dish: <dish-slug>
item: <item-slug>      # omit for dish-level docs (plan, analyst)
role: cook             # producer: planner|scout|cook|cook-heavy|inspector|analyst
model: <model id that wrote this file>  # the model that actually produced it
created: 2026-07-04T03:10:00Z
---

Conventions for all types:

- The frontmatter is the file's first lines, delimited by a `---` line above and below —
  never wrapped in a ```` ```yaml ```` code fence. A fenced envelope is not machine-readable
  and fails `brigade-validate` ("no frontmatter").
- Keys are `snake_case`; dates are ISO 8601 UTC; one document per file.
- Paths are **repo-relative** (`src/foo/bar.ts`); locations pin lines with
  `path:start-end` (`src/foo/bar.ts:12-40`).
- `sources:` lists where the document's facts come from — code locations, artifact paths,
  or URLs. **A claim without a source in `sources` (or inline `file:line`) is opinion, and
  the consumer may discard it.** What counts as an acceptable authority is defined per
  type below.
- Evidence is verbatim command output, never paraphrase.
- Length budgets are ceilings, not targets — hitting one means summarize, not overflow.
- An optional `## Harness problems` section may close a report, a brief or a verdict: one line per
  problem with the harness the agent worked in, not with the work. Examples: a tool that failed or
  returned nothing it should have, a credential that was missing or refused, a hook that blocked or
  rewrote a command, a file the dispatch named that does not exist, a command that hung. Each line
  names the tool or resource, what happened, and what the agent did instead. Leave the section out
  when nothing went wrong. Packet problems go in `## Confusions` or `## Blocked`, and code findings
  go in `## Findings`, never here. At most 8 non-empty lines; the analyst counts these across a
  dish.

## Type registry

### `ticket` — the source ticket's expected shape (board / vault)

Producer: humans, idea intake, or a grooming pass. Consumer: Planner (intake), Design.

On markdown boards (local/obsidian), frontmatter carries at least: `id`, `title`, `status`
(`backlog|scoping|design|todo|in_progress|in_review|rework|merging|done|blocked`), `assignee`,
optional `kind`, `worker`, `workspace`, `project`, `repo`. A ticket published from a roadmap also
carries optional `roadmap` (slug), `node` (node id), `level` (`epic|feature|story|task`), `epic` (the
epic's ticket id), `parent_ticket` (a wikilink to the parent node's ticket, such as `"[[ACME-1]]"`, left
out on an epic), `blocked_by` (a list of wikilinks to tickets; bare ids are still read), `satisfies`
(list of requirement ids), and `start` and `due` (ISO dates copied from the node); intake treats an
unfinished `blocked_by` ticket as a readiness question. Brigade's body contract remains these
sections in order (a well-groomed ticket makes Phase 0–2 dramatically cheaper):

- `## Goal` — the outcome in one short paragraph, user-visible behavior first.
- `## Context` — codebase grounding: the files/modules involved (repo-relative paths,
  `path:start-end` where known), relevant prior tickets/PRs, and any URLs. Claims about
  the code cite locations — unverified beliefs are marked as such.
- `## Acceptance criteria` — checkboxes; each one observable/verifiable, not vibes
  ("returns 403 for expired tokens", not "auth works properly").
- `## Constraints` — what must not change, deadlines, dependencies, security/data notes.
- `## Out of scope` — the tempting adjacent work this ticket explicitly excludes.
- `## Proposed breakdown` — *optional*: a human's suggested split into sub-tasks (e.g.
  absorbed from the board's child tasks at grooming). One bullet per piece, each with the
  files/areas it's believed to touch. This is a **decomposition hint for the Planner, not
  a contract** — Phase 2 re-derives the real work items and packets from fresh scout
  research, honoring the hint where it holds and recording where it didn't.
- `## UI samples` — *optional, written by the Designer*: one `### <state-name>` per agreed
  visual state, each with: the sample embed/link (see the adapter's § UI samples for the
  path form), `Layout:` one paragraph, `Components:` list, `Tokens:` names from
  `.impeccable/design.json` (never raw values), `Interactions:` incl. terminal paths
  (success / error / empty / loading), `A11y:` one line. Implementers get the image path AND
  this text; the text alone must be enough for a cook without vision.
- `## Original request` — the verbatim original text when a grooming pass restructured
  the ticket; never delete what a human wrote.

Budget: ≤ 60 lines of body. A ticket missing Goal or Acceptance criteria fails intake
readiness — groom it (the companion `groom` skill, `skills/groom/SKILL.md`) or ask, don't guess.

### `plan` — the dish DAG (`.brigade/dishes/<dish>/PLAN.md`)

Producer: Planner. Consumers: Planner (resume), Inspector (plan check), Analyst.

---
doc: plan
schema: 1
dish: <dish-slug>
role: planner
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
ticket: <source ticket id>         # verbatim, copy-pasteable
ticket_url: <url|null>
delivery_branch: feat/<slug>       # delivery-named (repo's own convention); becomes the PR — never brigade/*
source: notion                     # which adapter
tier: two-star                     # service tier the dish is cooked at — three-star|two-star|one-star (TIERS.md)
station: code                      # optional: the station the dish runs in, lowercase kebab-case (^[a-z][a-z0-9]*(-[a-z0-9]+)*$); absent means code
level: implementation              # optional: contracts|implementation — the dish's planning level; absent means implementation
kind: build                        # optional: build (default) | research — research dishes carry no packets; each item's board ticket is its contract, and items take a research depth (see the research type)
writing: ste-80                    # optional: the writing preset the packets are checked against (see packet); leave it out and no writing check runs
intake:                            # reconciliation decisions from the intake sweep
  - { ticket: <id>, decision: absorb|cross-reference|leave, note: <one line> }
items:                             # the DAG, one entry per work item
  - { slug: <item-slug>, status: todo|dispatched|running|in_review|rework|done|blocked,
      depends_on: [<slug>...], heavy: false, contract: false, files: [<path>...],
      attempts: [{ model: haiku|sonnet|opus|frontier|planner,
                   trigger: initial|fail-retry|escalation|answer-retry,
                   result: done|failed|blocked,
                   cause: inspector-fail|scope-fail|turn-limit|wrap-up|blocked-missing-fact|blocked-other|no-result,
                   reason: slip|framework-semantics|other }] }
---

Optional additions (schema stays 1; a plan without them validates as before):

- `level` — the dish's current planning level. `contracts` plans contract items only;
  `implementation` (the default when absent) plans the rest.
- `contract: true|false` on an item (default false) — the item defines a contract: the
  interface, its doc comment, the contract test suite every implementation must pass, one thin
  end-to-end path, and its decision record. A non-contract item may not list a path a contract
  item lists, whatever that item's status; change a merged contract through a new contract item.
- `drops_tests: true|false` on an item (default false) — the packet deletes or trims tests on
  purpose, for example because it removes the feature they cover. Without it, the workflow's
  scope gate flags any attempt that deletes a test file, removes test cases or adds a skip or
  focus marker (`brigade-scope --tests`), and the inspector must rule on each flag.
- `station` (top level, default `code`): the station the dish runs in, as a lowercase kebab-case id
  matching `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. A plan without it runs in the `code` station, so every
  existing plan validates unchanged. `brigade-validate` checks the shape only, not that the
  station exists.
- `kind` on an item (optional, lowercase kebab-case, same shape as `station`): which work-item kind
  of the dish's station the item is. An item with no `kind` is a build item. It is not the
  plan-level `kind: build|research` above. `brigade-validate` checks the shape only, not that the
  station defines the kind; `scripts/lib/plan.mjs` exposes it as `item.kind`, `undefined` when
  the item does not write one.
- `station` on an item (optional, same shape as the plan's `station`): the station this one item
  runs in, for a dish that mixes stations, such as a language specialist next to the code
  station. An item without it runs in the plan's station. Unlike the plan key, `brigade-validate`
  rejects an item station that no config location defines (`brigade-config stations` lists
  them).
- `reconstructed` on an item (optional, a list of paths): the artifacts the landing steward
  rebuilt for this item, copied from the execute ledger's `reconstructed` list and corrected by
  an artifact scan. An entry may be the full path, the `reports/<file>` part or the bare file
  name. Every rebuilt cook report must be listed (see the `report` type's "Rebuilt reports").
- `bar` and `bar_sha256` (top level, both or neither): the dish's quality bar, as a path relative
  to the plan's folder, and the sha256 hex of that file's bytes when the plan was approved. The
  plan bar wins: the station profile's `review.bar` is only the default path the Planner starts
  from, and a profile bar without a plan bar is not locked. `brigade-validate` fails a plan that
  has only one of the two, a bar file that is missing, a hash that no longer matches ("bar changed
  after approval": re-approve the plan and record the new hash), and a bar that does not
  validate as a `quality_bar`.
- Job fields on an item (optional), for an item that launches a local job instead of a cook:
  `recipe` (the repo-relative path of the item's `run_recipe`, such as
  `.brigade/dishes/<dish>/recipes/<item>.md`) with its `recipe_sha256`, and `resources`, all as
  described under Resources, outputs, recipes and budgets below (the recipe never repeats the
  resources); `run_dir` (the launched job's `.brigade/dishes/<dish>/runs/<run-id>` folder) and
  `attempt` (the ladder rung to launch next, from 1).
- Placement fields on an item (optional): `placement` (`local`, `prefer-fleet`, `fleet`, or
  `fleet:<name>` to pin one machine) and, while a remote job runs, `remote: { host, job_id,
  request_id, operation }` (the four values of the launch record; `operation` is `cook`, `job` or
  `verify`, `host` a machine name). An item with `remote` must be `status: running` and carry a
  `run_dir`, and a `remote.host` that differs from a `fleet:<name>` pin is a problem. A plan
  without either key reads and validates as before.
- `status: running`: the item's job is launched and not yet reported. Like `dispatched`, it is
  not finished, so the dish is not done while any item is running. A running item must carry
  `run_dir`.
- `cause` on an attempt — why it ended, when `result` is not `done`.
- `reason` on an attempt — only when `trigger: escalation`: why the ladder moved up.
- `trigger: answer-retry` — re-dispatch on the same rung after the Planner answered a
  `blocked-missing-fact`.

`tier` records the service tier so resume and the analyst score against the right
expectations. `rework` = runnable again after an inspector FAIL (same branch, escalation ladder).
`attempts` is the dispatch record — one entry per Cook dispatch of the item (who ran it,
why, how it ended); it is where escalation history lives, so the analyst scores from the
plan instead of re-reading report trails.
Items may also be written block style (`- slug: a` with its keys on the lines below; list
entries nested under their key or at its indent), and inline fields come in any order.
`brigade-validate` runs its older checks unchanged and reads the contract-first (C1) fields
(`level`, `contract`, `cause`, `reason`, contract-owned paths, `## Parked`) through
`scripts/lib/plan.mjs`. When that parser cannot read the frontmatter, the C1 checks are skipped
with one warning, `C1 checks skipped: <first parse error>`, and the plan does not fail on it;
never indent one item unlike its siblings.

Body sections, in order: `## Dish` (goal + acceptance criteria from the ticket,
`### Ticket test plan` when the ticket has one, `### Operator rulings` once the operator rules),
`## Waves` (planned dispatch order), `## Plan-check dispositions` (when a plan check ran),
`## Parked` (when questions are held), `## PR feedback` (when the dish came back from
review), `## Follow-ups` (at handoff), then one `## Packet: <slug>` per item (see `packet`) — build dishes only; a `kind: research`
plan has no packet sections.

`### Ticket test plan` sits inside `## Dish` when the ticket has its own test plan (a
`Validation`, `Test plan` or `Testing` section). Each item of that section is copied word for
word as one line, `- [ ] TP<k>. <the item>`, numbered from 1. Each `TP<k>` must appear in at
least one packet's `### Acceptance criteria`, so every ticket-authored check has an owner.
`brigade-validate` fails a line with no `TP<k>.` id, a duplicate id, and (at
`level: implementation`, the default) an id no packet owns; at `level: contracts` an unowned
id is a warning. A plan without the subsection is not checked.

On a markdown board, `brigade-validate --ticket <ticket.md> <PLAN.md>` also checks the count.
The ticket's test plan is the first heading of level 2 or 3 whose text is `Validation`,
`Test plan` or `Testing` (any case), up to the next heading. Its items are the lines with no
leading space that start with `- ` (with or without a `[ ]` box) or with a number and `.` or
`)`. The plan must carry exactly that many `TP<k>` lines; a plan with `TP<k>` lines whose
ticket has no such section fails too.

`### Operator rulings` sits inside `## Dish` once the operator has decided a design question
during the dish (DECOMPOSE P12). Each ruling is one line, `- [ ] OR<k>. <the ruling>`, in the
operator's words, numbered from 1. `brigade-validate` checks it as it checks
`### Ticket test plan`: a line with no `OR<k>.` id or a duplicate id fails, and an id no
packet's `### Acceptance criteria` names fails at `level: implementation` and warns at
`level: contracts`. Execute passes the lines to every inspector as `rulings`, and
`brigade-pr redteam` copies them into the red-team brief.

`## PR feedback` (when a dish comes back from PR review) is a table with columns
`id | where | ruling | reply`: one row per actionable review comment. `id` is `PR<k>`, unique.
`where` is the comment's file and line, or `top-level`. `ruling` is `accept` (a rework packet
does it), `clarify` (a question was asked on the thread) or `push-back` (a reasoned reply
declines it). `reply` says what was posted on the comment's thread and is never empty.
`## Follow-ups` (at handoff) is a table with columns `id | source | ruling | ticket`: one row
per out-of-scope note in a cook report or verdict. `id` is `FU<k>`, unique. `source` is the
artifact file name. `ruling` is `filed` (a new ticket), `covered` (an existing ticket already
holds it) or `dropped`. `ticket` is the ticket id for `filed` and `covered`, the reason for
`dropped`, and is never empty. `brigade-validate` fails a row with an unknown ruling, an empty
`reply` or `ticket`, or a repeated id. Both sections go after `## Parked` and before the
packets.

`## Plan-check dispositions` is a table with columns `id | source | ruling | how`: one row per
id in each `reports/plan-check-<n>.md` `findings:` list (source `plan-check-<n>`) and one per
bullet under a scout brief's `## Risks` (id `R<k>`, source the brief's file stem, e.g. `1`).
`ruling` is `fixed` (the packet now does it; `how` names the packet), `pinned` (a named test
holds it; `how` names the test), or `accepted` (`how` gives the reason). `brigade-validate`
fails the plan while a plan-check id has no row or an unknown ruling, and warns for a missing
Risks row. Dropped plan-check findings came back as the rework round in four dishes running.
`## Parked` is a table with columns `id | question | reopens at | raised`: questions held until
a later point. `id` is `Q<k>`, unique. `reopens at` is never empty: a contract item slug,
`implementation`, or `handoff`. `brigade-validate` fails the plan on an empty `reopens at` or a
duplicate id, and warns when `reopens at` names a slug that is not an item. It also fails a
`## Packet: <slug>` for a non-contract item that depends directly on a contract item that is
not `done`: park that implementation until the contract merges.
The `items` list in frontmatter is the machine state; body packets carry the detail. Keep
frontmatter `status` current at every transition — resume trusts it.

#### Resources, outputs, recipes and budgets

Optional, like the additions above: a plan without these keys parses and validates exactly as
before. Each one is approved with the plan at the planning checkpoint. For example, a plan
with `budgets: [{ name: gpu-hours, limit: 12, unit: h }]` and `disposable_caches: [tmp/cache]`
whose item adds `resources: [{ name: gpu-hours, amount: 4 }], outputs: [out/model.bin],
recipe: recipes/train.sh, recipe_sha256: <64 lowercase hex chars>` to its inline fields.

On an item:

- `resources`: a list of `{ name, amount }`, the resources the item uses. `name` matches
  `^[a-z0-9][a-z0-9._-]*$` (the lease-name rule `brigade-coord` uses). `amount` is a positive
  number, whole or decimal, and is 1 when left out.
- `outputs`: a list of repo-relative path patterns the item creates, in the same dialect as
  `files`. No absolute path and no `..` segment.
- `recipe`: a repo-relative path to a recipe file the item runs. No absolute path, no leading
  `~` and no `..` segment.
- `recipe_sha256`: the sha256 of the recipe file's bytes, 64 lowercase hex characters. A recipe
  always carries one: the hash is what the operator approves.

At the top level:

- `budgets`: a list of `{ name, limit, unit }`, the dish's own budgets. `name` follows the
  resource-name rule and is unique; `limit` is a positive number and required; `unit`, when
  given, is a non-empty string.
- `disposable_caches`: a list of repo-relative folders the fleet may delete freely. No absolute
  path (`/...`), nothing starting with `~`, no Windows drive path, no `..` segment and no
  empty string.

A plan with `budgets` shows them in a `## Budgets` body section, a table with columns
`name | limit | unit | items` (the items that draw on each budget), which the plan summary at
the planning checkpoint shows. A plan budget belongs to the dish and is leased per dish; a
station resource (the `resources` list in the station's config) is shared across dishes.

`scripts/lib/plan.mjs` exposes these as `item.resources`, `item.outputs`, `item.recipe`,
`item.recipe_sha256`, `plan.budgets` and `plan.disposableCaches`, each only when written.
`brigade-validate` (`checkPlanResources`) fails the plan on:

- any wrong shape above, naming the item slug (or the budget) and the field;
- `recipe_sha256` without `recipe`, `recipe` without `recipe_sha256`, a recipe file missing
  from the plan's repo, or a recipe whose bytes hash differently (both hashes are named);
- an item resource that is neither a plan budget nor a station resource:
  `item '<slug>' uses resource '<name>', which no plan budget or station resource defines`.
  Station resources come from `brigade-config resolve --json` run in the plan's repo, with
  `--station` set to the item's `station`, else the plan's. It runs only when some item
  resource is not a plan budget. When it cannot run or its output does not parse, that is one
  problem: `could not resolve station resources with brigade-config to check item resources`.

It warns, without failing, when the plan has budgets but no `## Budgets` section. When the
parser cannot read the plan, these checks are skipped along with the C1 checks.

### `packet` — one work item's contract (embedded in PLAN.md)

Producer: Planner. Consumer: cook. Format and quality bar live in
`templates/work-packet.md`; schema-wise a packet MUST contain, as `### `-sections:
`Goal`, `Contracts you code against` (pasted code), `Current behavior (pasted anchors)`,
`Steps` (typed Explore/Implement/Verify), `Acceptance criteria` (checkboxes),
`Conventions`, `Out of scope` — plus `Preconditions & hazards` whenever the target module
defends against a named input-hazard class or the packet derives from a review/audit finding
(names the hazard/premise, forbids the wrong shortcut, requires a targeted adversarial test).
Authority: contracts and anchors are pasted verbatim from
scout briefs or named files — never from memory. Budget: ≤ 120 lines per packet.

**Writing checks.** When the plan sets `writing: <preset>`, `brigade-validate` asks
`brigade-config writing --json --preset <preset>` (run from the plan's repository, 5-second
timeout) for `checks.packet` and checks every packet against it. Each miss is a warning that
names the packet and the file line; none fails the plan or changes the exit code. If the
config can't be resolved, the plan gets one warning, `writing checks skipped: could not
resolve writing config`, and nothing else is checked. The checks (a limit of 0 or `false`
turns one off):

- `maxStepWords` — a sentence in `### Steps` longer than the limit:
  `packet <slug> line <n>: step sentence has <k> words (limit <limit>)`.
- `maxDescriptionWords` — the same test in `### Goal` and `### Preconditions & hazards`,
  reported as a `description sentence`.
- `oneInstructionPerStep` — a numbered step whose first sentence joins two instructions with
  `, then `, ` and then ` or `; ` outside code:
  `packet <slug> line <n>: step holds more than one instruction`. It is a heuristic that looks
  for those three joiners only: a step that joins two instructions another way (`, and `, a
  second sentence) passes.
- `vendorNeutral` — anywhere in the packet, an XML-style tag (`<word>`, `</word>`), a
  chat-template token (`[INST]`, `<|...|>`) or a tool named as a proper noun (`the Read tool`,
  likewise Grep, Bash, Edit, Write): `packet <slug> line <n>: vendor-specific markup "<match>"`.
  One per line, the first match.
- `terms` — a banned word used as a whole word (any case), once per banned word per line:
  `packet <slug> line <n>: says "<banned>", the approved term is "<term>"`.

A packet runs from its `## Packet:` line to the next `## Packet:` line, or to the first other
`## ` line, outside fenced code, that comes after one of the packet's `### ` headings. A `## `
line before the packet's first `### ` heading is its title line: the packet stays open and the
line is not checked. Fenced code and text in backticks are never checked. A sentence ends at
`.`, `!` or `?` followed by a space or the end of the line, and carries on across a wrapped
line. A word is a space-separated token with a letter or digit in it; list markers (`- `,
`1. `, `- [ ] `) and bold markers are not words, and a backtick span counts as one. A sentence
is reported on the line where it starts.

### `quality_bar`: the rubric a station's outputs are scored against (`.brigade/dishes/<dish>/bar.md`)

Producer: Planner, before the plan is approved. Consumers: inspector (comparative mode), the
scripts that score metric gates, `brigade-validate`. The template is `templates/quality-bar.md`.

---
doc: quality_bar
schema: 1
dish: acme-teaser
role: planner
model: <model id that wrote this file>
created: 2026-11-30T10:00:00Z
version: 1                        # whole number, 1 or more; bump it on every change
dimensions:                       # at least one; each has all five anchors
  - id: motion
    title: Motion reads as natural
    anchors:
      1: "Limbs pop or slide; the eye stops on it at once."
      2: "Visible stutter in most shots."
      3: "Mostly smooth, one shot with a visible hitch."
      4: "Smooth throughout; a trained eye finds one soft spot."
      5: "Indistinguishable from the reference clip."
references:                       # present, may be empty
  - { id: r1, ref: "store:0f3a9c", note: "Reference reel, shot 2 is the motion target" }
blockers:                         # present, may be empty: defects that fail an output whatever it scores
  - "A visible seam or flash at a cut"
metric_gates: []                  # present, may be empty; entries are { name, threshold }
---

- `station` (optional): the station whose kinds' metrics the gates name, such as
  `station: acme-render`. Absent means the active station.
- `dimensions`: `id` unique, `title` one line, `anchors` text for every score from 1 to 5 and no
  other key. A judge scores by picking the anchor an output matches best, so an anchor says what
  that score looks like, never just "good" or "bad". Block or inline style both read.
- `references`: `{ id, ref, note? }`, `ref` a store id, URL or repo path of an output that shows
  the target.
- `metric_gates`: `{ name, threshold }`, such as
  `- { name: loudness_lufs, threshold: { min: -16, max: -12 } }`. `threshold` is a number, a word, or `{ min, max }`
  with one or both numbers. Each `name` must be a metric name (`kinds[].metrics[].name`) of the
  station: the bar's `station`, else the active one, read through `brigade-config resolve`
  from the bar's folder. A named station no config location defines is a problem; when
  `brigade-config` cannot run, gate names go unchecked with a warning.

Body: free text, such as why these references and what a reviewer looks at first. Budget:
≤ 150 lines. A plan locks the bar with `bar` and `bar_sha256` (see `plan`); after that, any
change to the file is a plan change.

### `run_recipe`: a job item's locked recipe (`recipes/<item>.md`)

Producer: Planner, with the plan. Consumers: the proxy (launches and measures from it),
Inspector (plan check). The recipe is locked with the approved plan: the item carries
`recipe: <path>` and `recipe_sha256: <sha256 of the file>`. Lists and objects are inline JSON
on one line.

---
doc: run_recipe
schema: 1
dish: <dish-slug>
item: <item-slug>
role: planner
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
tool: acme-train                  # the program the job runs
tool_version: 2.1.0               # optional
command: ["acme-train", "--config", "configs/small.json", "--out", "out/model"]   # argv, no shell
inputs: ["data/train.csv"]
params: {"epochs": 3, "seed": 7}
outputs: ["out/model"]
metrics: [{"name": "accuracy", "command": "acme-eval out/model", "threshold": ">= 0.9"}]
corrections: [{"name": "learning_rate", "bounds": "0.0001..0.01"}]
maxWallSec: 3600                  # becomes brigade-job launch --max-wall
---

Required: `tool`, `command` (a non-empty JSON list of strings, run as argv with no shell),
`inputs`, `outputs` (lists), `params` (an object), `metrics`, `corrections` and `maxWallSec`
(a positive whole number of seconds; camelCase, the one exception to snake_case keys). Every
metric needs `name` and `threshold`; `command` says how to measure it. Every correction needs
`name` and `bounds`, the range the proxy may move it within. A `resources` key fails: resources
sit on the plan item only. Changing a recipe after approval changes its hash, and the plan item
whose `recipe_sha256` no longer matches fails validation; re-approve the plan to change it.
Body: `## Notes` (optional). Budget: ≤ 40 lines.

### `brief` — scout research answer (`briefs/<n>-<topic>.md`)

Producer: scout. Consumers: Planner (packet-writing), Inspector (plan check).

---
doc: brief
schema: 1
dish: <dish-slug>
item: <item-slug>
role: scout
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
question: <the one question, verbatim>
confidence: high                   # high|medium|low
sources:                          # authority: the code, or read-only command output
  - src/auth/session.ts:10-48
  - package.json:12
urls: []                          # only if the question required external docs
---

Body sections, in order: `## Answer` (2–5 sentences, first), `## Contracts` (pasted
signatures with locations), `## Anchors` (pasted snippets where changes land),
`## Conventions`, `## Risks`, `## Not verified` (what confidence hinges on).
Budget: ≤ 150 lines. Authority is the code itself, or, for a system that is not code (a
warehouse catalog, an object storage bucket, a running deployment), the output of a read-only
command: paste the literal command and its output, with secrets, account ids and personal data
masked. Everything pasted is verbatim from the working tree or that output; a command that
changes anything is never evidence.

### `champion`: the current best for one quality dimension (`champions/<target>.md`)

Producer: `scripts/brigade-champion record`, run by execute when a challenger wins a champion
review (`STATIONS.md` § Champion review). Consumers: the next `brigade-champion prepare`, the
Planner at handoff, the operator. One file per target dimension in the dish folder; a new
champion overwrites it, and `previous` keeps the one it replaced.

---
doc: champion
schema: 1
dish: <dish-slug>                 # the dish folder's name
role: steward
model: none
created: 2026-07-04T03:10:00Z
target: motion                    # the bar dimension the review aimed at
champion: "<recipe id>"           # the store id of the winning output
champion_pack: "<path>"           # its evidence pack
previous: "<recipe id>"           # the champion it replaced, or null for the first
previous_pack: "<path>"           # or null
outcome: WIN                      # only a win is ever recorded
judge: "<agent name or command>"
judge_validated: false            # true only when a passing brigade-judge-score backs the judge
scores:                           # mean of (challenger minus champion) per dimension
  - { dimension: motion, mean: 0.5 }
pairing: "<path to the pairing file>"
---

The store keeps the new champion under class `champion` and moves the previous one to
`superseded`, which is never pruned, so the human can revert at handoff. Body sections, in order:
`## Why` (one or two lines from the Planner on why this output won). The validator rejects an `outcome` other than
`WIN`, a non-boolean `judge_validated`, a score with no `dimension` or a non-numeric `mean`,
and a missing `## Why`. Budget: 40 lines.

### `cleanup_report`: the busser's cleanup record (`reports/cleanup-<ts>.md`)

Producer: `scripts/brigade-busser --record`, driven by the busser agent or `/brigade:busser`.
Consumers: operator, analyst, the upgrade pass. The frontmatter is the same JSON the script
prints; lists and `extra` are written as inline JSON.

---
doc: cleanup_report
schema: 1
dish: <dish-slug>
role: busser
model: script
created: 2026-07-04T03:10:00Z
mode: dry-run                     # dry-run|apply
finished: true                    # false = the dish is not finished, so nothing is listed
removed: []                       # apply only: [{"kind": "worktree|branch|scratch|lease|manifest|cache|store|job|resource", "path": "...", "bytes": 0}]
kept: [{"path": "refs/heads/main", "reason": "protected"}]
refused: [{"path": "/path/to/worktree-root/x--y", "reason": "dirty"}]
would_remove: []                  # dry run: the rows --apply may act on
bytes_freed: 0                    # always 0 for a dry run
extra: {"finished_because": "acceptance-verdict", "budget_used_pct": 41.2, "budget_warning": false}
---

Kept reasons: `protected` (main or the default branch, also when the plan names one as its delivery branch), `not-created-by-dish`, `not-contained` (an item branch that is not an ancestor of main
or the delivery branch, or a delivery branch that is not an ancestor of main; squash merges count as not contained), `checked-out`, `unknown` (a dish file the
busser does not recognise and Brigade does not write), `not-stored` (a run folder that lists artifacts), `retention`,
`lease-recent`, `lease-unreadable`, `gone`, `bad-entry`, `job-running` (a registry run still
running within its max wall; its run folder stays), `job-stalled` (alive but its heartbeat is
stale), `job-unreadable` (brigade-job could not report on it), `job-not-ours` (a registry
line whose run folder is not under this dish's `runs/`), `changed-since-dry-run: <why>`,
`remove-failed: <git>`, and for the artifact store `predates-dish` (a store row older than the
dish), `cache-not-disposable` (a cache the plan did not mark disposable, with `bytes`),
`not-disposable` and `not-pruned`. Refused reasons: `dirty`, `symlink`, `outside-roots`, `checked-out` (a
recorded branch or the delivery branch checked out in a worktree the dish does not own, including
the main checkout, or a worktree created after the dish finished), and for `--manifest` rows `tracked`, `not-ignored`, `inside-worktree` and
`off-limits`, for `disposable_caches` rows the same reasons plus `outside-roots`, and for
store rows the reason `brigade-store` gave (`dot-dot`, `outside-root`, `symlink-out`,
`path-mismatch`, `bad-id`). A manifest-only run writes no report; its `dish` is null.

`extra` is an open object; unknown keys are accepted. Keys the busser writes:
`finished_because` (`acceptance-verdict`, `abandoned` or `all-items-done-and-merged`),
`budget_basis` (`store.budgetGb`, `storage.budgetGb`, `busser.diskBudgetGb` or `disk`),
`budget_used_pct` and `budget_warning` (true at 90% or more), and with an artifact store
`bytes_freed_store` (bytes `brigade-store prune` freed; 0 on a dry run) and `caches` (every
cache seen, `[{ "path", "bytes", "disposable" }]`). When the dish has a processes registry (`processes.jsonl`) it also
writes `stopped` (run folder paths stopped through `brigade-job kill`), `released`
(`[{"name": "<resource>", "run_dir": "..."}]`, leases freed through `brigade-coord res-break
--dead`), both `[]` in a dry run, and `tabs_listed` (`[{"tab": "<id>", "title": "...",
"opened": "<ISO>"}]`, terminal tabs the dish opened; never closed). Its rows: `{"kind": "job",
"path": "<run-dir>", "state": "...", "bytes": 0}` for a finished job whose process group still
runs or one past its max wall, and `{"kind": "resource", "path": "<run-dir>", "name":
"<resource>", "bytes": 0}` for a lease held by a dead run. The validator rejects a missing `mode`, a `mode` other than
`dry-run|apply`, a non-object `extra`, a list row with no `path`, a non-list
`extra.stopped`, `extra.released` or `extra.tabs_listed`, a `released` row without `name`
and `run_dir`, and a dry run with non-zero
`bytes_freed`. Body: one `## Summary` line. Budget: none.

**Abandoned marker.** `.brigade/dishes/<slug>/ABANDONED` is a one-line text file, the date and
the reason (`2026-07-04 superseded by acme-login-v2`). A dish with this file counts as finished,
so the busser may sweep it. Writing it is the operator's call; nothing writes it automatically.

### `research` — deep-research deliverable (`research/<item>.md`, research dishes)

Producer: a researcher (model set by depth, below). Consumers: Planner (synthesis), the
operator. Where a `brief` orients the Planner, a `research` document IS the deliverable of
a research work item: a decision-grade report on one question, candidate, or survey area.

---
doc: research
schema: 1
dish: <dish-slug>
item: <item-slug>
role: scout
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
depth: light                       # light|medium|heavy
confidence: high                   # high|medium|low
sources:                          # repo claims: the code itself
  - src/auth/session.ts:10-48
urls:                             # every external claim cites a full URL
  - https://...
---

`depth` sets both the researcher and the report — one axis, chosen per item when the plan
is written (independent of the dish's service tier, which still governs planning, plan
check, and retro):

| depth | model | budget | web | scope |
|---|---|---|---|---|
| light | haiku | ≤ 150 lines | only if the question demands it | one narrow question, repo-first |
| medium | sonnet | ≤ 250 lines | yes | one candidate or area, sourced and comparison-ready |
| heavy | opus | ≤ 400 lines | yes, liberally | decision-grade: multi-family surveys, rubric scoring, adversarial both-sides cases |

Body sections, in order: `## Verdict` first (≤ 5 lines; a planner-written synthesis may
open with `## Recommendation` instead), then one `## ` section per acceptance criterion of
the item's ticket, then `## Open questions`. When the dish uses a shared scoring rubric, a
`## Rubric score` table (one row per criterion, one-line justification per cell, weighted
total) goes just before `## Open questions`. Authority: repo claims cite `file:line`,
external claims cite full URLs; a claim with neither is opinion and must be labeled as
such.

### `report` — cook execution report (`reports/<item>-cook.md`)

Producer: cook / cook-heavy. Consumers: Planner (triage), Inspector (review).

---
doc: report
schema: 1
dish: <dish-slug>
item: <item-slug>
role: cook
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
status: done                       # done|blocked
attempt: 1                        # 2+ = rework pass
branch: wip/<delivery-slug>/<item-slug>
files_changed:                    # must be ⊆ the packet's file list
  - { path: src/foo.ts, change: <one line> }
committed: true                   # false = a policy refusal blocked git commit; the packet's files are staged
commands:                         # every Verify command run, in order
  - bun test src/foo.test.ts
findings_addressed: []            # rework only: finding id → how resolved
ledger: <path|null>               # working-memory ledger, when the dispatch carried one
artifacts: []                     # optional: outputs stored outside git, see "Stored artifacts" below
reconstructed_by: steward         # only on a report the landing steward rebuilt, see "Rebuilt reports" below
---

Body sections, in order: `## Summary` (what changed, why, ≤ 5 lines), `## Evidence`
(verbatim tail of each command's output — the verdict line must be visible),
`## Decisions` (judgment calls the packet left open), `## Out of scope` (noticed, not
touched), `## Confusions` (optional: one line per packet part that read two ways, naming the
part and what you assumed; leave it out when nothing was unclear; ≤ 8 lines), and for
`status: blocked` a `## Blocked` section stating exactly what contradicted the packet.
Authority: the working tree and the commands' real output. Budget: ≤ 120 lines.

**Red runs.** When `## Evidence` shows a red run (a fixed bug put back, a contract clause broken
on purpose) it names what was broken on a line starting `mutation:`, fenced or not, so a reader
can repeat it: `mutation: return 0 instead of n in widget()`. `brigade-validate` warns when
Evidence uses the word "red" or any form of "falsify" and has no `mutation:` line. The execute
workflow counts any warning as an invalid report, so in practice the line is required.

`committed: false` (optional; absent means true) says a policy refusal blocked `git commit` and
the packet's files are staged on the item branch; `## Evidence` quotes the refusal. The steward
commits them before landing.

**Rebuilt reports.** When the cook's report is missing or fails validation, the landing steward
may rebuild it from the cook's structured return. It keeps an invalid original by copying it to
`<report>.invalid` before writing, puts `reconstructed_by: steward` in the rebuilt file's
frontmatter, and names the path in its `reconstructed` return; the planner mirrors that list
into the plan item's `reconstructed:`. A rebuild carries no command output, so it is never the
cook's evidence: its `## Evidence` says the evidence was not preserved. `brigade-validate`
fails a report that has a `.invalid` original beside it but no `reconstructed_by:` line, and,
when the report sits in a dish's `reports/` folder next to `PLAN.md`, a rebuilt report (either
mark) whose plan item is `done` but does not list it under `reconstructed:`. An item still in
flight is not held to the list, since the planner writes `done` and the list together.

**Stored artifacts.** An item whose work is an output kept outside git (a render, a dataset)
stores it with `scripts/brigade-store put` and lists each stored row as
`artifacts: [{ id: <16 hex>, name: <path declared in the item's outputs>, sha256: <64 hex>, class: <class> }]`
(a block list of the same maps works too). `id` is the row id `brigade-store put` prints, `sha256` is 64 lowercase hex characters and
`class` is one of `brigade-store classes` (`source`, `final`, `champion`, `superseded`,
`evidence`, `lost`, `intermediate`); the validator reads that list from
`scripts/lib/store.mjs`. A report with at least one artifact may leave out `branch` and may
have `files_changed: []` (the key stays); a report with none still needs `branch`. A malformed
sha, an unknown class (compared without case, as the store does) or an entry missing a field
fails; a copy of the validator that cannot load `scripts/lib/store.mjs` fails any report that
lists artifacts rather than passing it unchecked. `brigade-scope --report <file> --item
<slug>` flags an artifact whose `name` is outside the item's `outputs`.

### `proxy_report`: a proxy's job report (`reports/<item>-proxy.md`)

Producer: proxy, at resume, from `brigade-job status` and the recipe's metric commands.
Consumers: Planner (decides what the numbers mean), Inspector, analyst. A proxy runs one job
from its recipe and reports measurements, never judgements. Lists and objects are inline JSON
on one line.

---
doc: proxy_report
schema: 1
dish: <dish-slug>
item: <item-slug>
role: proxy
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
run_id: train-1
run_dir: .brigade/dishes/<dish-slug>/runs/train-1
status: done                      # done|failed
state: done                       # done|dead|stalled|timed-out|running, from brigade-job status
recipe_sha256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855   # 64 hex
metrics: [{"name": "accuracy", "value": 0.93, "unit": "ratio", "tool": "acme-eval", "tool_version": "2.1.0", "threshold": ">= 0.9", "result": "pass"}]
corrections: [{"name": "learning_rate", "applied": 0.001, "bounds": "0.0001..0.01"}]
artifacts: [{"id": "0123456789abcdef", "name": "out/model", "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "class": "final"}]
cost: {"wall_sec": 812}
---

`status: done` means the job finished (`state: done`) and its metrics were measured; anything
else is `failed`, and `failed` with `dead`, `stalled` or `timed-out` is a valid report.
`run_id` is the last folder of `run_dir`; `recipe_sha256` is the hash of the recipe the job
ran. Each metric carries `name`, `value` (null when nothing was measured), `threshold` (copied
from the recipe) and `result` (`pass|fail`: the value against the threshold, nothing more);
`unit`, `tool` and `tool_version` are optional. Each correction carries `name`, `applied` and
`bounds`. Each artifact needs `id` (the 16-hex row id `brigade-store put` prints), `name`, `sha256` (64 hex) and `class` (one of `brigade-store classes`), the same rules as a cook report's stored artifacts. `cost` is an object
with `wall_sec`; other keys are open.

The validator fails the words `verdict`, `quality`, `score`, `winner` and `approved` used as a
key or part of one (`quality_score`), in any case: a frontmatter key at any depth, a key inside
an inline value, or `word:` at the start of a body line. Lines inside a fenced code block are
verbatim tool output and are not read as keys. Body sections, in order: `## Summary` (what ran
and how it ended, ≤ 5 lines), `## Evidence` (verbatim `brigade-job status` output and each
metric command's output, fenced). Budget: ≤ 60 lines.

### `processes`: the job registry (`processes.jsonl` and `runs/<run-id>/`)

Not a validated doc type. Producer: `scripts/brigade-job`. Consumers: the busser (what a dish
launched and which run folders to sweep) and the proxy (finds its run and reads its state). It
always lives in the main checkout's `.brigade/`, found through the git common dir, so a job
launched from a linked worktree is recorded there too.

`.brigade/dishes/<dish>/processes.jsonl` is append-only, one JSON object per line. `launch`
writes one line per job; `tab` writes one per Rex terminal tab the dish opened (nothing closes
tabs):

{"run_dir": "/path/to/repo/.brigade/dishes/<dish-slug>/runs/train-1", "pid": 4242, "started": "2026-07-04T03:10:00Z", "dish": "<dish-slug>", "cmd_sha256": "<hex>", "resources": ["gpu"]}
{"rex_tab": "<tab-id>", "title": "train", "opened": "2026-07-04T03:11:00Z", "dish": "<dish-slug>"}

`run_dir` is the realpath of the run folder, `cmd_sha256` the sha256 of `JSON.stringify(argv)`,
and `resources` appears only when launch was given `--resource`.

A run folder is exactly `.brigade/dishes/<dish>/runs/<run-id>/` (dish `^[a-z0-9][a-z0-9-]*$`, run
id `^[A-Za-z0-9][A-Za-z0-9._-]*$`). Its files:

| file | written by | holds |
|---|---|---|
| `job.json` | launch | `{"argv", "cwd", "cmd_sha256", "max_wall_sec", "heartbeat_sec", "launched", "dish", "resources"}` |
| `pid` | launch, then the wrapper | the wrapper's pid, which is also the job's process group id |
| `started` | wrapper | ISO time the wrapper started |
| `heartbeat` | wrapper | ISO time, touched every `heartbeat_sec` |
| `child_pid`, `child_command` | wrapper | the job's pid and its `ps -o command=` line, right after spawn |
| `stdout.log`, `stderr.log`, `wrap.log` | wrapper | the job's output; the wrapper's own output |
| `exit` | wrapper or `brigade-job kill` | once: the exit code, `timed-out` or `killed` |

A run folder with a `pid` file is never launched again.

### `verdict` — inspector review (`reports/<item>-verdict.md`)

Producer: inspector. Consumers: Planner (merge/rework decision), Analyst.

---
doc: verdict
schema: 1
dish: <dish-slug>
item: <item-slug>
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
verdict: PASS                      # PASS|FAIL
attempt_reviewed: 1
reran_gate: true                  # false requires a reason in the body
findings:
  - { id: F1, severity: blocking|high|medium|low, location: "src/foo.ts:42",
      summary: <one line> }
trivial_only: false               # true = all findings annotation-only, no redispatch needed
---

Body sections, in order: `## Verdict` (one line), `## Findings` (per finding: what's
wrong, why it matters, concrete fix direction — ids matching frontmatter), `## Evidence
check` (what was re-run, verbatim result tail). Authority: the actual diff and the
inspector's own command runs; the cook's report is a claim, not a source.
Locations may name a media position such as clip.mp4@00:03.2 or frame 48.
An optional `## Harness problems` section may close the verdict: one line per tool,
credential, hook or missing-file failure you hit, naming what happened and what you did
instead; at most 8 lines.

Comparative review (the inspector's comparative mode) adds an optional `comparison` block. A
blind judge scores two outputs, shown only as A and B, against the station's quality bar:

```
comparison:
  bar: ../bar.md              # the quality bar, relative to this file's folder, or absolute
  lens: motion-feel           # optional: the lens the judge looked through
  a: packs/q1-A               # the evidence pack shown as A
  b: packs/q1-B               # the evidence pack shown as B
  scores:                     # every bar dimension, a whole number from 1 to 5 per side
    - { dimension: motion, a: 2, b: 4 }
  blockers: ["A: A visible seam or flash at a cut"]   # each starts with its side; may be empty
  outcome: LOSE               # WIN|LOSE|TIE, for A against B
```

WIN or TIE carries `verdict: PASS`. LOSE carries `verdict: FAIL` with one finding per
dimension A scored lower on. The other keys stay required; `reran_gate: false` is normal here,
with the reason under `## Evidence check`. `brigade-validate` reads the bar and rejects a
dimension the bar lacks, a score outside 1 to 5, a blocker with no side, and an outcome the
verdict contradicts.

Budget: ≤ 150 lines.

The latest verdict always sits at `reports/<item>-verdict.md`. Before a rework cook is
dispatched, execute moves the earlier one to `reports/<item>-verdict-<n>.md`, where `<n>` is the
next free number (one above the highest kept file, 1 when there is none), so every attempt keeps
its own file and none is overwritten, even across separate execute runs. A kept file is
an ordinary verdict and validates as one; an item with no rework has only the one file.

Acceptance pass (`HANDOFF.md` § 2): the inspector's Mode 4 writes this same type at
`reports/acceptance-verdict.md` with `item: dish`, `attempt_reviewed: 0`, one finding per NOT
VERIFIED criterion (severity `high`, location the criterion's source), and the full per-criterion
table under `## Evidence check`; `verdict: PASS` only when nothing is NOT VERIFIED.

### `plan_check` — inspector's pre-dispatch plan review (`reports/plan-check-<n>.md`)

Producer: inspector (plan check mode). Consumer: Planner. Every attempt keeps its own
file — `plan-check-1.md`, `plan-check-2.md` — and none is ever overwritten; the attempt that
got replaced is usually the one that explains what the plan got wrong.

---
doc: plan_check
schema: 1
dish: <dish-slug>
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
blind_sketch_first: true          # sworn: sketch written before reading PLAN.md
findings: [M1, M2, L1]            # every finding id this check raised; PLAN.md rules on each one
blocking: []                      # ids from findings that must settle before dispatch
---

Body sections, in order: `## Blind sketch` (own decomposition: titles + files + edges),
`## Comparison` (coverage, disjointness, granularity, packet spot-checks),
`## Recommendations` (per-item, concrete). No PASS/FAIL. Budget: ≤ 150 lines.

### `analyst` — retro report (`.brigade/dishes/<dish>/analyst.md`)

Producer: analyst. Consumers: Planner, the user, future brain-upgrade passes.

---
doc: analyst
schema: 1
dish: <dish-slug>
role: analyst
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
mode: standard         # standard|intensive — intensive is the ★★★ end-of-dish retro
station: lights        # optional; a station dish other than code (absent means code)
items_total: 8
items_reworked: 2
escalations: 1
conflicts: 0
proposals:
  - { id: P1, destination: learnings|heuristic|installed-brain|tooling,
      change: <one line>, evidence: <artifact path or file:line> }
  - { id: P2, destination: heuristic, station: lights,
      change: <one line>, evidence: <artifact path or file:line> }
---

Body sections, in order: `## Scorecard` (one line per axis: metric, number, worst
offender), then on a station retro an optional level-two `Station metrics` section (a table read
from the recipe ledger and cleanup reports, one row per metric with its value, unit and
source), then `## Proposal ledger` (intensive only — one line per prior-retro proposal:
ruling applied/ignored/dead, proof), `## Patterns`, `## Proposals` (per proposal: the
change, motivating evidence, and for `heuristic` destinations the ready-to-ingest
one-liner), `## Kept` (one thing that worked). Authority: artifacts the dish produced
(plan, briefs, reports, verdicts, git log); intensive additionally reads prior analyst
reports, the brigade-status efficiency aggregate, the live heuristic set, and the web
for tooling research. Proposals: ≤ 3 standard, ≤ 5 intensive; `tooling` is
intensive-only. Budget: ≤ 120 lines standard, ≤ 200 intensive; a station retro gets ≤ 140
standard and ≤ 220 intensive. In a station retro a Station metrics section with no table,
or a `heuristic` proposal with no `station:` (as on P2 above), fails validation.

### `design_swag` — Design pass and its decision ledger (`.brigade/dishes/<slug>/DESIGN.md`)

Producer: Design agent (`agents/brigade-design.md`), first pass and every revisit.
Consumers: operator (curation), later Planner when the ticket is promoted. **Not** a
substitute for cook packets.

---
doc: design_swag
schema: 1
role: design
dish: <dish-slug>
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
ticket: <source ticket id>
ticket_url: <url|null>
source: obsidian                   # adapter id
readiness: swaggable               # insufficient|needs_product|needs_tech|swaggable|likely_ready
size_swag: M                       # XS|S|M|L|XL|unknown — estimate only
revisits: 0                        # number of revisit sessions applied to this ledger
sources:
  - path/to/file.ts:10-40
---

Body sections, in order: `## What this seems to be`, `## Likely shape of work`,
`## Codebase grounding`, `## Decisions so far`, `## Open questions`, `## Not yet specified`,
`## Out of scope`, `## Risks & unknowns`, `## Readiness`, `## Original request`. Budget:
≤ 140 lines.

Open-question line: `- **<name>** — \`research|grilling|prototype|task|trial\` · AFK|HITL — <the
question>. Blocked by: <name>|none`
Decision line: `- **<name>**: <one-line gist> — <pointer>` (pointer = board Activity
timestamp, brief path, ADR path, trial record path, or URL; the detail lives there, never
restated here). Fog test: a question goes in `## Open questions` when it can be **stated precisely now** (even
if unanswerable yet); in `## Not yet specified` when it can't be phrased that sharply.
`## Out of scope` never graduates. Refer to questions by **name**, never by index. Types:
`research` (AFK — scout), `grilling` (HITL — ask the operator), `prototype` (HITL —
throwaway artifact linked from the question), `task` (manual precondition — checklist), `trial`
(HITL: run the design-trial loop; pointer = the trial record's path). A
`prototype` pointer may be a UI sample path produced by the Designer (`/brigade:ui`).

Must **not** claim the ticket, set `worker`, create packets, or promote to `todo`. The
ledger is an index: a decision lives where its pointer points, and the file only gists it.

### `trial`: one design trial's declaration and record (`trials/<name>/trial.md`)

Producer: Planner, when a design question is settled by trying it on stand-ins rather than by
argument. Consumers: operator (approves the cost, reads the verdict), the design-swag ledger
(an open question of type `trial` points here), later Planner. The same file is the declaration
before any run and the record after the last one. It lives in
`.brigade/dishes/<dish>/trials/<name>/`, and a dish scan checks every `trials/*/trial.md`.

The envelope is the common one with `doc: trial` and `role: planner`. The trial's own keys:

```
trial: override-fragments          # kebab-case; also the folder name and the ledger's experiment id
kind: interface                    # interface | prompt | process
design: "A station override names only the fields it changes"
design_ref: skills/brigade/STATIONS.md
fails_when: "A station has to restate a field it does not change"
properties:
  - { id: partial-change, text: "one station changes one field of one kind" }
  - { id: human-step, text: "the work ends in a step a person performs" }
factors:                           # level 1 is always today's behaviour
  - { id: set-shape, levels: [whole-kind, fragment] }
layout: full                       # full | L4 | L8 | L9
columns: []                        # array column for each factor, in order; empty for full
standins:
  - { id: light-show, keeps: [partial-change, human-step], drops: [storage], discriminates: yes }
  - { id: home-plan, keeps: [partial-change, human-step], drops: [storage], discriminates: yes }
  - { id: clip-render, keeps: [partial-change], drops: [human-step], discriminates: yes }
models: [mid]
repeats: 1
judging: mechanical                # mechanical | compared
min_effect: 0.15
cost: { planned_runs: 6, tokens_per_run: 90000, approved_runs: 6, approved_at: 2026-12-06T14:20:00Z }
verdict: revise                    # pending | keep | revise | drop
confirmation: pending              # pending | held | broke | not_needed
sources: [trials/override-fragments/runs.jsonl, trials/override-fragments/check.txt]
```

Required: `trial`, `kind`, `design`, `fails_when`, `properties`, `factors`, `layout`,
`standins`, `models`, `repeats`, `judging`, `cost`, `verdict`, `confirmation`. Optional:
`min_effect`, `design_ref`, `columns`, `sources`, `confirm_setting`. A fresh declaration may
carry `cost: { tokens_per_run: 90000 }` only, because the trial is declared before it is planned.

Files beside `trial.md`: `plan.json` (the planned runs, each with an `id` and a `phase`),
`check.txt` (the stand-in check output, one `ok` or `FAIL` line per `<stand-in>/<item>`) and
`runs.jsonl` (a recipe ledger, one JSON row per run; a row's `recipe.phase` is `pilot`, `main`
or `confirm`, and a scored row carries the run's `id` and a number at `metrics.score.value`).
A run counts as scored when the first row with its `id` has that number, as `brigade-trial read`
counts it.

`brigade-validate` fails:

- a `kind`, `layout`, `judging`, `verdict` or `confirmation` outside the values above;
- `factors` that `layoutFor` (`scripts/lib/arrays.mjs`) refuses, or a `layout` and `columns`
  other than the ones it picks for them (`columns` may be left out for `full`);
- any verdict but `pending` without `check.txt` beside the file, without a positive
  `cost.approved_runs`, or with more non-empty `runs.jsonl` lines than were approved (a line
  that does not parse still counts as a run);
- any verdict but `pending` whose `check.txt` has a line starting `FAIL`, or no line starting
  `ok` that names `<id>/` for some stand-in in `standins` (an empty file fails every stand-in);
- a stand-in id listed twice in `standins`, at any verdict;
- `verdict: keep` with fewer than three stand-ins marked `discriminates: yes`, with a property
  id that fewer than two stand-ins list in `keeps` (both count distinct ids, so a repeat adds
  nothing), without `plan.json`, or with a planned `main` run left unscored (or none planned);
- `verdict: keep` on a layout other than `full` unless `confirmation: held` and every planned
  `confirm` run is scored, with at least one planned; on `full`, unless `confirmation` is `held`
  or `not_needed`;
- `verdict: keep` whose runs `brigade-trial read <trial dir> --json` (run from beside the
  validator) will not back, once every planned run is scored: read refuses to rank them, on
  `full` no factor's call is `holds` with a positive `diff`, or on another layout its
  `confirmation.holds` is not `true`. The declared `confirmation` says what was run; read checks
  the numbers behind it.

Body sections, in order: `## Design under trial`, `## Stand-ins`, `## Layout and cost`,
`## Results`, `## Strain`, `## Changed as a result`, `## Still open`, `## Verdict`.
Budget: ≤ 160 lines.

### `standin`: a small made-up problem a trial builds on (`<standin dir>/standin.md`)

Producer: Planner. Consumers: the trial that lists it, the builders it is shown to (never its
hidden parts), the judge. A stand-in keeps the properties a design must cope with and drops the
rest, so a trial can run it many times cheaply.

The envelope is the common one with `doc: standin` and `role: planner`; a stand-in belongs to
no single dish, so `dish` may be left out. Its own keys:

```
id: queue-on-disk
summary: "A job queue that keeps its state in one JSON file"
keeps:
  - "state on disk that two calls both change"
  - "a rule that only shows when two settings combine"
drops:
  - "network calls"
  - "more than four source files"
differs_on: "stateful library with persisted state"
score: graded                      # graded | pass_fail
items: [1-retry-budget, 2-resume-after-crash]
```

The folder:

```text
<standin dir>/
  standin.md        frontmatter doc: standin and two body sections: "## What it is", "## How it is judged"
  build.sh          run with an empty folder as the working folder: leaves a committed git repo whose own tests pass
  judge.sh          judge.sh <item> <build folder>: prints exactly one line "<item> valid=<0|1> passed=<k> total=<n>";
                    exit 0 unless the stand-in itself is broken, then exit 2
  items/<n>-<slug>/
    task.md         the facts of the task in neutral wording
    hidden/         what the judge needs; never shown to a builder
    reference/      files copied over a fresh build at the same relative paths; must score full marks
    weak/           files copied the same way; a plausible hasty answer that must score lower than reference
```

`brigade-validate` fails a `score` other than `graded|pass_fail`; an empty `keeps`, `drops` or
`items`; an item whose `items/<id>/` lacks `task.md`, `hidden/`, `reference/` or `weak/` (the
problem names the item and what is missing); and anything under the stand-in folder named
`case.yaml` or `prompt.md`, or a folder named `graders`. The plugin manifest points
`claude plugin eval` at `./evals`, which finds cases by those names at any depth, so a stand-in
kept there would be run as an eval case.

Body sections, in order: `## What it is`, `## How it is judged`. Budget: ≤ 60 lines.

### `design_language` — the project's design system (external, impeccable-owned)

Producer: `impeccable-documenter` (the impeccable plugin). Consumers: Designer
(`/brigade:ui`), implementer cooks, inspectors. Brigade keeps **no** copy: the record is
the project's root `DESIGN.md` (impeccable schema v2 — frontmatter `name`, `description`,
`colors`, `typography`, `components`; body sections Overview, Colors, Typography, Layout,
Elevation & Depth, Shapes, Components, Do's and Don'ts) plus the sidecar
`.impeccable/design.json` (`schemaVersion: 2`, tokens, tonal ramps, component HTML/CSS).
Packets and UI samples reference tokens by their design.json **names**, never raw values.
Missing → the Designer runs `/impeccable init` with the operator before any capture.

### `roadmap` — a multi-ticket plan (`.brigade/roadmaps/<slug>/ROADMAP.md`)

Producer: Planner, during `/brigade:roadmap`. Consumers: the operator, `brigade-roadmap`
(checks, frontier), later dishes picking up a published leaf. One per roadmap folder; nodes,
batches and briefs sit beside it in `nodes/`, `batches/` and `briefs/`.

---
doc: roadmap
schema: 1
dish: warehouse-migration          # the roadmap slug
role: planner
model: opus
created: 2026-07-04T03:10:00Z
mode: dfs                          # bfs|dfs — the drill order
focus: E-1                         # node id to drill under; required when mode is dfs, else ""
max_depth: 4                       # deepest level the drill rounds may reach
next_ids: [E-2, F-1, S-1, T-1]     # the next free id for each level letter; ids are never reused
---

`dish`, `mode`, `focus`, `max_depth` and `next_ids` are required. `next_ids` is a flat list holding
at most one id per letter; a round that creates `T-1` bumps the list to `T-2`.

Body sections, in order: `## Intent`, `## Original request` (verbatim), `## Systems` (table:
id | kind | locator | command | access, where `access` is `ok|missing` and `command` is the
read-only command a scout may run), `## Inventory` (table: id | system | thing | evidence |
covered by | excluded by), `## Requirements` (table: id | kind | statement | source | status,
where `kind` is `functional|inventory|parity|risk|constraint` and `status` is
`proposed|accepted|dropped`), `## Decisions`, `## Open questions` (the `design_swag` line
formats, each scoped by node id), `## Out of scope`, `## Batches` (one log line per batch).
`brigade-validate` checks the keys, the section order and the three enum columns; ids that point
at nothing, cycles and coverage gaps are `brigade-roadmap check`'s job.

### `roadmap_node` — one epic, feature, story or task (`<roadmap>/nodes/<id>.md`)

Producer: Planner, through confirmed batches. Consumers: `brigade-roadmap`, the board projection
(each published node becomes a ticket), the operator.

---
doc: roadmap_node
schema: 1
dish: warehouse-migration          # the roadmap slug
role: planner
model: opus
created: 2026-07-04T03:10:00Z
id: T-3                            # E-|F-|S-|T- + a counter of any length; opaque, never reused
level: task                        # epic|feature|story|task — must match the id's letter
parent: S-2                        # empty ("") or left out only on an epic
title: Copy nightly sales tables to the new warehouse
drill: leaf                        # open|split|leaf|parked
satisfies: [R-4]                   # requirement ids
covers: [I-12]                     # inventory row ids
depends_on: [T-2]                  # node ids
repo: /path/to/repo                # required when drill is leaf
ticket: ""                         # board ticket id once published
status: ""                         # ticket status once published (ticket vocabulary), else ""
start: ""                          # ISO date the work starts, or "" when unknown
due: ""                            # ISO date it is due, or ""; never before start
size_swag: S                       # XS|S|M|L|XL|unknown
sources:
  - briefs/3-sales-tables.md
---

A node requires only `id`, `level`, `title` and `drill`, plus `parent` on anything below an epic
and `repo` when `drill` is `leaf`. Every other key may be left out and then means its empty value:
`[]` for the lists, `""` for `ticket`, `status`, `start` and `due`, `unknown` for `size_swag`. A key that is
written is still checked: lists must be lists, `status` uses the ticket vocabulary, `size_swag`
its enum, and `start` and `due` are real `YYYY-MM-DD` dates with `due` never before `start`. Set
them only from a date the operator gave.

Body sections, in order: a leaf carries the ticket body contract, `## Goal`, `## Context`,
`## Acceptance criteria`, `## Constraints`, `## Out of scope`; any other node carries `## Goal`
and `## Children` (one line per child id; a node not drilled yet says so in one line). Budget:
≤ 60 lines.

### `roadmap_batch` — one confirmed round of changes (`<roadmap>/batches/<n>.md`)

Producer: Planner, one per drill or publish round. Consumers: the operator (confirmation),
resume (an `approved` batch that is not `applied` is replayed from its receipts).

---
doc: roadmap_batch
schema: 1
dish: warehouse-migration          # the roadmap slug
role: planner
model: opus
created: 2026-07-04T03:10:00Z
state: approved                    # proposed|approved|applied
operations:                        # in apply order
  - { op: create_node, target: T-3 }     # op: create_node|update_node|publish|link|status
  - { op: publish, target: T-3 }
receipts:                          # one per applied operation: ticket id, read-back ok
  - { target: T-3, ticket: ACME-41, read_back: ok }
---

`state`, `operations` and `receipts` are required; write `[]` for a list with nothing in it yet.
Body sections, in order: `## Proposal` (what the round changes and why), `## Dispositions` (the
operator's answer and each inspector finding's ruling).

### `review_report` — standalone code review (`.brigade/reviews/<slug>/report.md`)

Producer: review workflow (inspector Mode 3 findings, planner-assembled). Consumers:
operator, later finding-to-packet dispatch. Advisory — no PASS/FAIL.

---
doc: review_report
schema: 1
role: inspector
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
input: { kind: branch, ref: feat/x }        # kind: branch|range|pr|outputs; ref: as given
range: <base>..<head>                       # none for outputs input
context_tier: documented                    # bare|documented|tracked
tier: three-star                            # three-star|two-star|one-star
counts: { blocking: 0, high: 0, medium: 0, low: 0 }
findings:
  - { id: F1, dimension: correctness, severity: blocking, location: "src/foo.ts:42",
      summary: <one line>, files: [src/foo.ts], fix: <acceptance-criteria-shaped direction>,
      verify_hint: <how to confirm>, confirmed: true }
---

Body sections, in order: `## Scope` (what was reviewed, base/head, context tier and why),
`## Findings` (grouped by severity within dimension; each finding packet-shaped),
`## Context disclosure` (what the review could not see at this context tier), `## Evidence`
(commands run, verbatim key output). Budget: ≤ 250 lines. Authority: the diff, the
worktree, probe artifacts; product findings cite the requirements source or carry the
no-requirements caveat.

A review of stored outputs (`kind: outputs`) has no git range: `ref` is the stored object ids
joined with ", ", then the folder, and `range` is `none`; `none` is refused for any other kind.
Its authority is the listed outputs. Locations may name a media position such as
clip.mp4@00:03.2 or frame 48.

### `red_team`: handoff red-team record (`reports/red-team-<head7>.md`)

Producer: Planner, from the find, review and verify pass outputs (`HANDOFF.md` § 3). Consumers: the
PR body's Red-team review section, the Analyst. One file per reviewed head; a new head gets a
new file and none is overwritten.

---
doc: red_team
schema: 2                         # 1 is a record from before the review pass
dish: <dish-slug>
role: planner
model: <model id that wrote this file>
created: 2026-07-04T03:10:00Z
head: 0123abcdef                  # the sha the review covers
range: main...0123abcdef          # must end at head
follows: fedcba9876               # a --fixes round only: the head reviewed before, from the brief
find: { tool: codex, command: "codex review --base main < /dev/null" }
verify: { tool: claude, command: "claude -p \"Verify pass. ...\"" }
findings: { confirmed: 1, refuted: 2 }
verdict: clean                    # clean|open|override|stopped
---

Body sections, in order: `## Find pass` (where its output is saved, candidate
count), `## Review pass` (the same; a `--fixes` round names the record that has it),
`## Verify pass` (each candidate: reproduced, traced or refuted, with the evidence),
`## Findings` (each survivor in the configured finding format and what happened to it: the
fixing commit and its failing-first test, or the recorded decision). Then, when they ran,
`## Fix pass` (the range, and what the fixes break and cost), `## Hands-on pass` (the browser or
app and what was tried) and `## Product review` (who ran it and the verdict): the PR's lines of
those names are copied from here. `## Design`, with `### Intent`, `### Pattern` and `### Design`,
ends the record of a third head in a row left `open` (`HANDOFF.md` § 3 step 4). `verdict: clean` only
when no `error` and no undecided `warning` survives; `stopped` when a pass could not run;
`override` needs the human's `Override: <name>, <reason>` line in the body. Budget: ≤ 150
lines. Authority: the pass outputs on disk.

### `red_team_brief`: the reviewers' brief (`reports/red-team-brief.md`)

Producer: `brigade-pr redteam --brief` (`HANDOFF.md` § 3), never a model. Consumers: the find,
review and verify passes. It is rewritten on every `redteam` run, so it always names the head under
review; the round's result goes in `red_team`, not here.

---
doc: red_team_brief
schema: 1
dish: <dish-slug>                 # present when the brief sits under .brigade/dishes/<dish>/
role: planner
model: brigade-pr                 # written by the script, not a model
created: 2026-07-04T03:10:00Z
head: 0123abcdef                  # the sha the passes review
range: main...0123abcdef
follows: fedcba9876               # with --fixes only: the --base head
lenses: [correctness, scope]
security_reason: "--security"     # only when a round was security-relevant: the first reason, read by later runs
---

Body: the range, the find pass and its lenses, the review pass's questions, the verify pass's
rules, the finding format, and
`## Operator rulings` (the `OR<k>` lines of the dish's PLAN.md) when the plan has any. No
required sections and no budget. Authority: the resolved `review.redTeam` config.

### `ledger` — cook working memory (`.brigade/dishes/<dish>/state/<item>.md`)

Producer: cook (heavy items and rework attempts — dispatches whose prompt carries a
`WORKING MEMORY` block) or the Planner (`item: planner`, `role: planner`; protocol in
`MEMORY.md` § The Planner's ledger). Consumers: the next attempt's cook (inheritance), Inspector
(Canon audit), Analyst. Protocol: `MEMORY.md` next to this file.

---
doc: ledger
schema: 1
dish: <dish-slug>
item: <item-slug>
role: cook
model: <model id of the last writer>
created: <ISO8601>                # first seeding
attempt: 1                        # highest attempt that wrote this ledger
updated: <ISO8601>                # stamp of the last write
---

Body sections, in order: `## Canon` (≤ 20 numbered `C<n>.` units, seeded from the packet,
never edited — a wrong Canon unit is a packet defect reported BLOCKED), `## World state`
(≤ 30 live numbered `W<n>.` units, each tagged `[RELIABLE]` or `[PROVISIONAL]`;
supersede by strikethrough + replacement, never delete), `## Archive` (optional —
struck/stale units moved on overflow). Budget: ≤ 80 lines.

### `heuristic` — durable KB note (via configured KB CLI)

Producer: Planner (on user approval). Consumers: every future dish; brain-upgrade passes.

Frontmatter is managed by the operator's KB tool when configured; brigade's contract is
the body shape — exactly one rule per note:

```
<rule, one sentence, imperative>. Evidence: <what happened>. (dish: <slug>, <date>)
```

Lifecycle: `active` while live; retire by marking absorbed in the KB or in
`skills/brigade/policies/heuristics.md`. Budget: ≤ 15 lines.

### `learnings` — repo-local memory (`.brigade/LEARNINGS.md`)

Append-only. Each entry:

```
## <date> — <dish-slug>
- items: N, reworked: N, escalated: N, conflicts: N
- <accepted learning, one line each>
```

### `config` — per-repo settings (`.brigade/config.md`)

Shape defined by `templates/config.md`. Read first on every dish; the status map and
verification gate listed there are authoritative for the whole run.

## Versioning & enforcement

- `schema: 1` today. A consumer meeting an unknown `doc` or higher `schema` stops and
  asks rather than guessing.
- The Planner spot-checks envelope + required frontmatter on every subagent artifact it
  reads; a malformed artifact is re-requested once with the schema pasted, then treated
  as a failed attempt.
- The Inspector verifies the report it reviews conforms (a report without verbatim
  evidence fails on evidence grounds regardless of the code).
