# Source adapter: Obsidian (vault markdown boards)

Implements the four source operations (see `TEMPLATE.md`) against markdown files in an
Obsidian vault. Same transport as `local.md` (`fs`) — Obsidian is the human UX (Dataview,
Templater, Tasks); Brigade reads frontmatter + body + `## Activity`.

## When to use

- Operator wants tickets in a personal knowledge vault (e.g. `~/vault/tickets/…`).
- Multi-repo **workspaces** (agent cwd at a non-git parent; each child is a git repo).
- No Notion/ClickUp for this workstream.

## Prerequisites

Config values (in `.brigade/config.md` and/or `~/.brigade/workspaces.md`):

- `source: obsidian`
- `transport: fs`
- `board_dir` — absolute path to **one** board folder
  (`~/vault/tickets/<workspace>/<project>/`), **or**
- `workspace_id` — when set, list/groom across every member board under
  `~/vault/tickets/<workspace_id>/` (see `sources/workspaces.md`).

Also: `user` (assignee name), status mapping (identity by default).

A board with no native status for `rework` uses the one mapped to `in_progress`; `merging` is
used only when `.brigade/config.md` maps it.

## Ticket file shape

One markdown file per ticket (Templater template: `tickets/_templates/ticket.md`):

```markdown
---
id: welcome
title: Welcome — acme/web board
status: backlog               # backlog|scoping|design|todo|in_progress|in_review|rework|merging|done|blocked
assignee: alex
kind: chore                   # feature|bug|chore|docs|research|contract
worker: ""                    # cook roster name; set only on dispatch
workspace: acme
project: assistant
repo: /path/to/acme/web
created: 2026-07-16
---

## Goal
…

## Activity

- 2026-07-16T00:00:00Z [planner] Board seeded.
```

Ignore underscore files (`_board.md`, `_workspace.md`, `_dashboard.md`) when listing tickets.

## Op 1 — List my tickets

Glob `<board_dir>/*.md` (or all member boards when `workspace_id` is set). Parse frontmatter;
filter `assignee == user` and cookable statuses (`todo` by default; include `backlog`/
`scoping`/`design` for grooming/design). Ticket key = `id` or filename stem.

## Op 2 — Read a ticket

Read the file: frontmatter = fields, body above `## Activity` = description, Activity =
thread.

## Op 3 — Update status

Edit `status` frontmatter. Confirm by re-read. Unknown status → fail with path + value.

## Op 4 — Post a comment

Append `- <ISO timestamp> [<author>] <text>` under `## Activity`. Take the timestamp from
`date -u +%Y-%m-%dT%H:%M:%SZ`, run just before you append, never from memory.

## UI samples (Designer)

Images live in the vault's attachment folder — read `attachmentFolderPath` from the vault's
`.obsidian/app.json` (default `attachments`) — under `<attachments>/tickets/<ticket-id>/<state-name>.png`.
The ticket embeds each with `![[<state-name>.png]]` inside `## UI samples` (SCHEMAS.md).
Copy files in; never move or delete an existing attachment. Re-read the ticket before
writing the section (the operator may be editing in Obsidian).

## Optional — Create a ticket

Write a new file; refuse overwrite. Prefer Templater from Obsidian for humans. `created:` is
the date part of `date -u +%Y-%m-%dT%H:%M:%SZ`.
A handoff follow-up sets `status: backlog`, the current ticket's `project`, and
`related: [<current ticket id>]`.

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

## Claim / Design rules

- **Cook path claim:** set `assignee` to the human operator, ensure `kind`, move `todo` →
  `in_progress`. On dispatch set `worker`.
- **Design swag:** never change `assignee` / `worker`; leave status in `design` (or
  `scoping` if gaps are product-only). Never promote to `todo` from a design pass.

## Adapter rules

- Re-read before write (operator may edit in Obsidian).
- Never commit vault tickets that contain secrets.
- Missing `board_dir` / unreadable frontmatter fails loudly with the exact path.
