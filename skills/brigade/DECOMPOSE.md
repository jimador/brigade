# Decompose — Phase 2

Read when: writing or revising PLAN.md, before the plan check, and whenever a retro or plan
check cites a rule id.

## Contents

- Write the plan
- Writing the packet text
- P — Verify every premise before it goes in a packet
- D — Shape the DAG
- The haiku bar
- Heavy flags
- Research dishes
- Resources and budgets
- Adversarial plan check
- The planning checkpoint
- Complete when

Rules are numbered so a retro, plan check, or analyst report cites `P3`/`D5`, not prose; each
ends with the evidence that earned it, which stops a plausible exception talking it away.

Each rule carries a tag after its id. A `(universal)` rule holds for every packet on every
station. A `(code)` rule holds for code packets only. A packet for another station is held to
the universal rules plus the rules its station adds: the station's `packet.rules` file numbers
them under its own `packet.rulePrefix` (for example `M1`, `M2`), and its `packet.sizeBar`
(`files`, `lines`) stands in for the haiku bar's code size limits. A station never renumbers
or removes a P or D rule. See `STATIONS.md`.

## Write the plan

Write `.brigade/dishes/<dish-slug>/PLAN.md` to the `plan` type in `SCHEMAS.md`: frontmatter
carries the ticket, intake decisions, and the machine-readable item list (slug, status,
depends_on, heavy, files); the body carries a `templates/work-packet.md` packet per item. A
groomed ticket's `## Proposed breakdown` is a **hint, not a contract**: check each piece
against the scout briefs and the rules below, keep what holds, split or merge what doesn't,
and note material deviations in `PLAN.md` so the ticket author can see why the shape changed.

Edit PLAN.md and packets only by exact-match edits that assert their old text occurs once, and
generate packet files from one source instead of editing them in place: a status update once
silently did nothing, and a script that opened files before reading them truncated four packets.

## Writing the packet text

Resolve the writing settings once, at decomposition: run `brigade-config writing --json`,
which prints `{ preset, presetFile, rules, checks }`.

- **A preset is on** (`preset` is not `none`): read `presetFile` once, write
  `writing: <preset>` in the PLAN.md frontmatter, and write every packet to it, following the
  rules the file gives for each part (under `ste-80`, S rules for steps and hazards and C rules
  for contracts and acceptance criteria). `brigade-validate` then warns on each miss of a check
  the preset turns on.
- **Team rules:** when `rules.packet` or `rules.plan` is not empty, apply those sentences to
  every packet or to the plan body.
- **The M rules bind every packet, preset or not:** plain Markdown, no XML-style tags, no
  tool named as a proper noun, no slash command, agent name or model name, and everything
  the cook needs inside the packet. The full list is the M section of `writing/ste-80.md`.

A packet that reads two ways gets built two ways: the cook builds one reading, the inspector
checks another, and the gap comes back as a FAIL.

## P — Verify every premise before it goes in a packet

Any contract a packet states as fact is read at source level before dispatch. An unanchored
scout claim is an inference to re-derive, not a fact to paste.

- **P1 (code) — Source-level reads.** Quote the real library signature, the precedent's real calls,
  the query builder's WHERE/label clause, or the primary doc, never one you only read *about*.
  When a consumed spec entry carries no shape, quote the producing handler or a captured live
  response, casing included. A mandated framework ordering or precedence (order annotations,
  before or after hints, advice order) cites the source line that proves it and states the order
  on both sides, an unannotated default included, or the packet's first step is a test that
  fails under the wrong order. Mocks written from a shapeless spec shipped a dead feature behind
  87 green tests, and two dishes blocked on an ordering the plan only reasoned about.
- **P2 (universal) — Dry-run every gate, and classify what it proves.** Run each distinct gate command
  and self-check grep on the base branch before dispatch, then classify them, because a green
  exit says nothing about scope on its own:
  ```bash
  "${CLAUDE_PLUGIN_ROOT}/scripts/brigade-evidence" classify --json <gate-cmd>...
  ```
  A `targeted` result proves one file or one package, not the repo, and a suite narrowed by
  `--filter`, `--project`, `-k`, or a path argument exits 0 exactly like the full suite, so
  record each gate's `scope` in the Verify block for the cook, the inspector, and Phase 6.
  Dry-run in a scratch worktree, copy every worktree-only gate flag `LEARNINGS.md` records into
  each packet's gate, and name a fallback for any packet file the gate's own skip rules (a size
  limit, ignore globs) pass over. When the base carries a commit that landed on a targeted gate
  only, run the full gate on base as wave 0. A linter's size limit skipped three of five edited
  sites while exiting 0, a recorded flag left out cost four runs, and a subset-gated hotfix hid a
  defect under three dependent items.
- **P3 (universal) — Exhaustiveness claims are re-derived.** "All call sites" comes from your own grep at
  packet-write time, never from a brief or review: grep the bare identifier case-insensitively
  and paste every hit with a keep or change ruling; the plan check runs its own search. Only a hit
  ruled change belongs to some item's files: the declaration site of what a packet extends, each
  reader of a changed format, each hit of a whole-tree Verify grep, and each test that pins what the
  item changes (an enumerated set it widens or narrows, an assertion it reverses), listed with the
  one edit allowed there. A hit ruled keep stays in the audit and needs no owner. Re-run the scans
  before each later wave, since landed items add readers.
  Every copied list so far has been short, a literal-case grep missed a lower-cased call site,
  and unowned hits, pins included, blocked three of four cooks in one dish.
- **P4 (universal) — Parity claims are checked against base.** Verify "matches today's behavior" against
  the base branch itself; sibling artifacts written alongside the change (docs, tests,
  comments) validate each other circularly and prove nothing. The oracle is the old code path at
  the commit the item was cut from, never a live deployed object, a sibling of the new code, or
  the same source re-queried with the same predicate: paste base input-to-output pairs as tests
  or freeze a reference from a pinned commit, with a non-vacuity check and a result for each
  branch of a multi-branch object (each arm of a union, each case the brief lists). A pinned live
  value carries its capture time and re-capture command. Sibling-checked, re-derived and
  one-branch references each passed while hiding defects, and a parity-with-live gate could never
  pass on a wave-2 base.
- **P5 (universal) — Coverage claims carry proof.** "Existing tests already cover X" cites the covering
  test's name and line, or the grep output that proves it — two sibling packets in one dish
  repeated the same unverified coverage claim that a one-line grep disproved.
- **P6 (code) — Propagation claims are read off the resolver.** "Existing records pick this up
  automatically" — data denormalized at write time never retro-updates; when it doesn't
  propagate, the item carries the backfill or seed-migration step rather than a hope.
- **P7 (code) — Grep for the existing receiver before adding a new one.** Before proposing a new
  listener, sync, trigger, or handler class, find what already receives that event and read
  its doc comment; if you still want one, the item note cites the existing handler as extended
  or bypassed, and why. An uncited new mechanism is an unfinished plan — one Planner drafted
  four duplicate mechanisms across two dishes on one branch, every one caught downstream.
- **P8 (universal) — A ticket's own test plan is copied, not paraphrased.** When the ticket has a
  `Validation`, `Test plan` or `Testing` section, copy each item word for word into `## Dish`
  under `### Ticket test plan` as one `- [ ] TP<k>. <the item>` line, numbered from 1 with a
  period after the id, never a colon (`SCHEMAS.md` § plan; `brigade-validate` rejects any other
  shape). Give each one to at
  least one packet's acceptance criteria, and never drop one or make it optional without the
  operator's words. On a markdown board, run `brigade-validate --ticket <ticket file> <PLAN.md>`;
  it fails when the counts differ. The author's test plan is what the human will check.
- **P9 (code): A copied rule carries its source's guards.** When an item reuses a rule another
  code path implements, or a UI states what a server computes, import the source's predicate;
  failing that, list each guard the source applies (filters, partitions, window bounds, the data
  it reads) as a numbered failing-first test the plan check maps to the source's file and line.
  Three of four late defects in one dish were guards the reference already had, and a client
  copy of a server rule took six fix packets.
- **P10 (code): An excluded path is proven unreachable.** For each path a brief names that the
  plan leaves out, PLAN.md carries one line: the request, each backend it can take (the real
  store, mock or demo repositories, re-validating adapters) and the trace or probe output showing
  it cannot reach the path; with no line, the path goes into a packet. Two excluded paths reached
  through a demo backend came back as red-team rework.
- **P11 (universal): A performance premise carries a measurement.** A plan that fixes a
  performance-relevant runtime setting (a compiler tier, a collector, a heap or pool size) states
  a measured before and after on the product's own hot path; a flag pinned to save 1.18x memory
  ran the hot path 6.9x slower and took five rework steps to undo.
- **P12 (universal): Every operator ruling is a required test.** When the operator decides a
  design question during the dish (a checkpoint answer, a contract decision, a reply such as
  "archived records are never re-sent"), add it at once to `## Dish` under
  `### Operator rulings` as `- [ ] OR<k>. <the ruling, in the operator's words>`, numbered from 1
  (`SCHEMAS.md` § plan). At least one packet's acceptance criteria names the id and a test that
  fails when the ruling is broken; a ruling no test can show names the command or trace that
  proves it. A reversed ruling is reworded in place, and its test changes in the same edit.
  Every inspector, the acceptance pass and the red team get the list. A dish shipped code that
  did what the operator had ruled out, past every item review, and only the red team caught it.

## D — Shape the DAG

- **D1 (universal) — Disjointness is the spine.** Two items in one wave must not touch the same files,
  docs included; genuine overlap gets a dependency edge, not parallel dispatch. A later merge
  conflict means the decomposition was wrong: note it in `LEARNINGS.md`, sequence next time.
  Disjoint files are not disjoint behavior: never drop a declared edge for file-disjointness; an
  item that changes a signature or load-time rule a sibling's new code or tests use gets an edge
  to it, or both items' tests run on the combined tree before the wave closes; and a docs,
  command or upgrade-note item depends on every item that builds a script, flag or step it
  names. Thirteen end-to-end tests failed on a combined tree after both items passed alone, and
  docs written before their code took three attempts and two FAILs.
- **D2 (universal) — A rewrite invalidates a verdict.** Any rewrite of a file that already carries an
  inspector PASS needs a re-verdict covering the new content before merge.
- **D3 (code) — Shared contracts own their blast radius.** An item that edits a shared type, schema,
  or interface names every consumer that must compile against it in its scope, and goes first
  in the DAG so dependents branch from the merged contract. A contract item (`contract: true`)
  owns: the interface; a doc comment naming the decision it hides and the use cases it serves;
  the contract suite every implementation must pass; one thin end-to-end path through the
  interface; the decision record. Implementation items depend on it, run the suite in Verify,
  and never list its files; `brigade-scope` flags a contract-owned path in an implementation
  diff. Changing a merged contract is a new contract item, never an edit from an
  implementation item (D8).
- **D4 (code) — Ownership runs the whole call chain.** An item adding a leaf API, callback, or flag
  names each hop the real consumer walks (leaf → panel → section → host; producer → resolver →
  policy) and verifies at the consumer end, not the producer — "the mechanism exists" is not
  "callers traverse it", so a scout question covers invocation topology (who mounts this, how
  the tests mount it) whenever behavior routes through a central handler, middleware, or DI.
- **D5 (code) — The producing item creates the shared facade.** A shared facade or re-export that
  ≥ 2 sibling items import is in the producing item's own files list, never left for the
  first downstream cook to discover missing.
- **D6 (code) — Cross-dish shared artifacts get a tracked bridge.** When another in-flight dish also
  compiles against a shared artifact, widen it behind a temporary backward-compatible
  overload so their branches keep building, and record removing that scaffolding as an
  explicit cleanup item in PLAN.md: an untracked bridge becomes permanent API. When the two
  branches will merge, build their union in a scratch worktree after each branch's first rework
  wave and run the full gate there; a union-only failure becomes an item with an owning branch.
  Four defects lived only in the union, past 28 green per-branch gates.
- **D7 (universal) — A wave-boundary gate is pasted into a packet.** A gate the plan schedules at a wave
  boundary goes verbatim into the Verify block of the packet that closes that wave; a gate
  that lives only in plan prose is a gate nobody runs — a promised post-wave production build
  never ran, and a blocking prerender regression survived every per-item gate.
- **D8 (universal) — Plan one level at a time.** `level: contracts` in the PLAN.md frontmatter means only
  contract items carry packets; `level: implementation` (the default when absent) opens after
  every contract item is merged. A packet for a non-contract item that depends on an unmerged
  contract is a plan defect. A question that would not change a contract goes in `## Parked`
  (`id | question | reopens at | raised`) with its reopen gate; a question that would change it
  is decided now, or put to the operator as one decision-ready question, before the contract
  merges. Parking holds when the operator asks for the detail early. A merged contract that
  must change once `level: implementation` is open is a new contract item: set `level:
  contracts` back for it, take the contracts checkpoint, and reopen `implementation` after it
  merges.
- **D9 (code) — Depth stop.** Stop planning below the contract: no packets for adapter internals,
  key schemes, scripts or timers until their contract merges. Sync versus async, error
  shapes, and ownership of state are contract questions, not detail.
- **D10 (code) — Two real use cases or no abstraction yet.** Add an interface, port, or plugin seam
  only when at least two real use cases need it this dish. One use case gets the direct
  implementation, and the plan records that the general interface waits for the second; when
  the operator asked for the abstraction, say so and ask before building it.
- **D11 (universal) — Line limits are a backstop.** The haiku bar's size limits catch a packet that grew
  too big; they never choose where a seam goes. Cut along the contract first, then check size.
- **D12 (code) — Design-review matches go to the operator.** Run `brigade-risk --files <item
  files>` per item and read `design_review` and `design_matches`, over every contract item's
  files, or over every item's files when the dish has no contract item. A match (public
  contract, persisted data, security boundary) is shown to the operator at the dish's
  checkpoint with the item named; it never changes `escalate` or the heavy flag.
- **D13 (universal) — A chain on one file is one slice.** When 3 or more items must edit the same file in
  sequence, make them one heavy item under the haiku bar's file cap, or split the file so each
  item owns one. A five-item chain on one shared schema file in one dish deadlocked the scope
  check and serialized the whole contract level.
- **D14 (code): Shared values and promises have an owning row.** When two or more items write
  or read one key, marker, terminal state or config value, or one item promises to keep a set a
  sibling caps or filters, `## Dish` carries a `### Shared keys` table: one row per value, every
  writer and reader, a real sample per writer, what each producer does on each terminal state,
  and the promise pasted into the capping packet with a test at the smallest size. Every row
  and `## Dish` ruling names its owner. At `level: implementation`, and for a contract item cooked
  in the current wave at either level, the owner is a packet and its acceptance line. Only a row or
  ruling that a later implementation item will own, which D8 gives no packet yet at
  `level: contracts`, may name that item's id as a provisional owner; its packet and acceptance
  line are due when `level: implementation` opens. The plan check traces each row and ruling; an
  orphan is Blocking, meaning a row or ruling with no owner, or one whose owner has to be a packet
  line (at `level: implementation`, or a contract item cooked in the current wave) and has none.
  Sixteen items passed review alone while two writers keyed one session two ways, and a cap dropped
  the one ticket a sibling promised to keep.
- **D15 (code): Size PR layers before dispatch.** Forecast each item's changed lines with its
  tests, sum them per PR or stack layer, and split any over the repo's PR size limit into stacked
  layers along contract seams before the first cook. Each layer leaves main coherent if the stack
  merged only up to it, so items that keep one feature consistent share a layer as separate
  commits; with Graphite platform mode on, which opens one PR per item, such a group is one
  item instead; re-forecast after each fix round and open a new layer rather than overfill
  one. One
  unforecast PR reached 3,589 lines, and one-item-per-layer stacks shipped mismatched layers.

## The haiku bar

Whatever model cooks it, a first-attempt packet clears all of this or is **split further** (D11:
these limits are a backstop, not where the seams go):

- (universal) Touches **1–3 named files** (plus its own new test file). Field data across
  455 dishes: first-attempt PASS falls from 74% at 0–1 files to 58% at 11+, and rework rises from
  21% to 39%.
- (code) **About 150 changed lines is a splitting heuristic, not a limit.** That is roughly what a
  cheap cook lands in one attempt. A bigger item is fine when it is still one behavior inside
  the file cap and is flagged `heavy: true`; split it when it spans behaviors. The file cap is
  the hard bar because size by files, not lines, predicts rework: in 0.29.0 four of seven items
  ran 1.6 to 3.2x over 150 lines and passed with zero findings.
- (universal) **One behavior** — describable in one sentence without "and".
- (universal) **Zero exploration required** — every contract, snippet, and convention the Cook needs is
  *in the packet*; a hedge like "look around for…" means unfinished research or splitting.
- (universal) **Mechanically verifiable** — the packet names the exact command(s) that prove it done, and
  count-style checks assert the **delta against base** (new occurrences, changed lines),
  never an absolute count of a term the base file already contains.

## Heavy flags

An item that is irreducible and still hard is marked `heavy: true` in the plan and dispatches
to the heavy Cook from the start, at any tier. Hard means one of:

- Cross-cutting, concurrency, security, data correctness, or subtle contracts.
- **A proven cheap-model failure class:** comparisons across two serialization/hash domains;
  soundness or under-approximation proofs; verbatim external signatures or citations; literal
  placeholder text; byte-faithful extraction or mirroring; exact alignment.
- **A named-but-self-enforced hazard** — a packet that names a data-structure alignment,
  ordering, drop-semantics, input-validation, quoting or escaping hazard for the cook to hold in
  mind, with no gate enforcing it mechanically; cheap cooks went 0/4 on the first three and 0/4
  on input hazards (heavy 1/1), and same-model retries fixed nothing.
- **An exact-message assertion** — a test packet asserting an exact error or output string;
  haiku fabricates or case-swaps it rather than report the mismatch; a prose ban has not held.
- **A station kind's own triggers.** A station kind with `heavy: true` starts every item of
  that kind on the heavy rung. A kind that lists `triggers` names what makes its own work hard;
  when an item matches any of its kind's `triggers`, set `heavy: true`. The code triggers above
  still apply to code items. See `TIERS.md` § Station floors and triggers.
- Verbatim insertion at an exact quoted anchor is **not** hard — cheap cooks paste at anchors
  cleanly (first-attempt clean where reformatting went 0/4), so leave those `heavy: false`.

**Mechanical risk check.** At packet-write time run
`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-risk" --json --files <item's files>` over every item's
files list; the table lives in `policies/risk-escalation.md`. An `escalate: true` result
forces `heavy: true` in the item's frontmatter entry **as a plain value** — never an inline
`#` comment in the flow mapping, or `brigade-validate`'s manual parser breaks — and records
the matching categories in the packet header line (`**heavy:** true — table: auth`).

Table flags are add-only: judgment may add heavy flags, never remove one the table set. Apply a
plan-check call to flag an item heavy or split it before dispatch, at every tier: twice a
flagged item ran light and drew the dish's only FAIL or finding. Over ~1 in 5 heavy (judgment
flags only; table flags exempt; computed, as 1/4 = 25%, never eyeballed) means the
decomposition is too coarse.

## Research dishes

Give every item a research depth at plan time; it picks the researcher's model and report
budget regardless of tier: `light` (haiku, ≤ 150 lines, repo-first), `medium` (sonnet,
≤ 250 lines, one candidate/area with web sourcing), `heavy` (opus, ≤ 400 lines,
decision-grade surveys and rubric scoring). Dispatch in waves like cooks (≤ 4 at a
time; a rubric-producing item goes in a wave before the siblings that score against it)
and write the synthesis yourself to these rules:

- A build-vs-buy or tool-choice rubric carries a weighted **governance/longevity** criterion
  (maintenance activity, bus factor, single-vendor rot risk) alongside the technical-fit
  axes, or a well-executed custom build scores as a ceiling the rubric can't discount.
- Convergence between researchers is independent validation only when the reports did not
  share the inputs that explain it — same rubric, grounding briefs, or source docs; say what
  they shared and call material overlap "consistent with shared grounding", not confirmation.
- A rubric's worked example scores a synthetic candidate, never one a later item will score, and
  every scoring item re-derives its own facts: a published calibration score anchored a sibling
  24 points high until it re-derived the candidate.
- A synthesis built on executed runs tags each claim measured (with the run or file),
  source-read (with file and line), inferred or untested, and states each headline number with
  the conditions that produced it; one without the tags failed review on an unconditioned
  headline and source reads stated as measurements.

## Resources and budgets

Field shapes and validator rules: `SCHEMAS.md` § plan, "Resources, outputs, recipes and budgets".

- Declare on each item the resources it uses (`resources: [{ name, amount }]`) and the outputs
  it creates (`outputs`, repo-relative patterns).
- Put every budget the dish spends (GPU hours, disk, dollars) in the plan's `budgets`, each with
  a `limit` and a `unit`. A plan budget is the dish's own and is leased per dish; a station
  resource (config `resources`) is shared across dishes. Every item resource names one or the
  other, or `brigade-validate` fails the plan.
- Pin every recipe an item runs with `recipe_sha256`, the sha256 of the file's bytes. The hash is
  what the operator approves; a changed recipe fails validation until you re-pin it and
  re-confirm.
- List disposable caches as repo-relative folders only. Never an absolute path, a `~` path or a
  `..` segment: the fleet deletes these freely.
- Write a `## Budgets` body section, a table `name | limit | unit | items` (the items that draw
  on each budget). The plan summary at the planning checkpoint shows it.
- Budgets, recipes and disposable caches are approved with the plan at the planning checkpoint,
  never mid-dish.
- When a budget runs out, execute stops only the items that draw on it and the dish carries on.
  Nobody is asked mid-dish.

## Adversarial plan check

Policy is set by the tier (`TIERS.md`: ★★★ always; ★★ when the dish has ≥ 6 items, touches a
shared contract, or burned you last time; ★ never — self-check against the haiku bar). When
it runs, before showing the user the plan, dispatch `brigade-inspector` in **plan check
mode**: blind to your plan, it sketches its own decomposition from the ticket + scout briefs
(to break groupthink), then reads `PLAN.md` and writes a comparison — coverage differences,
which version is stronger at each divergence and why, and concrete merge recommendations.

It **executes** rather than reads the packet's pasted Verify commands and premise-probes
against the real tree — every executing plan check so far caught a defect a reading pass
would have shipped, from an invalid-JSON repro payload to a Verify command dying on shell
shims. What the check resolves rather than reports:

- When siblings assert the same runtime string or output, or embed a scout-brief payload, the
  check runs that case **once** and pastes the captured output into each such packet — never
  re-derived or analogized; an analogized deny message burned a full escalation ladder.
- When it raises a blocking contradiction between a sourced scout claim and an assumption
  your plan overrides, and the assumption is cheap to test, the resolution is a **live probe
  run before dispatch** — never an unsourced assertion from either side.
- When another active dish shares this delivery branch, paste that dish's item file lists
  into the plan-check packet with an explicit overlap instruction — a file both plans touch
  is a blocking coordination point, not something commit ordering can be trusted to sort out.
- When a packet pastes a regex, glob or parser rule as the implementation, the check probes
  the pattern itself with hostile inputs (operators, quoting, prefixes, unspaced forms), not
  only the packet's fixture; a guard regex passed the check and fell to an unspaced operator.

Before anything else the check runs
`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-rehearse" <PLAN.md>` and pastes its output: it runs
the validator, a premise check of every packet's file list against the base branch, each
packet's `premise:` lines on the base branch, contract ownership, overlap between independent
items, chains of 3+ items on one file, and the risk table. It flags Verify lines that cannot run
on the base, and warns when a file under `test/regression.sh`, `test/scripts` or `test/board`
(this plugin's own test layout) mentions a file an item edits but does not list; it searches no
other test folder, so elsewhere the P3 grep is the pin check. Every finding it prints needs a
disposition row like any plan-check finding.

**Premise lines.** A packet that depends on a fact about the tree (a file says X, a script reads
key Y) states it as a runnable check under its header lines:
``- **premise:** `<command>` ``, exiting 0 when the fact holds. A premise that fails on base is a
packet defect: fix the packet, never dispatch it and hope the cook notices.

**Anything added after the check is unchecked.** Text folded into a packet after the check ran
(a fix from a finding, a reviewer's replacement assertion, a new fixture or gate expression) and
every item added later (a rework, an escape fix, an acceptance finding) get `brigade-rehearse`
again and a short check before dispatch: run the new text against the built change and paste
its output, check the file list against the anchors and test seams it needs, and confirm each
demanded red run can happen. In three dishes rework traced to text folded in after the last
check, and the one BLOCKED item of a dish was among the four no check had seen.

You fold in what's right. You own the plan; the check is information, not instruction. But
every finding gets a written ruling: add a `## Plan-check dispositions` row (`SCHEMAS.md`
§ plan) for each plan-check id and each scout brief `## Risks` bullet, ruled `fixed`, `pinned`
by a named test, or `accepted` with a reason. `brigade-validate` refuses the plan until every
plan-check id has one. Four dishes running dropped a finding the check had already named, and
each came back as a rework round. A bad
decomposition costs far more than one sonnet pass, and the tier already priced that trade.

## The planning checkpoint

One checkpoint per planning level, not one per dish. At `level: contracts`, show the operator the
contract items (interfaces, the questions decided, the `## Parked` table, design-review matches
per D12) and get one confirmation before creating branches. When the contracts have merged,
set `level: implementation`, write the implementation packets, and take one more confirmation
(item titles, DAG edges, wave layout, heavy flags, plan check verdict if any). A dish with no
contract item has one level and one checkpoint. The plan summary lists the plan's budgets,
recipes (path and hash) and disposable caches when it has any. Each answer the operator gives
at a checkpoint becomes an `OR<k>` line and an owning acceptance line (P12) before the next
packet is written.

For a visual deliverable, get a mock approved before decomposing: real size, beside today's
render, sizes in numbers; hold any item whose look waits on the operator's pending answer. Two
dishes built, showed and replaced frames and sprite sizes that had passed every written criterion.

When the station scores outputs against a quality bar, write the bar (`quality_bar` in
`SCHEMAS.md`) before the plan is approved, and record its path and hash in the plan's `bar` and
`bar_sha256`. A bar change after approval is a plan change: bump its `version`, record the new
hash, and take the confirmation again.

## Complete when

PLAN.md validates (`brigade-validate`), every packet clears the bar above, the plan check
(when the tier runs one) is folded in with a disposition row per finding, and the operator has
confirmed the plan at the current level's checkpoint. Phase 2 completes per level: at
`level: contracts` that confirmation completes Phase 2 for that pass, and after the contract wave
the Planner re-enters Phase 2 for the implementation level. Release the dish lease before yielding
for a confirmation. Only after the last level's wave, never re-plan or re-confirm: the next stop is
handoff, and `EXECUTE.md` names the only conditions that interrupt it.
