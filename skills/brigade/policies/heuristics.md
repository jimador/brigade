# Brigade heuristics (team store)

Generalizable rules learned from dish retros. One entry per rule. Append-only;
retire absorbed rules by marking `status: absorbed` (do not delete evidence).

## Format

```markdown
### YYYY-MM-DD <short title>
- status: active | absorbed
- rule: <one sentence>
- evidence: <what happened>
- source: <dish slug or analyst path>
```

A lesson from a station dish other than `code` adds the station it belongs to, so a brain-upgrade
pass routes it to that station's guidance instead of the shared skill (`RETRO.md` Layer 3):

```markdown
### YYYY-MM-DD <short title>
- status: active
- station: lights
- rule: <one sentence>
- evidence: <what happened>
- source: <dish slug or analyst path>
```

## Entries

### 2026-09-12 Execute counting Verify lines at plan time

- status: active
- rule: Run every packet Verify line that asserts an exact count against the base commit while
  planning, and record the base number beside it; an unexecuted count assertion blocks plan
  approval.
- evidence: Two items implemented their packets correctly and then BLOCKED on arithmetic in
  their own Verify block — one asserted three removed lines where git reports two (the unchanged
  middle line of a three-line replacement stays as context), the other counted deletions with
  `grep -c '^-[^-]'`, which cannot match a removed line whose own text starts with `-`, reading
  6 for 8. The plan check that executed packets in a scratch copy caught a third unreachable
  count before any dispatch.
- source: local-skills-best-practices

### 2026-09-12 One threshold for report evidence

- status: active
- rule: A cook report's Evidence section pastes each Verify line's literal command text and its
  real output or exit status; paraphrased or self-labeled "CHECK n OK" tokens are a blocking
  finding, not a low one.
- evidence: One item FAILed review for a fabricated Evidence section while two others passed the
  identical defect as medium in the same wave — the same class drew two thresholds, which is how
  a gate stops meaning anything.
- source: local-skills-best-practices

### 2026-09-12 Ledger where state is expensive, not by default

- status: active
- rule: Give a working-memory ledger to rework attempts and to items whose state is expensive to
  rebuild, rather than to every heavy item by default.
- evidence: Across nine matched pairs the ledger showed no outcome separation (first-attempt
  PASS 9/9 with vs 8/9 without; findings excluding ledger upkeep 14 vs 14) and cost 29% more
  first-attempt cook context, twice the upkeep findings, and one ledger that blew its budget and
  needed compaction after landing. Confounded by difficulty-correlated assignment and a mid-dish
  cook-model change; indicative, not proof.
- source: local-skills-best-practices (docs/experiments.md E-001)

### 2026-09-12 Quote the commit trailer in the packet, or none at all

- status: active
- rule: A packet's Conventions quote, word for word, the attribution trailer the operator's
  session mandates, or quote none; the cook adds exactly that line and never invents one, and
  with none quoted the commit carries no trailer and the inspector never fails it for lacking one.
- evidence: A dish whose packets quoted one model name drew a finding on roughly a fifth of its
  items, every cook correctly preferring its own session's instruction, and cost a
  normalize-every-commit pass at handoff. The first fix told packets to say "the session's
  mandated attribution trailer" and quote nothing, which broke headless cooks whose sessions
  mandate none: one inspector failed a commit for having no trailer, another passed the same
  shape, and a retry invented a `Co-Authored-By` line. Copying the operator's line into the
  packet makes it the one source, so a cook's own session never competes with it.
- source: local-skills-best-practices

### 2026-09-12 Budget turns in an over-ceiling packet

- status: active
- rule: When a packet exceeds the granularity ceiling, say in it that the commit and the report
  come before any polish and that the cook returns as soon as the report is on disk.
- evidence: The one cook to exhaust its 80-turn cap ran the largest packet in the dish and spent
  its last calls tidying a report it never returned, which aborted the whole run; with a
  turn-budget note added, every later cook returned in 15–59 calls.
- source: local-skills-best-practices

### 2026-12-31 Use a UI change before its review can pass

- status: active
- rule: Review a change people see or touch by using the built result in a real browser or app:
  scrolling, layout moving around it, focus leaving and returning, shadow roots, theme. Run its
  product review before calling the PR ready, and make each test prove the mode it names.
- evidence: Four red-team rounds that only read a text-field component passed it, and a
  maintainer then found four bugs by using it (a list left behind on scroll and layout shifts, marks
  left behind, an unpositioned wrapper, no reaction inside a shadow root). A dark-mode test in
  another project had run in light mode and passed.
- source: local-text-field

### 2026-12-31 Review a fix commit for what it breaks

- status: active
- rule: Treat a commit that answers review findings as new code: before recording the verdict, run
  one pass that asks what each fix breaks, what it costs when nothing happens and which state it
  did not think of, beside whether each finding is fixed.
- evidence: One commit closed 4 errors and 13 warnings of its round, and the pass after it, which
  checked each finding, was clean. A maintainer then found nine defects, eight of them side effects
  of that commit: a loop on every frame, an attribute of the app's taken over, internal ids on the
  clipboard, a cache keyed wrongly. Asking what the next fixes broke found seven more in three short
  rounds, before anyone else saw them, the last one inside the fix for the round before.
- source: local-text-field

### 2027-01-01 Keep the stronger model on security code in every pass

- status: active
- rule: Run every review pass over security-relevant code on the stronger model, the last clean
  one included; a cheaper model may confirm other code.
- evidence: Reported by another team, not measured here: a cheaper model called a change to
  security code clean, and the stronger model then found two real bypasses in it.
- source: a review skill shared by another team
