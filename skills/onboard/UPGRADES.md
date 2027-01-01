# Upgrading open work after a plugin update

Read when: `brigade-onboard status --json` reports `work_drift: true`, SessionStart says open
work predates the plugin, or the operator says "upgrade my open work", "upgrade the tickets"
or `/brigade:upgrade`.

A plugin update changes the rules, not the artifacts already on disk. Config drift heals
itself at SessionStart; this pass brings **open work** up to the installed rules: board
tickets that are not done, dishes under `.brigade/dishes/` that have not handed off, and
roadmaps under `roadmap_dir` (`## Repo` in `.brigade/config.md`, default `.brigade/roadmaps`)
with their generated pages. It edits artifacts only and never re-plans a roadmap. It never
claims a ticket, changes a ticket's status or assignee, dispatches, cooks, lands, or hands
off.

## The pass

1. **Read the gap.** From `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard" status --json`,
   take `work_version` (null means never upgraded) and `work_upgrades_pending` (the ledger
   versions above it that touch work). Read those entries below, oldest first.
2. **Inventory open work.** Run the source adapter's "list my tickets" op once
   (`skills/brigade/sources/<source>.md`) and keep every ticket whose status is not `done`.
   List `.brigade/dishes/*/PLAN.md` and keep every dish with an item that is not `done`, or
   with no `reports/acceptance-verdict.md` yet. Run
   `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate" .brigade/dishes/<dish>/PLAN.md` on each
   open dish. List every roadmap, `<roadmap_dir>/<slug>/` with a `ROADMAP.md`, and run
   `brigade-validate <dir>` and `brigade-roadmap check <dir>` (same scripts folder) on each.
   Run `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard" stale-pages --json` for the generated
   pages an older version drew (each roadmap's `roadmap.html`, each dish's `plan.html`), each
   with its re-render command. Pages written elsewhere with `--out` are not found; re-render
   those by hand with the same script.
3. **Plan.** For each pending entry, run its `find` against the inventory; every match is one
   row: artifact, entry version, the change. Add one row per `brigade-validate` error and per
   roadmap `check` error; a roadmap is edited only to clear those, never re-planned. An
   entry whose `find` matches nothing adds no row. Respect the item's state:
   - `todo` or `rework` items: the packet MAY be rewritten to the entry's change.
   - `dispatched` or `in_review` items: a cook or inspector is reading the packet. Change
     frontmatter only, and list the packet change as a row for after the item settles.
   - `done` items, done tickets and handed-off dishes: never touched, `plan.html` included.
4. **Confirm once.** Show the table and get one yes from the operator. With no rows, say
   so, skip to step 6, and ask nothing.
5. **Apply.** Edit dish and roadmap files directly. Edit tickets only through the source
   adapter's update op, and append one Activity comment per changed ticket naming the version
   (`[planner] Upgraded to brigade <version>: <change>`). Re-render a page only with the
   command `stale-pages` lists for it; never hand-edit generated HTML.
6. **Verify and record.** Re-run `brigade-validate` on every touched dish, `brigade-validate`
   and `brigade-roadmap check` on every touched roadmap, and `stale-pages` (it lists none of
   the pages you re-rendered), and re-read every touched ticket. Then run
   `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard" work-record`, which writes
   `.brigade/upgrade.json` with the installed version, so `work_drift` clears. Report a
   table: artifact, change, done / deferred / failed. Never record after a failed row; fix it
   or report it and stop.
7. **Busser sweep (last, its own approval).** Run
   `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser" --all`, a dry run over finished dishes.
   This step is the one exception to step 3: it may clean up after handed-off dishes, but only
   rows the busser proves merged and clean, and only for dishes the operator approves. Show
   every would-remove, kept and refused row per dish, ask per dish, and apply each approved
   dish with `--apply --from <its saved dry run> --record`. Skip it when the dry run lists
   nothing; declining changes nothing and does not block the record in step 6.

Every `find` is a content check, never a version check, so a second pass over the same work
finds nothing and changes nothing.

## Ledger

Newest first. One entry per plugin version that changes what open work should contain or
how it is run. `touches` is `none`, or any comma-separated mix of `tickets`, `dishes`,
`roadmaps` and `stations` (`dishes` covers their `plan.html`); the status script reads it, so
keep the line exact. `stations` means the station files people keep, not the ones the plugin
ships: personal `~/.brigade/config-<id>.json`, team `brigade.config-<id>.json` at the repo root
and local `.brigade/config.local-<id>.json`, each with its optional `.md` guidance. For such
an entry the inventory adds every station `brigade-config stations --json` lists, and its
`find` reads station values only through `brigade-config` (`station show <id> --json`). An entry with `touches: none` changes procedure only: open work picks it up at its
next phase and the pass records it without edits.

An `### Unreleased` entry, when present, sits at the top and collects changes that ship in the
next version; the version bump renames it to that version. The status script and the gate read
only versioned headings, so it is never applied before then.

### 0.67.1

- touches: none
- what (poor patterns are not copied): the reuse lens reports a poor existing pattern as its own
  low finding with a follow-up ticket as the fix, and a packet says why when it has to follow one.
  The maintainability lens also asks for docs and messages that still describe the old behavior.

### 0.67.0

- touches: none
- what (patching has a stop): the record of a fix pass names the head reviewed before it as
  `follows`. When that head and the two before it all have `verdict: open`, `brigade-pr redteam
  --fixes` refuses until that head's record has a `## Design` section: the change's intent, the
  pattern behind the findings and the simplest design that rules it out. The pass then judges the
  whole change against it. Records without `follows` are never counted together.

### 0.66.0

- touches: none
- what (every change gets a review pass): `brigade-pr redteam` returns a `review` command beside
  find and verify. It reads the change cold for missing tests, bugs, stale docs and patterns,
  through every lens in the brief, and reports without editing. `brigade-pr check --ready` fails a
  review without a "Review pass:" line, one reviewed before this too. Each pass says `at <commit>`
  or `<from>..<commit>`; each is a commit of the branch and one is the head. Red-team records are
  `schema: 2`, which requires `## Review pass`; older ones stay valid.
- what (security ranges use the stronger model): reviewers take `model` and `securityModel`, filled
  into `{model}`. A range `brigade-risk` marks as security, or `redteam --security`, runs every
  Claude pass on `securityModel`. A config layer that pins `--model` in a Claude command keeps
  working and gets a warning on such a range, whatever it pins; replace the pin with `{model}`. A
  layer that wraps `claude` (for another account, say) must wrap `review` too.
- what (the risk table marks security): a category can carry `security: true`, and `brigade-risk`
  reports the paths it matches as `security` and `security_matches`. A risk policy of your own with
  no `security` key in any category counts every match until you add it. The `security-boundary`
  design-review category also covers IAM, JWT, encryption and key files, and capitalized RBAC and ACL.

### 0.65.0

- touches: none
- what (UI changes are reviewed in use): a UI change gets a hands-on pass in a real browser or app
  and a product review before its PR is ready, beside the red team's find and verify passes.
  `brigade-pr check --ready` fails a UI change whose review section lacks "Hands-on pass:" or
  "Product review:"; a draft only gets a warning. The tests lens also asks whether a test ran in
  the mode it names.
- what (fixes are reviewed for what they break): `brigade-pr redteam --fixes` briefs one pass over
  the commits that answer a round's findings, asking what the fixes break and cost as well as
  whether each finding is fixed. `brigade-pr check --ready` fails a review without a
  "Fix pass:" line ("none, nothing was fixed" when that is so); a draft only gets a warning. An
  open PR written before this needs that one line before it is marked ready.

### 0.64.0

- touches: none
- what (fleet contracts): the fleet contracts landed: inventory and placement validators, the
  matcher, provisional budget holds (`brigade-coord res-reserve` and `res-finalize`), station
  `execution` and `workerResource` fields, agentq protocol 2 request and result readers, the
  remote run lifecycle, and the plan item fields `placement` and `remote`. Every field and
  command is optional and nothing runs remotely yet.

### 0.63.0

- touches: dishes
- what (scope gate): after each cook commits and before any inspector runs, the execute workflow
  runs `brigade-scope` and the new `brigade-scope --tests` on the item branch and reads their
  exit lines in code. A path outside the packet or a contract-owned path fails the attempt with
  `cause: scope-fail` and one blocking finding per path, and the next rung reworks it. A deleted
  test file, fewer test cases or an added skip or focus marker goes to the inspector, which must
  rule on each flag. A new item key, `drops_tests: true`, lets a packet remove tests on purpose.
- find: open dishes with a `todo` or `rework` item whose packet deletes, trims or skips tests
  on purpose (for example, it removes the feature those tests cover).
- change: add `drops_tests: true` to that item's plan line. Edit no landed or dispatched item.

### 0.62.0

- touches: dishes
- what (operator rulings): DECOMPOSE P12. Each design ruling the operator makes during a dish
  goes into `## Dish` under `### Operator rulings` as `- [ ] OR<k>. <ruling>`, and a packet's
  acceptance criteria names the id and a test that fails when the ruling is broken.
  `brigade-validate` checks the ids and their owners as it checks `TP<k>`. Execute takes the
  lines as `rulings` and puts them in every inspector prompt, `brigade-pr redteam` copies them
  into the red-team brief, and the acceptance pass rules each one by id.
- find: open dishes whose PLAN.md records an operator decision (a checkpoint answer, a contract
  decision, a `## Parked` question the operator answered) and has no `### Operator rulings`.
- change: copy each decision into `### Operator rulings` in the operator's words, then add an
  acceptance line naming the id and its test to the packet that owns it. Edit no landed item;
  a ruling only landed code can show becomes a rework item.

### 0.61.0

- touches: none
- what (cook ladder): every tier sends a first attempt to the standard cook. Three-star escalates
  sooner: its retry after an inspector FAIL and its last rung go to the heavy cook. Packets
  flagged heavy still start heavy, and `policy.heavyFirst: true` restores the all-heavy ladder.
- what (planner context): `policy.plannerContextBudget` (default 120000 tokens) sets when a
  planner writes `state/planner.md` and resumes in a fresh session. `brigade-status` prints the
  session's context size from the new `brigade-context` script, and doctor checks the key.
- what (fewer agents): docs-only, test-only and config-only items of one wave share one
  inspector dispatch, with a verdict each. The red team runs one find and one verify round, and a
  second only after the verify round confirms an error.
- what (scripts): `brigade-wait` waits in one call for a PR's checks, a run, a file, a lock or a
  job. `brigade-run-quiet` keeps a command's output in a file and prints the exit code, the
  failures and the tail. `brigade-usage` reports cost by session, agent type and model, and the
  retro analyst includes the dish's cost.
- what (rules): never wait by taking turns or spawn an agent to poll; cooks, inspectors and scouts
  keep build output in a file and read only failures and the summary.

### 0.60.0

- touches: roadmaps
- what (roadmap publish): every settled level reaches the board. Epics publish when created,
  features and stories when split, leaves when ready, each as a top-level ticket with `level`,
  `parent_ticket` and `blocked_by` as wikilinks, and `start` and `due` when the node has them.
  Status words come from the board's status mapping, and a refresh moves parent tickets to their
  derived status.
- what (scripts): `brigade-roadmap links` reads wikilinks and bare ids, and with `--board` reports
  `missing_parent_ticket` and `duplicate_ticket`; `status` lists published features and stories.
  `brigade-validate` checks a node's optional `start` and `due` dates. `check --complete` reports
  `unpublished_parent` for a split node with no ticket, and a wikilink may name a ticket's note by
  its file name.
- what (sources): the markdown adapters list the new keys; Notion and ClickUp keep the hierarchy
  in the Context line only.
- find: roadmaps with a `drill: split` feature or story node whose `ticket` is empty.
- change: publish each one in the roadmap's next confirmed batch, parents first, then run the
  linking pass. Published tickets with bare ids stay valid and need no edit.

### 0.59.1

- touches: none
- what (turn budget): the hook counts with appended records and claims each notice with a marker
  file, so there is no lock to go stale. It handles newline paths, bare and separate git folders,
  and nested agent folders, and it sizes an agent by the station that dispatched it.
- what (execute workflow): each item prompt carries the station line the hook reads. Dish paths
  are absolute, a valid report or verdict left in the item worktree is recovered, every rebuilt
  report is recorded in PLAN.md, and an item is blocked when its delivery branch moved under it.
- what (handoff): red-team loops end when they mostly find the last fixes' regressions or
  recorded repeats. Directly dispatched agents get the writing rules.
- what (planning prompts): the packet template and DECOMPOSE.md D14 and P3 lose the
  contradictions the 0.59.0 review found.
- Procedure only. Open work needs no edit.

### 0.59.0

- touches: none
- what (tests): `test/regression.sh` keeps its temp files and hook counters under its own
  scratch directory, so two runs at once on one machine both pass.
- what (validator): the Harness problems cap tracks code fences the way the rest of the
  validator does, and only the workflow's real attribution footer, the body's last line,
  escapes the count.
- what (turn budget): the hook takes a per-agent lock, so parallel tool calls neither lose
  counts nor repeat the first-call notice or a warning; and a user-level or project agent
  that a config names in `models` gets the notice and warnings, sized from its own agent
  file.
- what (signing): cooks keep the repo's signing configuration for their own commits; a
  packet line that turns signing off covers only commits a test or fixture makes in a
  throwaway repository.
- what (brain upgrade): retro heuristics folded into the skill, its companions, the packet
  template and the agent files, including new rules P9 to P11 and D14 to D15 in
  DECOMPOSE.md; the analyst counts workflow-rebuilt reports as harness problems.
- what (writing): a second writing preset, `humanizer`, in `skills/brigade/writing/humanizer.md`.
  Every artifact gets one drafting pass against a list of machine-writing tells, and READMEs,
  docs pages and code comments get a full draft, audit and rewrite pass through the packet's
  conventions.
- Procedure only. Open work needs no edit.

### 0.58.0

- touches: none
- what (turn budget): a budgeted brigade subagent gets a `Turns available:` notice on its
  first tool call naming its budget and both warning points, so it can plan around the real
  limit. The soft and final warnings are unchanged, and the notice is not logged.
- what (harness problems): reports, briefs and verdicts may close with an optional
  `## Harness problems` section, one line per tool, credential, hook or missing-file failure,
  capped at 8 lines by `brigade-validate`. The cook, scout and inspector prompts and the
  dispatch schema blocks describe it, and the analyst scores harness health from it.
- what (planner): the Planner delegates research when it pays instead of never reading code.
  A small named file it may read itself at any tier; research across files still goes to scouts.
- what (brain upgrade): RETRO.md lets a brain upgrade retire a rule a current model has
  outgrown, on eval evidence, and names the prompt audits as inputs.
- Procedure only. Open work needs no edit.

### 0.57.1

- touches: none
- what (execute): a list an agent returns in the wrong shape no longer crashes the run. The
  landing steward's `reconstructed`, a cook's `filesChanged` and an inspector's `findings` are
  read as lists whether they arrive as an array, a comma-separated string or nothing, and text
  findings become finding objects so a rework cook still reads them. The steward's return schema
  now declares `reconstructed` as a list of strings.
- Procedure only. Open work needs no edit.

### 0.57.0

- touches: none
- what (design trials): a design can be built several times on small stand-in problems before
  it is trusted. `/brigade:trial` runs the loop, `brigade-trial` checks the stand-ins, lays the
  runs out and prices them, judges each build and reads the results beside a noise line, and
  `brigade-validate` knows the `trial` and `standin` artifacts. `brigade-trial todo` lists the
  runs still to build within the approval, and `/brigade:trial` builds from it, so a restart
  never pays for a run twice. `plan` refuses a replan that would drop recorded runs. A
  confirmation holds only when the chosen setting beat today's behaviour, in the main runs and
  again in the confirmation runs. `brigade-validate` accepts a keep only when `brigade-trial read`
  on the same evidence agrees, and refuses a keep without scored main runs, a held confirmation on
  an array layout, or a passing stand-in check. A design swag can ask a `trial` question. The first
  stand-in, `evals/standins/queue-on-disk`, ships with the plugin.
- what (busser): a dish's `trials/` folder is part of its kept record. The handoff cleanup
  runs `brigade-busser --items-only`, which the script now accepts: it removes only landed item
  worktrees and branches the delivery branch contains, and applies exactly the saved dry run.
- Procedure only. Open work needs no edit.

### 0.56.2

- touches: none
- what (config layers): CONFIG.md and the brigade skill now list all six settings layers in the
  order `brigade-config` resolves them, including the `/config` menu layer and the four keys
  read from `.brigade/config.md`. Resolution itself is unchanged.
- what (inspector): the hard rules say that Mode 4, the acceptance pass, writes exactly one
  verdict, `reports/acceptance-verdict.md`, as its section already did.
- what (workflows): the busser agent is declared once in the workflow defaults. The resolved
  agent is the same.
- what (hooks): the board and stations hooks modules type-check cleanly, through declaration
  files beside their libraries. Behavior is unchanged.
- Procedure only. Open work needs no edit.

### 0.56.1

- touches: none
- what (busser): a finished dish's delivery branch and its worktree now show up in the cleanup
  report. Once main holds every commit of the branch (after a local handoff a person
  fast-forwarded main, say), the busser removes the worktree with `git worktree remove` and the
  branch with `git branch -d`, through the same re-checks as item branches. A squash-merged or
  unmerged delivery branch is kept as `not-contained`, one checked out in the main checkout or
  outside the worktree root is refused as `checked-out`, and main and the default branch stay
  `protected`. Files Brigade writes into a dish folder (`events.jsonl`, `pr-body.md`,
  `lesson-proposal.md`, `CONTEXT.md`, `bar.md`, `recipes/`, `champions/`, `compare/`,
  `prototypes/`) are kept as part of the record instead of as `unknown`. Procedure only; open
  work needs no edit.
- what (verdict history): when an item is reworked, execute moves the earlier verdict to
  `reports/<item>-verdict-<n>.md`, at the next free number so a resumed or second run never
  overwrites one, before the rework cook is dispatched, and names those files in the rework
  prompt. The latest verdict stays at `reports/<item>-verdict.md`, so nothing that reads it
  changes. The heavy cook, the acceptance
  pass, the analyst and the follow-up sweep at handoff now read the earlier verdicts too;
  `brigade-validate` accepts the kept files as verdicts and the busser keeps them with the rest
  of `reports/`. An item with no rework writes exactly what it wrote before. Open work needs no
  edit: an open dish keeps its history from its next rework on.
- what (timestamps): the brigade skill and every source adapter say to take any timestamp the
  fleet writes (a ticket comment, a `created:` date, a ledger row) from
  `date -u +%Y-%m-%dT%H:%M:%SZ`, run just before the write, never from memory. Procedure only;
  open work needs no edit.
- what (media judge): the local judge has a `separate` mode, now the media station's default
  (`stationSettings.media.judge.mode`, `separate` or `pairwise`, with `judge.tieMargin`, default
  0.5). It calls the runner once per pack with `JUDGE_MODE=single` and one image in
  `JUDGE_IMAGE`, reads absolute 1 to 5 scores per bar dimension, and picks A or B only when the
  mean score difference reaches the tie margin, so swapping the packs mirrors the verdict. A
  small local model judging pairwise picked A in every comparison. The verdict keeps its shape,
  with `mode: separate` in its `comparison` block; pairwise mode writes exactly what it wrote
  before. A local runner must now answer `JUDGE_MODE=single` with
  `{"scores":[{"dimension","score"}],"blockers":[]}`, or set `judge.mode` to `pairwise`.
  Station settings also take `type: number`, which doctor checks. Open work needs no edit.

### 0.56.0

- touches: dishes
- what (artifact store): the new `brigade-store` script keeps large outputs out of git, as plain
  files under `store.root` (default `.brigade/store` in the main checkout, shared by every
  worktree): content by sha256, an append-only `manifest.jsonl` with each output's retention
  class, dish, item and name, and free-text labels in `labels.jsonl`. Commands: `classes`,
  `put`, `get`, `label`, `labels`, `list`, `du`, `prune`, `root` and `recover-lock`. Only
  the `intermediate` and `lost` classes can ever be pruned.
- what (settings): new keys `store.root`, `store.budgetGb` (a station's `storage.budgetGb`
  wins) and `leases.staleAfterMinutes`, all checked by `doctor`. The plugin's `/config` menu
  can set the store folder and disk budget, handed to scripts as `BRIGADE_USER_STORE_ROOT` and
  `BRIGADE_USER_DISK_BUDGET_GB` at the same rank as the menu's station. `doctor` now also checks
  the menu's values against the schema.
- what (reports and scope): a cook report may list `artifacts` it stored; such a report may
  leave out `branch` and have `files_changed: []`. `brigade-scope --report <file> --item
  <slug>` flags a stored artifact outside the item's `outputs`. Existing reports validate
  unchanged.
- what (status): `brigade-status` adds a `## store` section (size by class against the budget)
  and a `## resources` section (resource holds, `(stale)` past `leases.staleAfterMinutes`),
  each only when there is something to show.
- what (busser): for finished dishes the busser also prunes the store's `intermediate` and
  `lost` objects the dish stored after it started, records `extra.bytes_freed_store`, removes
  the plan's `disposable_caches`, lists other caches under the store's `cache/` folder with
  their size, and measures `extra.budget_used_pct` against the store's budget when one is set.
- what (resource leases): `brigade-coord` gains named resource leases: `res-acquire`,
  `res-release`, `res-status` and `res-break --dead`, for `mutex`, `capacity` and `budget`
  resources held by a dish and a run folder. Releasing or breaking a dish lease drops its
  holds; `list` and `watch` show them in their own section. Nothing expires on a timer.
- what (finding the repo): `brigade-coord` finds the same leases from a linked worktree or a
  subfolder, takes `--repo <folder>`, and exits 6 with "no repository found" outside a repo
  instead of reporting a missing lease.
- what (plan resources): plan items may declare `resources`, `outputs`, `recipe` and
  `recipe_sha256`; a plan may declare `budgets` and `disposable_caches`. `brigade-validate`
  checks their shapes, the recipe hash, that every item resource is a plan budget or a station
  resource, and keeps caches inside the repo. The plan summary at the planning checkpoint lists
  budgets, recipes and caches.
- what (execute): execute never runs items past a resource's capacity or budget, puts the lease
  lines in each cook's prompt, releases a dead cook's leases, and blocks an item that waits on
  other dishes longer than the new `leases.waitMinutes` setting (default 30). An exhausted
  budget blocks only the items that draw on it.
- what (jobs): long local jobs run without holding a turn. `scripts/brigade-job` launches a
  job detached in its own process group and tracks it through files in
  `.brigade/dishes/<dish>/runs/<id>/` (`pid`, `started`, `heartbeat`, `exit`), records it in
  the dish's `processes.jsonl`, and reports `status` (running, done, dead, stalled,
  timed-out), `kill`s only a run folder it can prove is its own, and `watch --all`es every run.
  A new plugin monitor, `job-watch`, runs `brigade-job watch --all` and prints a line when a
  job changes state.
- what (proxies): two new agents, `brigade-proxy` (haiku) and `brigade-proxy-heavy` (sonnet),
  run one job from a run recipe locked with the plan by `recipe_sha256`. A station kind routes
  to them by naming the proxy as its `agent`. `brigade-execute` launches the job and returns
  with the item `running`; calling it again with `resume: [<run-dir>]` measures the run,
  writes `reports/<item>-proxy.md`, releases the leases and sends the report to the inspector.
  A dead, stalled or timed-out run fails the item, and the ladder decides any retry. New role
  keys `models.proxy` and `models.proxyHeavy`; new artifact types `run_recipe` and
  `proxy_report` (the validator rejects a report that carries a verdict, quality, score,
  winner or approval); a plan item may be `running` and carry `recipe`, `recipe_sha256`,
  `resources`, `attempt` and `run_dir`. The legacy `install.sh` installs both agents.
- what (busser): for a finished dish, the busser now stops recorded jobs whose run is over but
  left a process behind or ran past its wall clock (through `brigade-job kill`), frees
  resource leases whose holder run is proven dead (through `brigade-coord res-break --dead`),
  and lists the Rex tabs the dish recorded, never closing one. The cleanup report adds
  `extra.stopped`, `extra.released` and `extra.tabs_listed`.
- what (quality bar): a new `quality_bar` artifact holds a station's rubric: dimensions with a
  written anchor for each score from 1 to 5, reference examples, blockers and metric gates whose
  names must be metrics of the station's kinds. A plan may lock one with `bar` and
  `bar_sha256`; `brigade-validate` rejects a missing bar or a changed one, so a bar change after
  approval is a plan change. A fill-in template ships at `skills/brigade/templates/quality-bar.md`.
- what (blind comparison): the inspector gains a comparative mode that scores two outputs labelled
  only A and B against the bar through one lens and rules WIN, LOSE or TIE without knowing which is
  the current champion. Verdicts gain an optional `comparison` block, and locations may name a
  media position such as `clip.mp4@00:03.2`.
- what (champion review): new `brigade-champion` (`prepare`, `decide`, `record`, `current`)
  seals a random pairing, decides a challenger against the champion with a fixed rule, and records
  a `champion` record that promotes only a winner and keeps the previous champion as `superseded`.
  For an item whose kind sets `compare: champion`, execute runs the judges (an agent or a local
  command, with an optional label requirement and fallback) and records the result under the land
  lock and a `champion.<target>` lease; its ledger carries `champion_review`, which the handoff
  lists, showing only champions. New `brigade-judge-score` scores a judge against labelled pairs.
- what (settings): `review.compare.critics`, `review.compare.gating` (default false) and
  `review.compare.scoreRecord`. Only the operator turns gating on, after a passing judge score;
  doctor notes gating without a passing record, and rejects a haiku-class comparison judge.
- what (review): `/brigade:review`'s workflow accepts `{ kind: "outputs", ids, folder }` and
  reviews stored outputs through the station's lenses, with no git; with
  `review.outputsRead: metadata` it never reads media bytes.
- what (recipe ledger): `scripts/brigade-ledger` keeps an append-only recipe ledger for stations
  that experiment, one JSON line per run with the recipe, its hash, its parent, the delta and
  optional metric values. `lint` fails a run that changed a variable its experiment did not
  declare when it started (`out` is ignored by default), so several variables may change at once
  by design but never by accident. `note` turns a champion's row into a pattern note and prints
  the knowledge-base ingest command for the retro to run on the operator's yes.
- what (station heuristics): a `station-{station}` tag segment in `kb.search_args` or
  `kb.ingest_args` expands to the active station's `knowledge.tag` (else `station-<id>`) and drops
  out on the code station, so args without the placeholder behave exactly as before. A station
  dish also runs the station-tagged search at dish start and reads the station's lessons from its
  guidance.
- what (retro): the analyst adds a `## Station metrics` table on a station dish, read from the
  recipe ledger and cleanup reports, tags each heuristic it proposes with `station:`, and gets
  140 and 220 lines; code retros validate unchanged. A brain-upgrade pass absorbs station lessons
  into that station's guidance file in the plugin source, never the shared skill, and skips team
  and personal stations.
- what (events): `scripts/brigade-event` appends dish and phase lines (`intake`, `plan-approved`,
  `execute`, `handoff`, `retro`, `resumed`) to the dish's `events.jsonl` in the format execute
  writes, numbering on from the last line so seq stays monotonic across resumes, and forwards them
  to `events.sink` (a file, or a command run without a shell from a personal source only).
- what (media station): the plugin ships a `media` station (`config/config-media.json` and its
  guidance `config/config-media.md`) for short video. Twelve kinds: identity, keyframe, i2v,
  v2v-insert, restore and audio run on the proxies with champion review; plate, asset3d, layout,
  comp, assembly and qa run on the new `brigade:brigade-media-cook`, and
  `brigade:brigade-media-critic` judges two packs labelled only A and B. It brings a media packet
  template, rules V1 to V6, seed notes, kind overlays, a seven-dimension quality bar template,
  media review lenses, a `gpu` capacity, a `blender` mutex, a `disk` budget and storage classes.
  Nothing changes for a repo that does not pick it.
- what (media privacy): the station's own setting `privacy.hostedJudging` (`local-only` by
  default, `people-free-only`, `allowed`) decides whether pictures may reach a hosted judge.
  `local-only` judges with a local runner (`judge.localCommand`; Brigade ships no model), reads
  metadata only in review, turns the qa rubric off, and sets the station's new `toolGuard`.
- what (tool guard): any station may set `toolGuard: { reason, denyReads, denyTools }` to have
  subagent reads of matching files and calls of matching tools refused while it is in play. The
  main session is never guarded. A string `review.bar` in a station file now resolves against
  that file's folder.
- what (media checks): `scripts/brigade-media-check` measures clips with ffmpeg only (`qa`:
  size, fps, frames, duration, black and frozen frames, cuts, loudness, true peak, and a
  frame-rate chain with no minterpolate), runs optional local adapters (`wer`, `syncnet`,
  `identity`, each exit 3 when its tool is missing), the local judge (`judge`), and two bounded
  corrections (`sync-offset`, `beat-align`, exit 2 past their bound). No network, no model.
- what (legacy install): `install.sh --legacy` copies the two media agents.
- what (stations): the plugin ships `typescript` and `kotlin` language stations beside `java` and
  `python`, and two text stations, `home` (smart-home planning) and `lights` (a holiday light
  show), each with guidance, a packet template, packet rules and one human apply step.
  `brigade-config stations --json` adds `overrides` to each station, the top-level keys each of
  its files sets, keyed by source; the field is additive, and
  `schemas/brigade-stations.schema.json` describes the output. The /config menu's default
  station, `code`, no longer beats a `station` named in `.brigade/config.md` or a base file.
  The eval judge reasons before it rules, so it no longer contradicts its own reasoning.
- what (typed tools): with the hooks module loaded, Claude Code lists three read-only tools,
  `mcp__brigade__brigade_config`, `mcp__brigade__brigade_station` and
  `mcp__brigade__busser_dry_run`. Each runs the script it wraps (`brigade-config resolve --json`
  or `get <key> --json`, `station show`, `brigade-busser --json`) and answers with its JSON, after
  the person's permission rules. The skill uses them when they are listed and the scripts
  otherwise, so Codex and older builds are unchanged.
- what (station agents): a station kind may define its agent inline with `agentSpec` (a
  description, a prompt file, and optional tools, model, effort and `offered`). `doctor` checks it;
  the hooks module registers it at session start as `brigade:<name>`, and `offered: false` keeps
  it out of the model's agent list. The SubagentStop artifact check now covers every
  `brigade:<station>-cook|inspector|critic|scout`. Shipped agents keep their files.
- what (station guide): when the repo's station is not `code` and has guidance, the brigade
  skill loads with that guidance appended under `## Active station guide`. The code station's
  skill text is unchanged.
- what (guards): the hooks module refuses `git branch -D`, `git worktree remove --force` and
  `git clean -fdx` from Brigade's subagents (the Bash guard is unchanged), and enforces a
  station's `toolGuard` (the media station's local-only privacy) for every subagent. Both fail
  closed for subagents; the main session is never guarded by them.
- what (jobs): the module polls `brigade-job status` for each run a dish recorded, tells the
  session once when a job ends or stalls, and shows `station: <id>, <n> jobs` on the status line
  while a dish is open, cleared at handoff. Without `brigade-job` it does nothing.
- what (review and learning): a comparative critic's prompt loses any line naming the champion,
  and its report reaches the Planner with pack paths and side words removed; the mapping is kept
  in the plugin's store. At a handoff in the same session, a low-effort fork proposes one lesson
  into `<dish>/lesson-proposal.md` with its token cost, for the analyst to confirm or drop.
  Nothing is filed without the analyst.
- what (version control): agent working copies under `worktreeRoot` through Claude Code's
  version-control hooks are built but off, since that API is still experimental; set
  `BRIGADE_VCS_HOOKS=1` to try them. The busser's worktree removal now goes through one function.
- what (evals): the busser agent's cases are also in the plugin eval suite as `evals/agent-*`.
- what (evidence): `brigade-evidence` (`classify`, `cover`) uses the active station's
  `evidence.kinds` on its own, so a station dish no longer has to pass `--station`. An explicit
  `--station` still wins, and the code station classifies exactly as before.
- what (red team): `brigade-pr redteam` adds the active station's `review.lenses` after the
  `review.redTeam` lenses in the brief and its lens list; a station lens with the same id
  replaces the red-team one. The code station's brief is unchanged byte for byte.
- what (commit trailer): a commit trailer is required only when the packet's Conventions quote one
  word for word, copied by the planner from what the operator's session mandates. With none
  quoted, the commit carries none, a cook never invents one, and an inspector never fails a
  commit for lacking one.
- what (red runs): the report schema, the packet template and the cook agents say that a red run
  names what it broke on a `mutation:` line, which the validator already asked for.
- what (rebuilt reports): a cook report the steward rebuilds carries `reconstructed_by:`, keeps
  the cook's original as `<report>.invalid`, and is listed under its plan item's new
  `reconstructed:` key once the item is done. `brigade-validate` fails a rebuilt report that
  breaks either rule, and handoff never cites a rebuilt report as the cook's evidence.
- what (station overrides): an override's `set` is a fragment, so a kind it patches names only
  its `id` and what changes. Doctor checks the fragment for types and unknown keys and the
  merged station in full, naming the override behind a problem. `get kinds --json` and
  `resolve --json` name an active override as the source, as
  `override:<setting>=<value>` (it was `override:<setting>`). The shipped lights and media
  overrides no longer restate `agent`.
- what (tool guard): a station's `toolGuard` applies to subagents while the station is in play,
  as the repo's station or any open dish's plan station, with no limit on how many dishes; a
  refused call shows the reason of the guard that refused it.
- what (job monitor): the `job-watch` monitor stands down when the hooks module already watches
  jobs, so a job's change of state is told once.
- what (plugin folder): a station command that names `${CLAUDE_PLUGIN_ROOT}` (the media judge and
  its fallback, kind gates, proxy corrections, `kinds.verify`, the media check adapters and local
  judge) gets the real plugin folder filled in before it runs or reaches an agent, so it works
  where the variable is unset. Commands that do not name it run exactly as before.
- what (outputs reviews): `/brigade:review --ids <id,...>` or `--folder <path>` reviews stored
  outputs instead of a git range; `docs/reviews.md` explains which folders are allowed and how
  `review.outputsRead: metadata` limits what reviewers read.
- what (docs): `STATIONS.md` § Not acted on yet lists exactly the fields nothing acts on yet and
  what acts on the rest, and a test keeps that list true to the code. Every shipped template with
  a `doc:` type validates, apart from the fill-in `templates/quality-bar.md`.
- what (gate): the gate and `test/regression.sh` clear `BRIGADE_STATION` and every
  `BRIGADE_USER_*` setting first, so they pass from inside a session. Timing budgets stretch by
  machine load (`BRIGADE_TEST_TIME_SCALE` sets the factor), and the plugin tests run once more
  only when every failure is the kit's 5-second limit on a busy machine.
- what (planner wording): `DECOMPOSE.md` rule P8 spells out the ticket test plan line, `- [ ]
  TP<k>. <the item>` with a period after the id, which `brigade-validate` already required. The
  brigade skill's packet bar now says every step names its action in plain words and the file it
  works on, with no tool, slash command, agent or model name, and its Phase 2 completion line
  states the one operator confirmation per level outright.
- what (compatibility): plans, reports, verdicts and review reports written before this
  version validate unchanged, and a repo with no station configured runs exactly as before.
- find: open packets whose Conventions say "the session's mandated attribution trailer"; dishes
  with a `reports/*-cook.md.invalid` file, or a cook report with `reconstructed_by:`, whose item
  is `done` and does not list that report under `reconstructed:`.
- change: in a `todo` or `rework` packet, quote the operator's literal trailer in Conventions or
  drop the sentence. For a rebuilt report, add `reconstructed_by: steward` when it is missing
  and list `reports/<file>` under the item's `reconstructed:`; never delete the `.invalid`
  original.
### 0.55.0

- touches: dishes
- what (stations): a station is a named config profile, in the spirit of Spring profiles. Beside
  each config file Brigade already reads, a `config-<id>.json` holds that station's values,
  merged after the location's base file: the plugin's `config/` (the built-in defaults moved to
  `config/config.json`; `config-code.json` is empty), `~/.brigade/`, `brigade.config-<id>.json`
  at the repo root for a team, and `.brigade/config.local-<id>.json`. Each may have a
  `config-<id>.md` guidance file. The station comes from `--station`, `BRIGADE_STATION`, the
  `station` key or the plugin's /config menu (handed to scripts as `BRIGADE_USER_STATION`,
  ranked after the global file and before team); the default `code` reproduces the fleet
  exactly. The plugin ships example `java` and `python` stations. New commands:
  `brigade-config stations`, `station show`, `station guidance` and `resolve --origins`;
  `resolve --json` adds `origins`, `station`, `valid` and `problems`.
- what (typed config): `types/config.d.ts` is the config contract, and
  `schemas/brigade-config.schema.json` is generated from it (`scripts/brigade-schema`).
  `brigade-config doctor` checks every file and the whole resolved config against it, naming
  the source, key path and file, so a config with a wrong type or an unknown key that passed
  before now fails doctor. `BRIGADE_<PATH>` variables and `--set key=value` override single
  keys. Station asset paths resolve against the file that set them.
- what (plans, kinds and routing): a plan may name a `station:`, and each item a `kind:` and
  its own `station:`, all optional, so existing plans validate unchanged. `brigade-execute`
  sends each item to its station kind's agent and gate (the kind's gate, then the item
  station's, then the dish's) with that station's cook guidance, and refuses an unknown kind
  before any dispatch. `brigade-evidence` and `brigade-rehearse` take `--station <id>`.
  The `worktreeRoot` setting now works in execute, the git guard, `brigade-status` and the
  board. With `eventLog: true`, execute appends one versioned line per item or attempt change to
  the dish's `events.jsonl` (seq continues across resumes) and to `events.sink` when set
  (`{ file }` or `{ command: [argv] }`, personal sources only, never blocking).
- what (docs and rules): `skills/brigade/STATIONS.md` and `docs/stations.md` explain stations.
  Each P and D rule and haiku-bar bullet is tagged `(universal)` or `(code)`; `TIERS.md` adds
  station floors and triggers; `HANDOFF.md` adds the station handoff form; the packet template
  and the cook and inspector agents mark their code-only parts. Wording only for open work.
- what (onboarding): the upgrade check runs first at session start. `brigade-onboard detect`
  reports `is_git_repo` and the stations you can pick, and the interview asks for the station
  first and, with consent, runs `git-init` and `store-block`. `touches` accepts `stations`.
- what (agent rows): Brigade's agent-panel rows are drawn by the plugin's hooks module, so the
  "subagentStatusLine is deprecated" warning is gone. The plugin no longer ships `settings.json`
  or `scripts/brigade-subagent-line`. plugin.json declares the Claude Code versions it needs.
- what (busser): the new `brigade-busser` script, `brigade:brigade-busser` agent (`models.busser`,
  haiku) and `/brigade:busser` command clean up after finished dishes: merged, clean item
  worktrees and branches, dish scratch, and the dish's own stale lease. It is a dry run unless
  told to apply, refuses dirty, unmerged or checked-out work, accepts `--manifest <file>`, and
  writes a `cleanup_report`. Settings: `busser` (`warnScratchMb`, `keepScratchDays`,
  `diskBudgetGb`, `staleLeaseHours`). With `busser: true`, execute runs it once at handoff.
- find: dish folders that have handed off or are marked `ABANDONED` and have no
  `reports/cleanup-*.md`.
- change: run the busser sweep, step 7 of the pass: `brigade-busser --all` as a dry run, show the
  rows per dish, and apply only the dishes the operator approves.

### 0.54.0

- touches: dishes
- what: the helper scripts carry `scripts/package.json` (`"type": "module"`), so an installed copy
  under a folder whose `package.json` says `commonjs` still runs instead of exiting 0 with no output.
  `brigade-execute` takes the validator's absolute path as `args.validator`, judges
  `brigade-validate --json` output itself, blocks on a validator that prints nothing as a broken
  validator rather than a missing verdict, and never transcribes over a verdict file already on disk.
  `brigade-pr` reads the git history of the worktree it runs in, the default Claude verify command
  grants the brief and findings folders with `--add-dir`, and the red-team brief carries
  `doc: red_team_brief` frontmatter. A verify command copied into a config layer keeps the old text;
  add `--add-dir "{briefDir}" "{findingsDir}"` to it by hand.
- find: open dishes whose `reports/red-team-brief.md` has no frontmatter.
- change: re-run `brigade-pr redteam --brief <that path>` from the delivery worktree to rewrite it.

### 0.53.3

- touches: dishes, roadmaps
- what: `brigade-roadmap-view` and `brigade-plan-view` stamp each page with a generator meta tag
  naming the plugin version, `brigade-onboard stale-pages` lists the pages an older version drew,
  and the upgrade pass covers roadmaps: it validates and checks each one and re-renders its pages.
- find: pages listed by `brigade-onboard stale-pages` (a `roadmap.html` or dish `plan.html` with no
  stamp or another version's stamp, such as the 0.53.1 anchor-link nav that sandboxed viewers
  can't follow); plus roadmaps with `brigade-validate` or `brigade-roadmap check` errors.
- change: re-render each listed page with its listed command; fix a roadmap's validation and check
  errors only, never re-plan it.

### 0.53.2

- touches: none
- what: the roadmap view's Outline, Dependencies, Boards and Coverage links are tabs that switch views
  without navigating, so they work in sandboxed viewers (an app's preview panel) as well as a browser;
  printing still shows every view.

### 0.53.1

- touches: none
- what: the docs are rewritten as a site-ready set (frontmatter on every page, a `docs/docs.json`
  navigation file, new installation, concepts, roadmap, roadmap demo, grooming, design and UI, reviews,
  commands, scripts and artifacts pages); a made-up showcase roadmap ships at
  `skills/roadmap/examples/launch-demo/`; the roadmap view's heading shows the roadmap's own title.

### 0.53.0

- touches: none
- what: `/brigade:roadmap` turns an intent into a board of epics and drills it down breadth-first or
  depth-first into cookable tickets, with roadmap, node and batch artifacts the validator checks;
  `brigade-roadmap` checks the graph (cycles, readiness, inventory and requirement coverage) and gives the
  next batch; `brigade-roadmap-view` renders one offline HTML page (outline, dependencies, per-epic boards,
  coverage); markdown boards carry roadmap, parent, blocked-by and satisfies fields; the plan view's
  graph layout is shared in `scripts/lib/dag.mjs`; config gains `roadmap_dir`.

### 0.52.0

- touches: none
- what: `brigade-rehearse` warns on test pins outside an item's files and runs packets' `premise:` lines
  and Verify commands on the base branch; the plan check lists unprobed packets and blocks on them; the
  inspector's turn budget matches cook-heavy. The execute workflow validates cook reports and verdicts
  with `brigade-validate`, the schema examples conform, and teardown refuses a dirty worktree. Research
  and review write a returned brief or report verbatim when the agent's own write was refused, and
  EXECUTE.md states the planner's rule for the same. The guard blocks git pathspecs it cannot inspect and
  no longer refuses commands with no governed verb. The validator reads colon-adjacent flow values and
  flags collection-valued enum fields. `brigade-pr commits` rejects WIP, fixup and squash subjects. The
  packet line bar is a splitting heuristic; the file cap is the bar. Eval runs keep their outputs and a
  trace summary. `test/gate.sh` runs the full verification gate.

### 0.51.0

- touches: none
- what: a dish can come back from PR review. Ticket statuses gain `rework` (a reviewer sent the
  PR back; a board without it uses `in_progress`) and an optional `merging` (the planner lands an
  approved PR). `HANDOFF.md` § 8 sweeps PR comments into a ruled `## PR feedback` table and replies
  on each thread before any change; § 9 lands an approved PR. PLAN.md may carry
  `### Ticket test plan` (`TP<k>` lines, each owned by a packet), `## PR feedback` and
  `## Follow-ups`; `brigade-validate` checks them and takes `--ticket <file>`. Cook reports may
  carry a capped `## Confusions` section the analyst reads. `brigade-status` lists stale
  worktrees. `brigade-config` reads `tier` and `verification_gate` from `.brigade/config.md` as
  a layer under the JSON layers. `brigade-scope` lets a contract item change paths other
  contract items list. `brigade-config prompts --json` now carries the override text, and the
  workflows apply it; before this, overrides passed as the docs said were dropped silently.
  The redesign from a 455-dish field audit: a PASS without a verdict file is recovered
  from the inspector's own returned text, else one fresh inspector; workflows reject malformed args at entry; a cook whose commit is refused reports
  `committed: false` and the steward commits its staged files; `brigade-rehearse` runs the
  pipeline's checks over a plan and the plan check uses it; D13 makes a 3+ item chain on one
  file one slice; the validator warns on oversized items, placeholder model names and red runs
  with no named mutation; the verdict schema has one source in `scripts/lib/schemas.mjs`;
  `brigade-coord` gains path leases and `hot-files`; TIERS.md and doctor recommend two-star;
  `parsePlan` no longer hangs on some plans. The D13 warnings skip landed items and files git
  marks `linguist-generated`; the repo's `.gitattributes` marks the generated workflow bundles. Existing plans and reports validate unchanged.
- config: `.brigade/config.md` without a `- rework:` line maps `rework` to itself and falls back
  to `in_progress`; SessionStart config drift adds the line from the template.

### 0.50.0

- touches: none
- what: planning goes one level at a time and slices contract-first. PLAN.md frontmatter may
  carry `level`; items may carry `contract`; attempts may carry `cause`, `reason` and the
  `answer-retry` trigger; PLAN.md may carry a `## Parked` section. New plan fields are
  optional and validation of existing plans is unchanged (new contract-first rules apply only
  to plans that use the new fields). New helpers: `brigade-scope` checks an item's diff
  against its files and contract-owned paths, `brigade-plan-view` renders PLAN.md as one HTML
  page, and `brigade-risk` flags `design_review` paths. A PostToolUse hook warns running
  subagents before `maxTurns` (`budgets` config key). Every verdict now needs a fresh
  sonnet-or-stronger reviewer, and contract tests are read-only for cooks.

### 0.49.0

- touches: none
- what: a plan check lists its finding ids in `findings:`, and PLAN.md carries a
  `## Plan-check dispositions` table ruling on each one (`fixed`, `pinned` by a named test, or
  `accepted` with a reason) plus each scout brief `## Risks` bullet. `brigade-validate` fails
  the plan while a plan-check id has no row, and warns for a missing Risks row. Plan checks
  written before the key carry no ids, so open dishes keep validating.

### 0.48.0

- touches: none
- what: the SubagentStop hook now also blocks when an agent stops without writing the file
  its dispatch prompt named, and it validates research reports. `brigade-validate` accepts a
  dish directory or any folder of markdown. Scouts run on sonnet with 40 turns and write a
  skeleton brief early, so a scout that runs short still leaves a file behind.

### 0.47.0

- touches: none
- what: handoff gains a red team and a checked PR body. After the acceptance pass the
  Planner runs a find pass and a verify pass over the whole delivery range, each in its own
  process and in a tool other than the author's, fixes what survives with a failing-first
  test, and reviews each new head again. Each round is recorded as a `red_team` artifact.
  The PR body is rendered from `prTemplate` and checked by `brigade-pr check`; a PR leaves
  draft only with a clean verdict on its head or a human override. Both are configured in
  the new `review.redTeam` and `prTemplate` blocks. Open dishes pick this up at their
  handoff; nothing on disk changes.

### 0.46.0

- touches: none
- what: prompt cleanup, no artifact shape changes. The heavy cook now carries the full
  shared cook contract instead of pointing at a file it never sees, and a regression check
  keeps the two copies identical. The scout's last brief section is `## Not verified`, as
  the schema already said. The `/brigade:status`, `/brigade:config` and `/brigade:validate`
  summaries lose their line caps. Smaller fixes: a dead groom path in `SCHEMAS.md`, the
  Designer's model in the roles table, workspace boards described relative to the vault,
  and dated incident notes in the cook's hard rules restated as reasons.

### 0.45.0

- touches: none
- what: three landed changes, none of which edits open work. The steward refuses to land
  an item branch with no commits unless its worktree is clean, and never writes its own
  verdict (#22). The steward is pinned to a mid-tier model unless a config layer swaps in
  its own agent (#23). `models.cookRetry` names the agent for the retry rung of the cook
  ladder, defaulting to the resolved `cook` agent, so existing configs behave as before
  (#24).

### 0.44.1

- touches: none
- what: a cook asked for tests by a packet that numbers no contract clauses writes the
  contract first, as clauses at the top of the test file, then one test per clause
  (`agents/brigade-cook.md` step 3). Cook behavior only; open packets need no edit.

### 0.44.0

- touches: dishes
- what: packets state guarantees a hasty test misses as numbered clauses with their input
  domain, one test per clause, and heavy or data-correctness items falsify each `E`, `I`
  and `L` clause in their Verify (`templates/work-packet.md`, Guarantee clauses). A red full
  gate at handoff is bisected over the landed range (`HANDOFF.md` § 1); that part needs no
  edit, since the rule maps commits through `landedRange` or the landing commit's item slug.
- find: an open dish item with status `todo` or `rework` whose packet contract promises
  ordering, stability, a pure query, idempotence, a round-trip, an exact boundary or inputs
  left unchanged, and has no clause ids (`R1`, `E1`, `I1`, `L1`) in its Contracts section.
- change: rewrite that packet's guarantees as numbered clauses with their input domain,
  name one test per clause in its Implement step, and, when the item is `heavy: true` or
  data-correctness, add the per-clause falsification to its Verify. Leave its files list,
  goal and other steps as they are.