# Self-improvement (retro → heuristics → brain upgrade)

Read when: an analyst pass is due (the tier's cadence, a 10-item checkpoint at ★★★, or
the user asked), before applying its report, or before a brain-upgrade pass.

A dish is a sprint: one ticket cooked to completion. Retrospectives run on the tier's
cadence (at ★ skipping a dish is the cadence, not an omission), and they compound
through three layers:

**Layer 1 — the retro (cadence set by the tier, mandatory).** The `brigade-analyst`
cadence comes from `TIERS.md`: ★★★ every dish plus every 10 merged items on long dishes;
★★ every dish; ★ every 3rd dish or on request — and whenever the user asks, at any tier.
Never skipped silently at any tier — if you must defer a due pass, say so to the user
explicitly.
Dispatch `brigade-analyst` with: the dish dir path (`PLAN.md`, `briefs/`, `reports/` —
including every FAIL verdict, kept per attempt as `<item>-verdict-<n>.md`, and rework trail),
`.brigade/LEARNINGS.md`, and the output
path `.brigade/dishes/<dish-slug>/analyst.md`. On a station dish other than `code`, also pass
the station id, every recipe ledger the dish appended to, and its `reports/cleanup-*.md`; the
analyst adds a station-metrics table and tags its heuristics with the station. It scores the run (rework rate, escalation
use, blocked packets, conflicts, review yield) and returns 1–3 concrete proposals. It also runs
`scripts/brigade-usage` over the dish's window and reports the dish's cost: `--since <dish start> --cwd <repo>` for the whole window including the planner, and `--dish <dish-slug>` for the dish's own agents. Figures are estimates. Apply
what's repo-local yourself by acquiring `repo-global`, re-reading the latest file,
appending to `.brigade/LEARNINGS.md`, and releasing the lease — the fleet's working
memory, re-read at every dish start.

**At ★★★ the end-of-dish retro is intensive** (mid-dish 10-item checkpoints stay
standard). Dispatch the same agent with model override `opus`, say `mode: intensive` in
the prompt, and add the cross-dish inputs: every prior `.brigade/dishes/*/analyst.md`,
the efficiency block from `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-status"`, and the live heuristic set (the configured KB
search command when `kb.enabled`, else `.brigade/LEARNINGS.md` `## Heuristics` and the
committed heuristics file). The intensive report adds a proposal ledger — every past
proposal ruled applied/ignored/dead with proof — cross-dish trend scoring, and up to 5
proposals including researched `tooling` recommendations (a tool, lint rule, CI step, or
hook that would eliminate a recurring failure class). When it lands: apply learnings as
usual, retire ledger-dead proposals (KB amend or heuristics-file status), surface ignored
ones to the user, and treat `tooling` proposals as operator decisions — never
auto-install anything.

**Layer 2 — the heuristic store (accumulates across repos and dishes).** Proposals the
Analyst marks as **generalizable heuristics** — rules about decomposition, packet writing,
model selection, or review that would hold in any repo — are offered to the operator's
knowledge base (KB writes are the operator's call; one yes/no per retro, never automatic).
When `~/.brigade/config.json` has `kb.enabled` and a `kb.cli` on PATH, run that CLI with
the configured ingest/search argument templates (defaults often look like a personal KB
CLI with tags `brigade,heuristic,active`). The stable tags and one-rule-per-note format
are what make Layer 3 possible. A station dish files its heuristics under the station's tag:
take `kb.ingest_args` from `brigade-config resolve --station <id> --json`, where a
`station-{station}` segment is already expanded; without a KB, the entry gets a `- station: <id>`
line. A champion recipe is filed the same way, as a pattern note: `brigade-ledger note` writes it
and prints the ingest command, and you run that command only on the operator's yes.

No configured KB CLI? Accumulate them in a `## Heuristics` section of `.brigade/LEARNINGS.md`
instead. Teams sharing brigade should prefer the committed heuristics file
`skills/brigade/policies/heuristics.md` (one rule per entry: rule, evidence, dish ref);
a personal KB is then an operator overlay, never the team's only memory.

**Layer 3 — the brain upgrade (heavy model, periodic).** Every few dishes — or when the
same heuristic keeps recurring in retros — the user runs an upgrade pass; it runs at
three-star by definition (the strongest available model).
This pass is the only thing that edits brigade itself, and it edits the **source, never
the installed copy**:

1. Locate the source: the operator's user memory (`~/.claude/CLAUDE.md`) records the
   brigade source directory; failing that, `claude plugin marketplace list` shows the
   marketplace path, and a legacy copy install has a `PROVENANCE` file next to the SKILL.
   Marketplace installs are **cached copies** — source edits reach sessions only via
   `claude plugin update brigade@brigade` (bump the version in
   `.claude-plugin/plugin.json` first).
2. Gather the evidence base: the full live heuristic set via the configured KB search
   (or `skills/brigade/policies/heuristics.md` + `LEARNINGS.md`), plus recent `analyst.md`
   reports from active repos. Soft-fail optional graph tooling if the KB CLI exposes it.
   Run the prompt audits too, as candidates rather than verdicts: `/doctor prompt-audit` in a
   Claude Code session audits the skills and agents, and `/claude-api prompt-audit` audits the
   workflow prompts in `workflows/config.js`. Skip either one that is not installed and say so.
3. Synthesize: which heuristics have earned a place in the brain (recurring, evidence-
   backed) vs. stay repo-local vs. contradict each other (surface contradictions to the
   user — don't average them). Then edit the source SKILL, its companions (`DECOMPOSE.md`, `EXECUTE.md`, `HANDOFF.md`), agents, or templates: tighten the
   granularity bar, sharpen packet/verdict formats, adjust the escalation or heavy-flag
   policy — smallest diff that captures the rule.
   **Station lessons go to their station only.** A note carrying a station's tag (its
   `knowledge.tag` from `brigade-config station show <id>`, else `station-<id>`), or a
   heuristics-file entry with `station: <id>`, is absorbed into that station's guidance in the
   plugin source, `config/config-<id>.md`, under a `## Lessons` heading (create the file or the
   heading when absent), never into the shared skill or agents. Only stations the plugin ships
   have a source: `brigade-config stations --json` lists a `defaults:<id>` file for them. Skip a
   team or personal station and tell the user which notes you skipped and that its owner can
   fold them into that station's own guidance file. Notes with no station tag stay on the
   shared path above.
4. **Compact what you just wrote into.** Absorbing without compacting is how this brain
   grows a wall of prose nobody can scan: Phase 2 (now `DECOMPOSE.md`) reached 140 lines of accreted paragraphs
   before anyone noticed. An upgrade pass that adds a rule also pays down the section it
   touched. Every pass, in the file it edited:
   - **Fold, don't append.** A new rule that is a sharper case of an existing one amends
     that rule in place. Two rules that always fire together become one.
   - **Keep the rule imperative, compress the evidence.** Each rule is one scannable
     bullet: the imperative first, the war story that earned it as a trailing clause.
     Evidence is what stops a plausible exception from talking the rule away — never delete
     it, but never let it swallow the rule either.
   - **Examples are copied.** Every example in a template, schema or preset is copied as
     written, so make each one obey the rule it sits under and use only wording you want
     repeated: every packet under one preset copied a sample step's phrase, and nine artifacts
     copied a fenced envelope.
   - **Retire superseded text.** A rule a later rule strictly covers comes out. Say so in
     the diff, so the user can veto a retirement they disagree with.
   - **Retire what the model outgrew.** A rule earned on an older or smaller model than the
     one that now runs that role (a re-check ritual, a scripted step order, a mandatory
     delegation, an emphasis word) is a retirement candidate, and so is one an audit flags.
     Retire it only on eval evidence: run the surface's eval cases with and without the rule
     and keep it when removing it drops a pass or raises cost. `scripts/brigade-eval --only <case>`
     shows the pass side only, since it records no tokens or cost; take the cost side from a run
     that reports usage, and keep the rule when you cannot measure it. Rules that enforce a
     boundary (scope, secrets, the gate,
     approvals) stay whatever the audit says. Name each retirement and its eval result in
     the diff.
   - **Keep the rule IDs stable.** `DECOMPOSE.md`'s `P*`/`D*` numbers are cited by retros and plan
     checks. Amend a rule under its existing ID; only a genuinely new rule takes a new one,
     appended rather than renumbered.
   - **A section that grew and did not shrink is a finding**, reported to the user with the
     line count before and after. Growth is sometimes right; unreported growth never is.
5. The user reviews the source diff; roll it out with a version bump +
   `claude plugin update brigade@brigade` (legacy copy installs rerun
   `./install.sh --legacy`). Retire each absorbed heuristic in the KB (or mark
   `status: absorbed` in the committed heuristics file) so it never gets re-proposed. A
   station lesson absorbed into its station's guidance is retired the same way.

Never self-edit an installed copy in place, never bulk-import unvetted heuristics into the
brain, and keep the brain small — a heuristic earns its token cost in every future dish
or it stays in the KB.

The Analyst is deliberately tiny and brigade-specific: it reads artifacts the run already
produced, it never touches source code, and its report is information for you and the
user — not instructions that execute themselves.
