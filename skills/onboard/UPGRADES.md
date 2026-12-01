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

### Unreleased

- touches: none
- what: a station is a named config profile. `brigade-config` reads `config-<id>.json` beside each
  config file it already reads (the plugin's `config/`, `~/.brigade/`, `brigade.config-<id>.json`
  at the repo root for a team, `.brigade/config.local-<id>.json`), merged after that location's
  base file, with optional guidance in `config-<id>.md`. The station is picked by `--station`,
  `BRIGADE_STATION`, the `station` key, or the plugin's /config menu, which the hooks module
  passes to scripts as `BRIGADE_USER_STATION`; the default is `code`, which changes nothing, so
  open work needs no edit. `brigade-config stations`, `station show <id>` and
  `resolve --origins` show what is defined and where each value came from.
- what (onboarding and upgrade): the upgrade check runs first at session start, so its notice is
  the first line the hook prints, and a session with nothing to upgrade sees the same output as
  before. `brigade-onboard detect` reports `is_git_repo` and the `stations` you can pick. The
  onboarding interview asks for the station in its own first round, writes `- station: <id>` to
  `config.md`, and with your consent runs `brigade-onboard git-init` (a new repo with one empty
  commit, for a folder outside git) and `brigade-onboard store-block` (the station's
  `storage.patterns` as a `# brigade store` block in `.gitignore`). `touches` gains the word
  `stations` for later entries that change team or personal stations.
- what (agent rows): Brigade's rows in the agent panel are drawn by the plugin's hooks module
  instead of the `subagentStatusLine` setting, so the startup deprecation warning is gone. The
  plugin no longer ships `settings.json` or `scripts/brigade-subagent-line`.
- what: `brigade-config` resolves a station profile as a config layer that sits right after the
  defaults, picked by the `station` setting (default `code`) from `config.md`, any JSON layer,
  `--station` or `BRIGADE_STATION`. Profile files merge from the plugin's `stations/`,
  `~/.brigade/stations/` and the repo's `.brigade-stations/`. The plugin ships `code` as
  `{ "id": "code" }`, so the default station changes nothing and open work needs no edit.
- what (station docs and guidance): `skills/brigade/STATIONS.md` and `docs/stations.md` explain
  stations: profiles, picking one per dish or per plan item, kinds and routing, packets, the
  handoff form, `worktreeRoot`, onboarding and the busser. Each P and D rule and each haiku-bar
  bullet carries a `(universal)` or `(code)` tag (ids unchanged); `TIERS.md` adds station floors
  and triggers; `HANDOFF.md` § 4 adds the station handoff (the fleet never runs an apply step);
  the packet template and the cook and inspector agents mark their code-only parts `(code)`; skill
  text names the `worktreeRoot` setting instead of a fixed `.brigade/worktrees`. The plugin ships
  example `java` and `python` stations in `config/`. Wording only for open work: no edit needed.
- what (routing and cleanup): `brigade-execute` sends each plan item with a `kind` to its
  station kind's agent and gate, and refuses a kind the station does not define before any
  dispatch. The `worktreeRoot` setting now works: `brigade-config get worktreeRoot` prints it as
  an absolute path, `doctor` refuses a root inside `.git` or at the repo root, and execute, the
  git guard, `brigade-status`, the board and the board demo all use it. With `busser: true`,
  execute runs the busser once at handoff to remove landed item worktrees and branches only.
  An item can run in its own station, and with `eventLog: true` execute appends one line per
  item or attempt change to the dish's `events.jsonl` and to `events.sink` when one is set. Unset, every path and prompt is the same as before.
- what (station profile files): station profiles are not folders any more. Each config location
  holds a base file and station files beside it: `config/config.json` and `config-<id>.json` in
  the plugin (the built-in defaults moved there, and `config-code.json` is empty), `~/.brigade/config-<id>.json`,
  `brigade.config-<id>.json` at the repo root, and `.brigade/config.local-<id>.json`, each with an
  optional `.md` guidance file. The plugin menu's station (`BRIGADE_USER_STATION`) ranks after the
  global file and before team. `brigade-config stations`, `station show`, `station guidance` and
  `resolve --origins` are new, and `resolve --json` adds `origins`, `station`, `valid` and
  `problems`. A plan item may name its own `station`, which must be defined somewhere, and any
  layer may set `events.sink`.
- what (typed config): `types/config.d.ts` is the config contract and
  `schemas/brigade-config.schema.json` is generated from it. `brigade-config doctor` checks every
  file and the whole resolved config against it, naming the source, key path and file, so a
  config with a wrong type or an unknown key that passed before now fails doctor.
  `BRIGADE_<PATH>` variables and `--set key=value` override single keys. Station asset paths
  resolve against the file that set them. Kinds may carry `enabled` and a `ladder`, and
  `events.sink` is a file or an argv command (personal sources only).
- what (plans and station checks): a plan may name its station with a top-level `station:` and
  each item may name a work-item `kind:`, both lowercase kebab-case and both optional, so
  existing plans validate unchanged. `brigade-config doctor` checks the resolved station profile
  as a whole (kinds, evidence, packet, handoff, resources, storage, review, knowledge,
  corrections, settings and overrides), `brigade-config profile-fields` lists the accepted
  fields, and `brigade-config get stationSettings.<id>.<name>` reads a station's own setting.
  `brigade-evidence` and `brigade-rehearse` take `--station <id>`: evidence is classified by the
  station's evidence kinds too, and rehearsal flags a station kind whose Verify cannot run.
  Contributors: regression pins now live in `test/regression.d/*.sh`, and the gate syntax-checks
  every node script under `scripts/` by glob.

Busser (cleanup role):

- what: a new `brigade-busser` script, `brigade:brigade-busser` agent and `/brigade:busser`
  command clean up after finished dishes: merged and clean item worktrees and branches the dish
  recorded, the dish folder's scratch, and the dish's own stale coordination lease. It is a dry
  run unless told to apply, never forces anything, and writes a `cleanup_report` the validator
  checks. New config keys: `models.busser` and `busser` (`warnScratchMb`, `keepScratchDays`,
  `diskBudgetGb`, `staleLeaseHours`). `brigade-status` hints at a sweep once finished dishes
  hold more scratch than `busser.warnScratchMb`. A dish can be marked abandoned with an
  `ABANDONED` file. The upgrade pass ends with a first busser sweep, a dry run the operator
  approves per dish (step 7 of the pass).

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
