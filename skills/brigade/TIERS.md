# Brigade service tiers (stars)

Tiers are Michelin stars. A tier sets which model plans, cooks, and reviews, and how
call-sensitive the run is. Say **brigade heavy** for ★★★, plain **brigade** for the
configured default (★★ out of the box), **brigade light** for ★.

## Contents

- The tiers
- Reading the table
- Difficult planning
- Station floors and triggers
- Proxy rungs
- Choosing and recording a tier
- Overriding individual rows
- Tier tuning (the efficiency flywheel)

## The tiers

| | ★★★ three-star | ★★ two-star (default) | ★ one-star |
| --- | --- | --- | --- |
| say | "brigade heavy" | "brigade" | "brigade light" |
| call sensitivity | low — spend for quality | balanced | high — every expensive call justified |
| planning (normal) | frontier — `fable`, else `opus` at max effort | `opus` | `sonnet` |
| planning (difficult) | frontier | frontier — `fable`, else `opus` at max effort | `opus` |
| scouts | sonnet, ≤ 6/dish | sonnet, ≤ 4/dish | sonnet, ≤ 2/dish, merge questions |
| first-attempt cook | brigade-cook (haiku) | brigade-cook (haiku) | brigade-cook (haiku) |
| escalation ladder | cook → heavy → heavy → planner | cook → cookRetry → heavy → planner | cook → cookRetry → heavy → planner |
| plan check | always | on triggers | never (self-check list only) |
| analyst retro | every dish (intensive) + every 10 items (standard) | every dish | every 3rd dish or on request |
| code review depth | 8 dimensions, verify blocking+high ×2 | 4 groups (+product with source), verify blocking ×1 | 1 merged pass, no verify |

**What the tier buys.** Across 455 dishes in seven repos (July to November 2026), first-attempt
PASS was 67% at three-star (n=1,245 items) and 66% at two-star (n=363); rework and escalation
rates were alike. Keep two-star as the repo default and choose three-star per dish, on the
difficult-planning triggers below or when you want the extra review depth.
`scripts/brigade-config doctor` prints a note, never a failure, when a repo's resolved tier is
three-star.

**Overriding the planning model.** The tier's planning row is the default, not a lock. Set
`plannerModel` in any config layer (global, team, or repo-local JSON) to the model this
repo's Planner should run on — a model alias or full id (`fable`, `opus`, `sonnet`,
`haiku`, `claude-...`), never an agent type. The session-model handshake at dish intake
compares the live session model against `plannerModel` when set, and against this table's
planning row otherwise. `fable` is the intended value for a frontier-planning setup;
nothing in the fleet hard-codes a planning model, so it is a config choice, not a fork.

The machine-readable mirror of this table (cook attempt ladders, scout caps, plan-check
policy, retro cadence) is `workflows/config.js` — the Workflow scripts are bundled
against it. Change policy there and here in the same commit.

- ★★★ — worth a special journey — the flagship service.
- ★★ — worth a detour — the everyday service.
- ★ — high quality cooking on a tight margin.

The mechanical risk table (`policies/risk-escalation.md`, evaluated by
`scripts/brigade-risk`) applies at every tier and is add-only regardless of which row
sets the first-attempt cook. Every tier cooks first on the cheap cook, which is the
cheapest capable one; ★★★ escalates sooner, sending the retry after an inspector FAIL to the
heavy cook. Setting `policy.heavyFirst: true` restores the old all-heavy ★★★ ladder (heavy →
heavy → planner) for a dish that needs it.

## Reading the table

**Planning rows** set the session model. The Planner IS the session: at dish intake,
compare the session model to the tier's planning row and tell the operator to `/model`
to it, or proceed degraded and say so.

**Scouts** run on sonnet at every tier (haiku scouts ran out of turns on multi-part questions before writing a brief) and cap research dispatches per dish. At ★ merge questions into fewer scouts. At every tier the planner reads a small named file itself when that costs less than a scout (`SKILL.md` § Standing rules).

**First-attempt cook** is `brigade-cook` at every tier. Packets flagged heavy, and items
of a kind that starts heavy, begin on `brigade-cook-heavy` instead.

**Escalation ladder** is the rework path after an inspector FAIL — each arrow is the next
attempt, ending at the planner. At ★★ and ★ the three rungs resolve through
`models.cook`, `models.cookRetry` and `models.cookHeavy`; `cookRetry` defaults to the
same agent as `cook`, so the retry rung runs on the first model until a config layer points
it at a stronger one. The ★★★ ladder is `cook` → `cookHeavy` → `cookHeavy`: a cheap first attempt, then heavy
attempts, with no `cookRetry` rung. Two floors override the row.
Config-resolution and ORM/schema packets start at sonnet even when they clear the haiku bar
— the cheap model went 0/4 across two bar-compliant packets of exactly that shape
(enum-on-array semantics, tsconfig `exclude` scoping) while sonnet fixed both first try.
And when a FAIL is about *framework
semantics* rather than a slip, skip the same-model retry rung and escalate immediately;
retrying the model that misunderstood the framework yielded 0/2.

**Plan check** gates the adversarial pre-dispatch review: always at ★★★, on triggers at
★★, never at ★ (self-check list only).

**Code review depth** sets how `/brigade:review` splits up an ad hoc code review: at ★★★
every dimension gets its own inspector dispatch plus a 2-vote refute-framed verify pass
on every blocking/high finding; at ★★ dimensions batch into 4 groups with a single
verify vote on blocking findings, and the product dimension only runs when a
requirements source (ticket, spec, PR with explicit criteria) is found; at ★ everything
runs as one merged pass with no verify pass, and the product lens still runs — folded
into that merged pass — when a requirements source exists.

**Analyst retro** is the retro cadence. Never skip a retro silently at any tier — at ★
skipping a dish is the cadence, not an omission. At ★★★ the end-of-dish retro runs the
analyst's **intensive mode**: dispatched on opus with cross-dish inputs (all prior
analyst reports, the brigade-status efficiency aggregate, the live heuristic set), a
closure ledger over past proposals, and web-backed tooling research — it may recommend
tools, CI steps, or process changes, up to 5 proposals. The mid-dish 10-item checkpoints
stay standard so the loop stays cheap. Standard mode everywhere else.

## Difficult planning

Triggers:

- ≥ 8 expected items
- a shared contract whose consumers span > 3 files
- security, concurrency, or data-correctness acceptance criteria
- the repo's previous dish had rework ≥ 30% or a merge conflict
- a plan check returned blocking findings

When any trigger fires below ★★★, escalate the planning checkpoint to the tier's
difficult-planning model, then drop back.

## Station floors and triggers

The floors and triggers above are the code station's. A station kind can declare its own,
beside them, in its station profile (`STATIONS.md`):

- **Station floor:** `heavy: true` on a kind starts every item of that kind on the heavy
  rung, at any tier, the way the code floors start config and schema packets at sonnet.
- **Station triggers:** `triggers` on a kind is a list of short descriptions of what makes
  that kind's work hard. The Planner sets `heavy: true` on an item that matches any of its
  kind's `triggers` (`DECOMPOSE.md` § Heavy flags).

A kind with neither field follows the tier's rows. The code station declares neither, so
code floors and triggers stay exactly as written here, and the risk table stays add-only on
every station.

## Proxy rungs

A station kind that runs a local job (a render, a model run) instead of cooking code names a
proxy as its agent. Its ladder has two rungs, at every tier, and `workflows/config.js` holds the
same pair in `DEFAULT_AGENTS`:

| Rung | Agent | Model | Role key |
|------|-------|-------|----------|
| proxy | `brigade:brigade-proxy` | haiku | `models.proxy` |
| heavy proxy | `brigade:brigade-proxy-heavy` | sonnet | `models.proxyHeavy` |

The kind sets `agent` to the proxy and `heavyAgent` to the heavy proxy. The tier's ladder
shape still applies (cheap rungs, then the heavy rung), and `heavy: true` on the kind starts on
the heavy proxy. A proxy only measures against the recipe's thresholds and never rules on
quality, so a haiku proxy is allowed where a haiku reviewer is not; the inspector and the
reviewers stay sonnet or stronger.

## Choosing and recording a tier

Precedence, weakest to strongest:

1. built-in default (`two-star`)
2. `tier:` in `.brigade/config.md` under `## Repo`
3. `tier` in the config layers — global, then team, then repo-local
   (`brigade-config get tier` shows the winner and where it came from)
4. a trigger phrase for one dish ("brigade heavy", "brigade light")

Record the active tier in PLAN.md frontmatter `tier:`. `/brigade:tier` shows or sets the
repo default.

## Overriding individual rows

A tier is a bundle, not a straitjacket. Any single row can be decoupled from it through
the config layers — keep cheap cooks but always run the plan check, or run ★ everywhere
except a repo where the inspector should be your strongest model:

```json
{
  "tier": "one-star",
  "policy": { "planCheck": "always", "scoutCap": 4 },
  "models": { "inspector": "your-strong-reviewer-agent", "cookRetry": "your-mid-tier-cook-agent" }
}
```

`null` (or an absent key) means "take the tier's value". See
[docs/configuration.md](../../docs/configuration.md).

## Tier tuning (the efficiency flywheel)

brigade-status aggregates analyst retros — rework %, escalations, conflicts. The analyst
may propose a tier move with evidence ("three clean dishes at ★★ → default this repo ★").
Tier changes are the operator's call: one line in config.
