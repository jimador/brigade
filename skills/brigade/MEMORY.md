# Working memory — the cook's ledger

A ledger is a small, bounded markdown file a cook maintains while working one item:
the packet's load-bearing constraints held active and protected, plus the cook's own
verified state of the world. It exists because constraints demonstrably lose force as
a transcript grows — the pattern here adapts a governed-working-memory design whose
ablation evidence showed that an explicit, bounded, protected fact set kept active in
the prompt delivers the benefit; rank/trust/decay scoring machinery does not, and no
runtime exists to compute it anyway.

## Who gets a ledger

- **Heavy items** (`heavy: true`) — always, from attempt 1.
- **Any rework attempt** (attempt ≥ 2, any model) — the ledger is also how an attempt
  inherits its predecessor's verified facts instead of re-deriving them.
- **Small first-attempt items** — no ledger. Evidence across dishes: zero reworks on
  ≤3-file first attempts; the packet alone is sufficient working memory at that horizon.

The execute script decides: a dispatch that qualifies carries a `WORKING MEMORY` block
naming the ledger path and pasting the schema. No block, no ledger — don't create one.

Working memory is **on by default**. Setting `workingMemory: false` in any brigade
config layer (global, team, or repo-local JSON) disables it fleet-wide — the execute
script then never emits the block, at any tier.

## The Planner's ledger

The Planner runs the longest horizon in the fleet — a dish can span hours, several waves, and a
context compaction — so it keeps a ledger of its own at
`.brigade/dishes/<dish>/state/planner.md` (`doc: ledger`, `item: planner`, `role: planner`).

- **Canon** (≤ 20 units): the ticket's constraints, the operator's directives and any waived
  checkpoint, the delivery branch and lease token, the repo rules that bind every packet, and
  what "done" means for this dish. Seeded at the end of intake with what is known then — the
  delivery branch and lease token arrive as later units once chosen — and never edited: a
  directive that changes arrives as a new numbered unit that names the one it supersedes.
- **World state** (≤ 30 live units): what the Planner has verified — briefs on disk, the plan
  validated, waves landed with their ledger tallies, gate results — each `[RELIABLE]` with the
  command or artifact that proved it, or `[PROVISIONAL]`.
- **Cadence:** seed at the end of Phase 0; update after every wave and before every lease
  release; update again at handoff. `brigade-status` prints the live World state whenever the
  file exists, so a resumed or compacted session starts from the Planner's verified facts
  instead of re-deriving them.
- **Context budget:** a long-lived planner pays for its whole context on every turn. When your
  context passes `policy.plannerContextBudget` (default 120k tokens), finish the current wave,
  bring this ledger up to date, release your leases and stop at the next checkpoint; a fresh
  session resumes from the ledger. Never run a planner past about 200k. `brigade-status` prints
  the session's size under `## context` and says when it is over.

## The file

One per item, shared across attempts, outside every worktree so it survives worktree
removal and is readable by the Inspector and the next attempt:

`.brigade/dishes/<dish-slug>/state/<item-slug>.md`

RFC 2119 keywords define compliance obligations: MUST = absolute requirement, violation
invalidates the work; SHOULD = deviation requires stated justification; MAY = optional.

### Canon — MUST hold (absolute requirement)

Seeded once from the packet before the first edit, then **never edited**: the file list,
each quoted contract, every Verify command, every named invariant/hazard. ≤ 20 numbered
units (`C1.` …). If reality contradicts a Canon unit, that is a packet defect: report
BLOCKED with the contradiction as evidence. Never "fix" Canon to match what you built.

Nothing you learn while working belongs in Canon — not even prior-attempt inspector
findings. Those are verified facts about the world, so they go in World state as
`[RELIABLE]` units (anti-example from the ledger's first live dish: a rework cook wrote
findings F1/F2 into Canon; the Inspector's audit flagged it).

### World state — maintained by the cook

Numbered units (`W1.` …), each tagged:

- `[RELIABLE]` — verified by a command you ran; name the command in the unit.
- `[PROVISIONAL]` — inferred or assumed; MAY be reconsidered, SHOULD be verified before
  anything load-bearing is built on it.

Supersede by striking (`~~old text~~`) and adding a new unit `(supersedes Wn)` — never
delete. ≤ 30 live units; on overflow move struck/stale units to `## Archive`.

**Defrag the archive, don't just grow it.** The whole ledger is re-read by the next attempt
and by the Inspector, so an archive that only ever accumulates is a per-attempt tax that
rises with every rework round — exactly the cost the ledger exists to avoid. When `## Archive`
passes ~20 units, replace it in place with a single `## Archive summary` paragraph: what was
tried, what it proved, what was ruled out. That paragraph is derived material and compresses
well. Canon never enters it and live World-state units never enter it — only already-struck
and already-stale ones, which is what makes the rewrite safe.

## Cadence — event-anchored, never optional

Counting tool calls gets skipped under pressure; these events don't:

1. **Before the first edit** — if the ledger exists, read it fully (it is the prior
   attempt's verified state); otherwise create it and seed Canon from the packet.
2. **After every Verify run** — record outcomes in World state, then re-read Canon top
   to bottom.
3. **Before commit** — self-check the diff against Canon: files ⊆ the Canon file list,
   no invariant violated, every Verify command run.
4. **Before the report** — final update; quote the live World state in the report's
   Evidence and set `ledger:` in the report frontmatter.

Skipped upkeep is visible by design: a ledgered dispatch whose report lacks the ledger
path or World-state quote is an Inspector finding, as is a ledger whose `updated:` stamp
predates the final commit.

## Lifecycle

```mermaid
flowchart LR
    A[dispatch carries<br/>WORKING MEMORY block] --> B{ledger exists?}
    B -- yes --> C[read fully —<br/>inherit prior state]
    B -- no --> D[create; seed Canon<br/>from packet]
    C --> E[work loop]
    D --> E
    E -- after each Verify --> F[update World state<br/>re-read Canon]
    F --> E
    E -- before commit --> G[diff self-check<br/>against Canon]
    G --> H[final update;<br/>quote in report]
    H --> I[Inspector audits<br/>Canon vs packet]
    I --> J[next attempt<br/>inherits ledger]
```

## What was deliberately dropped

Activation ranks, trust scores, decay, tier thresholds, authority promotion/demotion:
all runtime-scoring machinery a self-maintained markdown file cannot honestly compute,
and the ablation evidence says the bounded protected set carries the benefit without
them. Two tags (`[RELIABLE]`/`[PROVISIONAL]`), one protected section, one supersession
rule — that is the whole mechanism.

## Provenance

Adapted from [arc-mem](https://github.com/jimador/arc-mem) — Activation-Ranked Context
(ARC), a governed working-memory model for LLM agents. Its simulation ablations are the
evidence base for this protocol's central simplification: every ARC-enabled condition
scored within ~1.6 resilience points regardless of which governance subsystem was
removed, while the no-governance baseline dropped ~19 points — the bounded, protected,
actively re-injected fact set is the mechanism that matters. The authority-tier
vocabulary (CANON-style protected units, RFC 2119 compliance phrasing) and the
supersede-never-delete lifecycle are lifted from its prompt templates and domain model.
