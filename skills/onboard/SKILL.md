---
name: onboard
description: "Sets up brigade in a repo, or repairs and upgrades an existing setup: scans repo signals, writes .brigade/config.md and the git exclusion, records the plugin version, and reconciles drift after a plugin update, including upgrading open tickets and dishes to the new rules, asking only for values it cannot detect. Use when the user says set up brigade, onboard this repo, repair brigade setup, finish board wiring, upgrade my open work, upgrade the tickets after an update, or when SessionStart reports setup incomplete, drift or open work to upgrade. Not for working tickets or grooming a board."
---

# Onboard

One-time setup and any-time repair for a repo's brigade wiring. Scan what's already true,
plan the gap, ask the operator only what can't be inferred, execute, verify. Safe to re-run:
a second pass repairs whatever is still wrong and touches nothing that's already correct.

**Done means:** `brigade-config doctor` is clean, one board read succeeded, `.brigade/config.md`
reads back with the values just written, and the report table lists every piece as done,
repaired, or skipped — with anything still wrong stated, never marked done.

## Scan

Run both, read-only:

- `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard status --json`
- `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard detect --json`

Classify each piece against the combined output:

- **config.md** — `board-config` step `state: ok` → skip. `pending` and the file doesn't
  exist → create. `pending` and it exists but is short a key or a step later reports drift
  against it → repair.
- **git repo**: `git-init` step `ok` → skip. `pending` (`detect.is_git_repo: false`) → offer
  to create it, with consent from Plan.
- **station**: `detect.stations` lists the stations this repo can pick; `brigade-config get
  station` says which one is set. Already set to a real value → skip.
- **git exclusion** — `git-exclude` step: `ok` → skip, `pending` → create (via `apply`), `na`
  → skip (no `.git`, nothing to exclude).
- **onboard.json** — `version-record` step: `ok` → skip, `pending` → create/repair (via
  `apply`).
- **agent-instructions section** — `detect.agents_file` set and that file already has a
  `## Brigade` heading → skip. `agents_file` set without the heading → repair (append).
  `agents_file: null` → create (new `AGENTS.md`).

## Plan

Present one table before touching anything:

| Piece | Action | Detail |
|---|---|---|
| git repo | create / skip | `git init` and one empty commit |
| station | set / skip | the station id |
| store block | create / repair / skip | `storage.patterns` into `.gitignore` |
| busser | ships / skip | the cleanup agent and its `busser` settings come with the plugin; nothing is written |
| config.md | create / repair / skip | |
| git exclusion | create / skip | |
| onboard.json | create / skip | |
| agent-instructions section | create / repair / skip | |

One **AskUserQuestion** approval gate for the whole plan. Declining stops here — no writes,
no interview.

## Interview

**AskUserQuestion**, at most 4 questions per round, asking only about values Scan could not
detect.

**Station round first**, on its own, before the board questions: which station this project
works as, one option per `detect.stations` entry (`code` first, the built-in default for
software work). Skip it when the station is already set. When the folder is not inside a git
work tree, ask in the same round whether to create the repo. When the picked station's
resolved config (`brigade-config resolve --json --station <id>`) has `storage.patterns`, ask
whether to write them to `.gitignore` as the store block, so large outputs stay out of git.

Then the board round:

1. Source type (notion/clickup/local/obsidian/github) and board id or `board_dir` — skip if
   `config.md` already has a non-placeholder value.
2. Operator identity on the source (`user_id` / `user`) — skip if already set.
3. Status-mapping deviations from the template default (identity mapping) — offer the
   default, ask only if the operator wants to change it.
4. Gate confirmation: seed the question from `detect.gate_candidates`, let the operator pick
   one, edit it, or reject all of them. When the detector found nothing (or the operator says
   its picks are wrong), point them at `.github/workflows/` — CI-derived commands the
   detector doesn't parse.

Run more rounds only if a prior answer opens new undetected values (e.g. picking `notion`
surfaces the MCP tool map). Never re-ask a value the operator already gave or that Scan
already found.

## Execute

**git repo**, only with consent from Plan, before anything else: run
`${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard git-init`. It makes the repo on `main_branch`
with one empty commit and never edits git config. When it fails (no git identity, a signing
setup that cannot sign), report its message, leave the repo as it is and go on; re-read
`status --json` afterwards, since `git-exclude` moves from `na` to `pending`.

Create `.brigade/` if it doesn't exist yet — this **is** the layout scaffold; `dishes/`,
`worktrees/`, and `overrides/` are created lazily by the fleet the first time it needs them,
never here.

**config.md** — hard rule: an existing `.brigade/config.md` is **repaired, never replaced**.
Repair means: fill placeholder or missing keys only, from Scan + Interview answers. Any key
the operator has already hand-edited to a real value is left untouched, and the report names
which keys those were. Only when the file does not exist yet: copy
`skills/brigade/templates/config.md` and fill every value — source, transport,
`database_id`/`board_dir`, user identity, status mapping, `main_branch`, `tier`,
`verification_gate`, `test_convention`, `remote_pr`, `station`.

**station**: write the picked id as `- station: <id>` in the `## Repo` section of
`.brigade/config.md`. A team's own station is shared as `brigade.config-<id>.json` at the
repo root. Read station values only through `brigade-config` (`stations`, `station show`,
`resolve`), never by opening a station file.

**store block**, only with consent from Plan: run
`${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard store-block`. It writes the station's
`storage.patterns` between `# brigade store` and `# brigade store end` in `.gitignore`, and a
second run changes nothing.

Run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard apply` — converges the pending automatic
steps (`.git/info/exclude` gets a `.brigade/` line; `.brigade/onboard.json` records the
installed plugin version).

**Agent-instructions injection**, with operator consent from Plan: target is `detect`'s
`agents_file` (create `AGENTS.md` when it's `null`). Hard rule — guard with
`grep -q '^## Brigade' <file>` and skip when it matches; never inject a second section.
Otherwise append a `## Brigade` section, at most 10 lines: which source the board runs on,
where the config lives (`.brigade/config.md`), the line "never commit `.brigade/` — kept in
`.git/info/exclude`", and a pointer at the configured verification gate.

Hard rule: this skill creates no git state except the consented git init and its empty commit, and edits a tracked `.gitignore` only for the consented store block. No other commits, no branches; the `.brigade/` exclusion lives only in `.git/info/exclude`, written by `apply`.

## Verify

- `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config doctor` — every config layer resolves clean.
- `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config get station` prints the station just written.
- `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser --all` — the busser runs; it is a dry run and changes nothing.
- One cheap board read, per the configured source's adapter (`skills/brigade/sources/
  <source>.md`) — its "list my tickets" op, run once, proves the credentials and
  transport actually work.
- Read `.brigade/config.md` back and confirm the values just written are the ones present on
  disk.
- Report a table: piece, status icon (done / repaired / skipped / failed), one-line detail.
  On any failure, state exactly what's still wrong — don't silently mark it done.

## Upgrades

A plugin version bump can leave drift — `brigade-onboard status --json` reporting
`drift: true`. The **automatic** steps (git exclusion, onboard.json) self-heal at
SessionStart; this skill is the handler for the one step that can't run unattended
(`board-config`, since it needs operator answers). Re-run this skill any time — on a repo
that's already fully wired it's a no-op scan followed by a Plan with every piece marked
skip; on a repo with drift it repairs exactly the pieces that need it.

Open work is the other half. When status reports `work_drift: true`, or the operator asks
to upgrade open tickets or dishes, run the pass in `UPGRADES.md`: it brings open tickets
and dishes up to the installed rules, with one confirmation, and records
`.brigade/upgrade.json` when done. Run it after the config repair, never instead of it.
