# Claude/Codex coordination — the dish lease

Read when: before the first mutation of a dish; when another runtime holds the lease; when
a leftover lease or `operation_busy` blocks you; when an item uses a shared resource.

Each dish is a single-writer shared state machine. Claude and Codex may run different
dishes concurrently; they must not mutate the same dish simultaneously. The lease below is
how the two runtimes take turns on one dish.

## The dish slug

The slug is a canonical identity, not a title. Resolve it mechanically with
`brigade-coord key <source> <immutable-ticket-id>`: the helper first reuses an existing
`PLAN.md` whose `source:` and verbatim `ticket:` match, otherwise it normalizes
`<source>-<ticket-id>` by lowercasing, collapsing every run outside `[a-z0-9]` to `-`, and
trimming leading/trailing `-`. For work with no source ticket, first mint a stable local
ticket id `local-<UTC-compact-timestamp>-<short-title-slug>` and record it verbatim in
PLAN. If lookup is ambiguous or normalization is empty, stop. Claude and Codex must run
this exact derivation before acquiring or creating a dish.

## Which repo

`brigade-coord` keeps every lease in the main checkout's `.brigade/coordination`. It finds
the repo from `--repo <folder>`, then `CLAUDE_PROJECT_DIR` (or `BRIGADE_PROJECT_DIR`,
`CODEX_PROJECT_DIR`), then the git repo around the working directory. A linked worktree or a
subfolder resolves to the same main checkout, so a lease looks the same from any of them.
Outside any repo it exits 6 with `no repository found`; that is never a missing lease.

## Acquire, heartbeat, release

Before the first mutation of a dish:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" acquire <dish-slug> claude
```

Retain the returned `owner` token; heartbeat and release both need it.

Heartbeat after every Scout, Cook, Inspector, and landing wave:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" heartbeat <dish-slug> <owner-token>
```

Release before yielding at a human approval/question checkpoint and at completed handoff:

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" release <dish-slug> <owner-token>
```

## Held by another runtime

If another runtime holds the lease, remain read-only: show its runtime and heartbeat,
reconcile status/git/artifacts, and let the operator decide whether to wait or
investigate. Never silently break a lease.

## Leftover leases and the operation mutex

Leases never expire on a timer. A lease is gone only after `release`, `break --force`, or
(for a resource hold) `res-break --dead`. A lease that seems to vanish was looked up in the
wrong repo; see "Which repo".

A leftover lease is not stale merely because time passed. Check live sessions,
`brigade-status`, `git worktree list`, branches, and artifact timestamps. Only after
explicit operator approval, archive it with `brigade-coord break <dish-slug> --force`,
then acquire a new lease.

Lifecycle updates are serialized by a short operation mutex. If a crashed helper leaves
one behind, `status` reports `operation_busy`; after the same live-state checks and
separate operator approval, archive only that mutex with
`brigade-coord recover-lock <dish-slug> --force`, then run `break` or resume normally. The path-lease records have their own mutex; recover it the same way with
`brigade-coord recover-lock .path-leases --force`. A resource's mutex is
`.res-<name>`: `brigade-coord recover-lock .res-<name> --force`.

## Resource leases

A resource lease shares one scarce thing between dishes: a GPU, a render slot, disk, a
spending budget. Three kinds:

- `mutex`: one holder at a time.
- `capacity`: holders share a `limit` (slots, GB); release gives the amount back.
- `budget`: every acquire draws its amount down for good; release ends the hold, the amount
  stays spent.

```bash
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" res-acquire <name> <dish-slug> \
  --kind mutex|capacity|budget [--amount N] [--limit N] [--unit u] --run-dir <dir>
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" res-release <name> <dish-slug> [--run-dir <dir>]
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" res-status [<name>] [--json]
"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" res-break --dead <name> <run-dir>
```

- The owner is the dish slug. `--amount` defaults to 1; `capacity` and `budget` need
  `--limit`. The first acquire records kind, limit and unit in `<name>.res`; a later acquire
  that disagrees exits 2. Never change a limit by acquiring with a new one.
- A refused acquire exits 3 and changes nothing. Report the item blocked with the
  `res-status` line; never retry in a loop and never acquire under another name.
- Acquiring again for the same dish and run folder returns the existing hold; it never draws
  a budget twice.
- Releasing or breaking the dish lease drops every resource hold the dish has. A budget keeps
  what was drawn.
- `list` shows resource holds under `resources`, `watch` reports them on their own lines,
  and `status` is unchanged.

The run folder is the liveness contract every holder follows, a cook or a background job:
`<run-dir>/heartbeat` (its mtime is the heartbeat; `touch` it while working),
`<run-dir>/pid` (the process holding the resource, when there is one) and `<run-dir>/exit`
(written when the run finishes). `res-acquire` creates the folder and a first heartbeat.
`res-status` prints each hold's heartbeat age and run state: `exited`, `dead` (the pid is
gone), `alive` or `unknown`.

`res-break --dead` releases a hold only when `exit` exists or the pid in `pid` is gone, and
exits 3 otherwise. An old heartbeat alone proves nothing; take an `unknown` hold to the
operator, like a leftover dish lease.

## The wire contract

The shared wire contract is the canonical paths and shapes in `SCHEMAS.md`: PLAN statuses,
`reports/<item>-cook.md`, `reports/<item>-verdict.md` (earlier attempts kept as
`reports/<item>-verdict-<n>.md`), `state/<item>.md`,
`wip/<delivery-slug>/<item>`, `<worktreeRoot>/<delivery-slug>--<item>`
(the `worktreeRoot` setting, default `.brigade/worktrees`), and attempt records
`{model, trigger, result}`. Runtime/model identifiers are opaque provenance strings;
preserve unfamiliar Codex values.

The shared config keeps Claude agent overrides in
`models.scout|cook|cookHeavy|inspector|analyst|design|designer|steward`. Codex uses separate nested
keys prefixed `codex`; never consume or rewrite them.
