# Source adapter: local (a folder of markdown files)

Implements the four source operations (see `TEMPLATE.md`) against a plain directory of
markdown files — no service, no token. Use it for repos without a board, offline work, or
trying brigade before wiring Notion/ClickUp. Text files **are** the board. For Obsidian
vault dashboards, prefer `sources/obsidian.md` (same fs ops + workspace rules).

## Prerequisites

Config values (in `.brigade/config.md`):

- `board_dir` — the ticket directory (default `tasks/`; may be committed in the repo or
  live anywhere on disk). Absolute vault paths are fine.
- `user` — the operator's name as used in `assignee` frontmatter.
- Status mapping is identity by default:
  `backlog | scoping | design | todo | in_progress | in_review | rework | merging | done | blocked`.
  A board with no native status for `rework` uses the one mapped to `in_progress`; `merging` is
  used only when `.brigade/config.md` maps it.

One markdown file per ticket:

```markdown
---
id: auth-regression        # defaults to the filename without .md
title: Fix auth regression on token refresh
status: todo               # backlog|scoping|design|todo|in_progress|in_review|rework|merging|done|blocked
assignee: alex
kind: feature              # required before cook when the board uses kind
worker: ""                 # set on dispatch only
created: 2026-07-06
---

## Goal
...body per the ticket schema (SCHEMAS.md)...

## Activity

- 2026-07-06T18:40:00Z [planner] Split from "auth cleanup" during grooming.
```

`## Activity` is the comment thread: append-only, one `- <ISO timestamp> [<author>] <text>`
line per comment. Everything above it is the ticket body; grooming may rewrite it but the
`## Original request` section is always preserved.

Init smoke test: Op 1 (list) returns without error on `board_dir`.

## Op 1 — List my tickets

Glob `<board_dir>/*.md`, parse frontmatter, filter `assignee == user` and `status == todo`
(drop the status filter for the intake sweep; include `backlog`/`scoping`/`design` when
grooming or designing). Ticket **id/key** = the `id` frontmatter (or filename) — already
branch-safe kebab-case: `feat/auth-regression` delivery naming.

## Op 2 — Read a ticket

Read the file: frontmatter = fields, body = description, `## Activity` = the thread.

## Op 3 — Update status

Edit the `status` frontmatter key. Confirm by re-reading. An unknown status value in any
file is reported precisely (file + value), never skipped.

## Op 4 — Post a comment

Append a timestamped line to `## Activity` (create the section if missing). Never rewrite
existing Activity history. Take the timestamp from `date -u +%Y-%m-%dT%H:%M:%SZ`, run just before
you append, never from memory.

## UI samples (Designer)

Images live beside the board at `<board_dir>/assets/<ticket-id>/<state-name>.png`; the
ticket links each with a relative markdown image `![<state-name>](assets/<ticket-id>/<state-name>.png)`
inside `## UI samples` (SCHEMAS.md). Copy files in; never overwrite a different state's file.

## Optional — Create a ticket

Write a new file with the frontmatter above (slugified title as filename); refuse to
overwrite an existing file. `created:` is the date part of `date -u +%Y-%m-%dT%H:%M:%SZ`. Used by idea intake, grooming splits and handoff follow-ups. A
follow-up sets `status: backlog` and `related: [<current ticket id>]`.

Roadmap tickets (see `TEMPLATE.md` § Roadmap tickets) are created through this same op with
the board's word for `backlog` from the status mapping. They may carry these optional
frontmatter keys, all omitted when unused:

- `roadmap`: the roadmap slug the ticket belongs to.
- `node`: the roadmap node id inside that roadmap.
- `level`: the node's level, `epic`, `feature`, `story` or `task`.
- `epic`: the id of the epic the node sits under.
- `parent_ticket`: a wikilink to the parent node's ticket, such as `"[[ACME-1]]"`; left out on an epic.
- `blocked_by: ["[[id]]"]`: wikilinks to the tickets this ticket waits on. Bare ids are still read.
- `satisfies: [ids]`: the requirement ids (R-ids) this ticket delivers.
- `start`, `due`: ISO dates (`2027-01-04`) copied from the node when the roadmap has them.

## Claim / Design

- Cook path: set `assignee`, ensure `kind`, move `todo` → `in_progress`; set `worker` on
  dispatch.
- Design swag: never change assignee/worker; leave status in `design` or `scoping`.

## Adapter rules

- Re-read a file before writing it (the operator may have edited it).
- If `board_dir` is inside a git repo, ticket changes are ordinary diffs — commit them with
  the work. Never commit tickets containing secrets.
- A missing `board_dir` or a file without frontmatter fails loudly with the exact path.
