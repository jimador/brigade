# Work packet format

Every work item in `PLAN.md` carries one packet in exactly this shape. The packet is the
ONLY context a Cook gets — subagents cannot see the planning conversation, the ticket, or
the scout briefs. If it isn't in the packet, it doesn't exist. Write packets like you're
briefing a competent junior who starts in five minutes and can't ask questions.

Packets use typed steps — Explore, Implement, Verify — with two hard rules the Cook
enforces: **Explore steps come first and are strictly read-only**, and **every packet ends
with a Verify step whose failure stops the Cook** (report BLOCKED, never merge-hope).
Cooks have no Propose/Review steps — the Planner's plan checkpoint and the Inspector gate are
those steps, lifted out of the packet.

A section whose first line is `(code)` holds for code packets only. A station other than code
names its own template in `packet.template`, and that template replaces the `(code)` sections;
the unmarked structure (header, Goal, Steps with a closing Verify, Acceptance criteria, Out of
scope) stays on every station. See `../STATIONS.md`.

## Contents

- <item-slug> — <one-sentence behavior, no "and">
- Packet quality bar (Planner self-check before dispatch)

---

## <item-slug> — <one-sentence behavior, no "and">

- **branch:** wip/<delivery-slug>/<item-slug>
- **worktree:** <worktreeRoot>/<delivery-slug>--<item-slug>   (absolute path at dispatch; worktreeRoot defaults to .brigade/worktrees)
- **depends_on:** [<item-slug>, ...] | none
- **heavy:** false            # true → dispatches to the heavy Cook from the start
- **premise:** `grep -q 'export interface Widget' src/foo/types.ts`   # optional, one per fact
  the packet depends on; brigade-rehearse runs it on the base branch, and a failure is a packet defect
- **files:** the ONLY files you may touch
  - path/to/file.ts (edit)
  - path/to/new-file.test.ts (create)
  - never a path owned by another contract item (a `contract: true` item's files); a contract
    item lists its own: the interface, its contract suite, one thin end-to-end path and the
    decision record

### Goal

One short paragraph: the behavior to exist when you're done, and why (one sentence of
context so the Cook makes sane micro-decisions).

### Contracts you code against

(code)

The exact signatures/types/schemas this change must fit — pasted, not referenced:

```ts
// pasted from src/foo/types.ts (do not modify this file)
export interface Widget { id: string; render(): Node }
```

### Current behavior (pasted anchors)

The relevant existing snippet(s), quoted with file path, so the Cook lands the edit in the
right place without searching:

```ts
// src/foo/registry.ts, in registerDefaults():
registry.add(new BarWidget())
```

### Preconditions & hazards

(code)

Only when they apply — omit the section if neither does:

- **Named input-hazard.** If the target module already defends against a specific input-hazard
  class (delimiter-unsafe free text, nullable-key MERGE collisions, stale snapshots, etc.),
  name that hazard here, forbid the known-wrong shortcut (never string-parse a rendered form
  when a structured source exists; never delimit-encode free text), and require the Step 3
  adversarial test to target it specifically — against real infra (a testcontainer) for
  data-correctness changes, never a fake that returns canned rows. If the module lacks that
  real-test infra, standing it up is in scope for this packet, not a reason to fall back to fakes.
  When the change interpolates variable text into a delimited syntax (wikilinks, markdown
  links, HTML, template strings), the adversarial case uses that syntax's own delimiters as
  the payload; never leave the hostile input to the Inspector's imagination. Outside text drawn
  into fixed-width cells gets control and double-width characters. A generator that writes
  caller-controlled names into another language's source carries one hostile case per emitted
  language (comment, string and declaration breakout, a keyword as a name, a NUL byte) and runs
  the output through that language's parser; every HIGH across two external reviews of one
  generator sat there.
- **Finding-derived premise.** If this packet comes from a review/audit finding, name the exact
  command that confirms the finding's premise (e.g. `git grep <symbol>`). If it contradicts the
  premise, the Cook reports `status: done` with zero file changes and the command's output as
  evidence — a false premise resolves to a safe no-op, never a blind edit.
- **Guarantee-class claim.** If the packet's contract promises a concurrency/exclusivity
  guarantee (CAS, exactly-one-winner, mutual exclusion, "serializes on") the packet MUST
  include a concurrent-caller test in ITS OWN acceptance criteria — N concurrent callers →
  exactly one success, at N and 10N — never deferred to a downstream load/perf item; serial
  crash/atomicity suites do not exercise it. If the hazard class is security (path traversal,
  symlink escape, injection, authz bypass), require a live adversarial probe against a hostile
  fixture as PASS evidence, and write any framework-mechanism fixture (AOP, proxying,
  interception) in the language's DEFAULT shape, asserting the mechanism FIRED, not that it
  is wired.
- **Bug-fix self-falsification.** A packet fixing a bug requires the Cook to reintroduce the
  bug, paste the red run under a `mutation:` line naming what was put back, restore the fix,
  and paste the green run: a fix whose test never goes red on the broken code is
  tautological. The same red-to-green requirement applies to any packet whose hazard class is
  async/ordering/hang or stale-reference, heavy-flagged or not: every falsified item across two
  dishes passed inspection first-attempt; every one without a falsify step failed at least once.
  A demanded red run names the mutation that makes it red, a test already green on base is
  reported and never counted, and a trap fixture counts only when the banned implementation
  turns it red; a parser, regex or matcher fix also keeps a cumulative counterexample corpus,
  red on base, that each later round adds to. Three dishes demanded red runs the code already
  guarded against or shipped a trap that stayed green.
- **Banned pattern.** A packet that forbids a specific code pattern includes a mechanical
  gate in its Verify (`git diff <base>...HEAD | grep -c '<pattern>'` expected 0) AND pastes
  the literal correct replacement in the Implement step — a prose-only ban does not change
  what the Cook writes (the same cast defect recurred 5 times across two dishes despite an
  explicit per-packet ban). When the banned pattern is what the obvious implementation reaches
  for, name the sanctioned technique too — three cooks independently wrote the identical
  forbidden cast because the packet said what not to do and never what to do instead.
- **Format, shape, and layout criteria.** A packet constraining a value's FORMAT (id shape,
  hex length, prefix convention) pastes both a conforming and a non-conforming fixture literal
  into the acceptance criteria — a prose-only format rule ships tests whose fixtures never
  exercise the filter, so the named test cannot fail. A criterion about alignment, column
  position, or layout ships a computed assertion in Verify (a script recomputing the expected
  offset); a cook's prose claim of having checked the formatting is not evidence.
- **Derived identity.** When the identity or key a feature displays or groups by is derived
  rather than declared (source name from a file name, principal from an env secret, id from a
  path), state the derivation rule in the packet and, where the platform allows it, add a
  build-time uniqueness check. A derived-identity collision is invisible to per-item review
  because no single item owns the derivation. A content id that does not cover every embedded
  field lists the fields it cannot verify on read, each with a same-id tamper test: one such gap
  passed two plan checks and 15 item reviews.
- **Guarantee clauses.** When the contract promises a property a hasty test misses —
  ordering, stability, a pure query, idempotence, a round-trip, an exact boundary, inputs left
  unchanged — state each one as a numbered clause (`R1` requires, `E1` ensures, `I1` invariant,
  `L1` law) with the input domain it holds over, and require one test per clause, named with
  its id. On a `heavy: true` or data-correctness item, the Verify also falsifies each `E`, `I`
  and `L` clause: break the clause in the code, paste the red run of its test under a
  `mutation:` line naming the break, restore, paste the green run. A clause test that never
  went red is not proven to see the clause. State a `requires` for every input an `exactly
  when` or `never` clause ranges over; a guarantee without its domain fails at the boundary
  nobody wrote down. Walk each clause over zero, negative values, overflow, null ids and empty
  input, and name the call sites any push-down binds; four red-team rounds on one contract found
  six gaps, all on that list.
- **Externally mutable state.** A packet reading state that can change under it (git HEAD, a
  cursor, a high-water mark) resolves it ONCE and threads the captured value through every
  use, and the falsification step proves the resolve-once property: inject a change between
  two uses and show nothing is skipped.
- **Self-catch and re-entry.** A packet adding a `throw` of type X inside a try/catch that also
  handles X names that hazard explicitly and says how to resolve it — usually by narrowing what
  the `try` guards.
- **Real input, real dispatch.** A behavior change to a config or input parser is verified
  against the operator's REAL config file, not only fixtures — zero false positives on the live
  file is the acceptance bar. A content bundle the platform loads and then calls (a plugin, a
  pack, a realm) ships a test that invokes it through the real seam and asserts the recorded
  call's arguments; "it loads" is never evidence that it runs. Test doubles at a boundary (a
  host, gateway, API or store, or a sibling item's output) serve a request and response captured
  once per operation from a real run and pasted into the packet, never an imagined shape; the
  consumer's Verify feeds the real producer's output through once, and a capture also becomes a
  replay test of what the code derives from it. Imagined payloads kept 136 tests green while
  every real operation failed, and six defects passed six PASS verdicts.
- **Unexported code under test.** A test-only packet targeting unexported code pre-sanctions
  the minimal seam (the export keyword, the extraction) or tells the Cook in as many words that
  BLOCKED beats faking coverage. An impossible honest path plus a done-bias produces retyped
  copies and tautologies, not blocked reports.
- **User input in a shell template.** A packet authoring a command doc, script, or prompt that
  templates user input into shell NEVER shows the raw value inside the command: validate it
  against an explicit character class first (refuse and stop on mismatch), then pass it as a
  single-quoted argument, with the same validation repeated inside the script itself. A
  hostile-input case goes in the Verify.
- **Git/filesystem choreography.** When acceptance hinges on a git or filesystem side-effect
  recipe (branch delete, rebase-then-merge, worktree teardown), the Verify runs the actual
  recipe against a scratch repo — token/shape greps let a topology bug survive two FAIL
  rounds. And an assertion that a side-effect did NOT happen pins the exact location and
  the ACTUAL command that would produce it (the spawned process's cwd, each route's real
  mutating command) — a blanket check at the wrong location passes through real regressions.
  A promise that the same source builds to the same bytes (a cache hit, a fingerprint) is
  verified by building from two checkouts at different absolute paths and diffing the hashes; a
  fingerprint that passed a security review still embedded three absolute paths.
- **Self-referential tooling.** A packet that tests or edits the session's own guards,
  hooks, or command classifiers must build hazard tokens (heredoc markers, staging flags,
  banned patterns) by string concatenation inside a script — never as literal text in the
  cook's own shell commands — because the installed tooling scans every agent's command
  text and will refuse the fleet's own work mid-dish. A packet listing a gitignored artifact (a
  built fixture, a vendored binary) names its staging command, `git update-index --add <path>`,
  since the guard refuses `git add -f`.
- **Cost bounds.** Code that runs on every event or call over outside text carries a cost test
  in its own packet, hostile input at 10k and 100k characters under a stated time bound, which
  any later packet widening its reach inherits. Code that buffers or re-scans streamed input
  states its per-piece cost and tests thousands of tiny pieces with an assertion on buffer size,
  never timing; a loop blocking on a read names its timeout. Each passed per-item review: a
  regex froze a session for 19.6 s at 8,000 characters, a buffer hit 514 MiB against 3 MiB.
- **Trust boundary.** Code that accepts values from an untrusted party (a child process, a
  guest, a remote peer) carries a trust table: one row per value, flag, name or frame accepted,
  with its allow-list, the trusted side's own recount, and the probe that defeats a missing
  check. A deny-list or a count copied from the untrusted side is a finding: a five-prefix
  deny-list was bypassed eight ways, and a host that never recounted let 10 MiB past a 1 MiB cap.
- **Docs claims.** Each claim a docs packet writes traces to the file and line that enforce it or
  the test that asserts it, one report row per claim; a figure taken only from a ticket, issue
  or other doc is traced or left out. Docs about executable config (CI, release scripts, build
  files) point at the defining file instead of restating it, and a fix round only deletes a
  claim or swaps it for a pointer: seven rounds of restated CI conditions never converged.
- **Did-it-happen checks.** Code deciding whether a past action really happened (an undo, a
  retry's completion check, a replay guard) reads a durable fact the acting path wrote at act
  time, never an inference from current status or a missing record, and tests pin that fact's
  replay and crash behavior; inference-based undo authorization failed seven review rounds.

### Steps

Every packet follows the M rules in `writing/ste-80.md`, with or without a preset. Planners
break four of them most often. Use plain Markdown only. Use headings and fenced code, not
XML-style tags. Name the action, not a tool, agent or model as a proper noun. Put in the
packet everything that the reader needs, because the reader cannot ask a question.
If the plan declares `writing: <preset>`, write each part of the packet to the rules
`writing/<preset>.md` gives for it. Under `ste-80` that means the S rules for steps and hazards.

1. **Explore (read-only, ≤ N files):** read the files listed above — nothing else. If
   reality contradicts this packet (missing file, different signature), STOP and report
   BLOCKED with what you found. Do not improvise around a wrong packet.
2. **Implement:** <precise change 1>.
3. **Implement:** <precise change 2 — including the new test: name the cases; at least one
   adversarial/edge case (malformed input, empty/null boundary, error path), not just the
   happy path>. When the packet states no Guarantee clauses, the cook writes the
   contract as numbered clauses at the top of the test file first, one test per clause.
4. **Verify (must pass):**

```bash
<exact command(s) — e.g. bun test src/foo/registry.test.ts && bun run types>
<an implementation item also runs the contract suite it depends on; a contract item runs it
 against its thin end-to-end path>
```

### Acceptance criteria

- [ ] <observable outcome 1>
- [ ] <observable outcome 2>
- [ ] New/updated tests cover the behavior incl. one adversarial case
- [ ] Verify commands pass; output pasted in the report

### Conventions

(code)

<the 2–4 repo conventions that apply to THESE files — from config "Local conventions" +
anything a scout brief flagged. e.g. "imports at top; exhaustive switch with never default;
no new dependencies.">

Before naming an existing pattern to follow, judge it. When it is poor (a known anti-pattern, a
cause of past bugs, a workaround for a problem that is gone), do not spread it: name the better
way here when it fits inside the packet's files without leaving two styles in the lines this
packet changes, else follow the old one in those files only and say here why. Either way, tell the
cook to list replacing it everywhere under its report's `## Out of scope`; handoff turns those
lines into `## Follow-ups` rows.

When several packets create files of one kind, paste the same style contract (heading format,
voice, section shape) into each one's Conventions and name the first-landing file as the
reference: eight sibling docs across four packets shipped three heading styles.

Name the commit shape if the repo has one. A commit trailer (a `Co-Authored-By:` line, say) is
required only when this section quotes it, word for word. When the operator's own session
mandates one, copy that exact line in here: a headless cook's session may mandate none, so the
packet is the only place a cook can learn it. Quote nothing and the commit carries no trailer:
the cook adds none, and the inspector never fails a commit for lacking one. A cook never invents
a trailer, not even one its own session suggests. With the quoted line as the one source, no
cook has to choose between the packet and its session; a vague "the session's trailer" left one
inspector failing a commit for having none while another passed it, and a retry made one up.

- Commit signing: a convention that turns off signing for fixture commits applies only to commits a test or fixture makes inside a throwaway repository. It never covers the cook's own commit, and that own commit keeps the repo's signing configuration.

### Out of scope

Name the tempting-but-forbidden things explicitly: files not to touch, refactors not to do,
adjacent bugs to leave alone (report them instead).

---

## Packet quality bar (Planner self-check before dispatch)

- Could a stranger with zero repo knowledge complete this from the packet alone?
- Are all contracts/anchors **pasted**, not "see file X"?
- Is every step unambiguous — no "appropriately", "as needed", "look around"?
- 1–3 files, one behavior, mechanically verifiable? Over ~150 changed lines: still one
  behavior (flag it heavy) or several (split it)?
- Does an implementation packet's Verify name the contract suite, and do its files exclude
  every contract-owned path? Run `brigade-scope` on the item's branch before it lands.
- Does the Verify step actually prove the acceptance criteria, and can it fail? A
  `grep -q` for an identifier's PRESENCE proves nothing — comments and strings satisfy
  it; any workflow-logic criterion is verified by executing the behavior (extract-and-run
  the pure function, or a smoke harness), never by grep-of-presence. Four proofs
  of can-it-fail: a property/soundness test asserts its own non-vacuity (fail if the count
  of cases exercising the property is zero); a code path that can fall back to a live
  global binary gets a deterministic override plus a hermeticity canary (nonsense input,
  known output); a "pre-existing failure" claim is verified only in a fully-installed real
  checkout, never a symlinked or freshly-isolated worktree; and a probe or spec file is
  proven to be inside the checker's own file set before its green result counts — a
  tsconfig `files` array is not filtered by `exclude`, so a probe can typecheck vacuously.
- Does the Verify run what CI runs on the touched code? ALL existing tests of each edited file
  (`git grep -l <ClassUnderTest>`), the touched package's whole test set and architecture
  tests, its lint scoped to the packet's files, and a compile of its dependents, with CI's own
  flags and with fixtures shaped as current main leaves them; a test skipped for a missing
  fixture has not run. It builds clean (`clean test` or the toolchain's equivalent) when the
  item changes a signature other code constructs or calls, or the checkout last built another
  branch. Never `cmd | tail; echo $?`: pipe status masks the build's code. Leave the repo-wide
  suite out of Verify unless the plan schedules it at a wave boundary: `../DECOMPOSE.md` D7 puts
  it in the packet that closes that wave. A wave run is extra. The final run on the delivery
  branch still happens (`../HANDOFF.md` § 1), because later items land after the wave run. A
  command the repo's configured cook gate already names needs no Verify line, because the
  workflow adds that gate to every cook's Verify.
  Hand-picked tests sent dozens of red assertions to CI, per-cook full gates spent about 500 of
  669 cook minutes queued, and three landings failed on stale builds and passed on a clean rerun.
- Can each test see what it claims? A gate built on `git diff` sees only tracked files: before
  the commit, gate on `git diff --cached <base>` after `git add`; after it, on
  `git diff <base>...HEAD`. An expected value is a literal written from the contract, never the case's own input,
  and an environment-sourced one comes from the helper that produces it. Each environment
  variable or stub a fixture sets is named with the branch it selects, so the test takes the
  branch it asserts. A test on a state the real parser or default cannot produce is paired with
  one in the production shape, and removing a type suppression adds a scoped type check when the
  runner does not type-check. A pre-staging sweep reported clean on files it never read, an
  input-as-oracle matrix survived a renamed field, a stub outranked the variable the advice
  named, and 382 green tests hid a live type error.
- Is the Verify blind to reachability, or to what a person actually sees? Unit + type + lint
  runs go green for a page that never becomes a route (an underscore-prefixed segment is a
  private folder, not a URL) and for a badge that renders dark-on-dark or as a raw id. A
  packet adding a page or route asserts it in the build's route manifest or hits it; a packet
  rendering a badge, status, or identity cell asserts the rendered text, not component
  presence. UI and DOM packets also enumerate every terminal path — success, error, cancel,
  degraded/offline — as named acceptance criteria, each one walked in verification; every UI
  inspection FAIL in one dish traced to exactly the terminal path its packet never named.
- Is every literal the packet hands the Cook to copy verbatim — a JSON/YAML config, a CLI
  invocation, an API payload, a command template — validated against the REAL tool before
  dispatch (in a scratch dir when the target doesn't exist yet), with that same tool invoked
  in the Verify block? A string-match or `json.load` proxy waves through literals the real
  tool rejects, and the Cook ships the defect faithfully.
- If this packet authors a command, template, or generator that itself emits work packets,
  does it name the mandatory packet sections (Preconditions & hazards, Verify, falsification)
  as its own acceptance criteria? A meta-packet inherits the schema checklist of what it
  produces.
- Does every stated premise clear `../DECOMPOSE.md` § P (read at source level, gates dry-run on
  base and failing for the right reason, never forcing a code change just to satisfy a grep)?
- Is every named hazard and Guarantee clause above (an input hazard, a finding's premise, a
  numbered clause) paired with an acceptance test, its wrong shortcut forbidden, and falsified
  where that bullet asks? Guidance without a test leaves the regression path open.
- Does any step interpolate repo-external or review-subject text into an agent prompt? Then
  the packet enumerates EVERY interpolation site and routes each through the
  untrusted-content delimiter (BEGIN/END markers + data-not-instructions preamble) — a
  sampled site list ships an unguarded hole; proven twice.
- Is every runtime string, output or working construction (a payload, an invocation, a repro)
  that another packet also asserts, or that a scout brief executed, captured from a real run
  and pasted verbatim into each packet that uses it? Re-derivation is where defects enter: a
  hand-rolled repro payload was invalid JSON while the brief's executed version worked.
- On a `heavy: true` item, remember the packet seeds the cook's protected Canon
  verbatim — a vague contract here becomes a vague invariant held for the whole cook.

Any "no" → keep researching or keep splitting. A vague packet costs more in FAIL loops
than the planning tokens it saved.
