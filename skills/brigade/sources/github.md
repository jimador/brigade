# Source adapter: GitHub Issues

Implements the four source operations (see `TEMPLATE.md`) against GitHub Issues using
issues and labels only. Does not depend on GitHub Projects (v2), so `project` and
`read:project` token scopes are not required.

Two transports, picked once at init and recorded in `.brigade/config.md`:

- **`gh` (default):** the `gh` CLI authenticated to the target GitHub account (`repo` scope).
  Never echo tokens, never write credentials to disk.
- **`mcp` (optional):** a GitHub MCP server in the session. Map each operation under
  `mcp_tool_map` in `.brigade/config.md`; the `gh` commands below are the specification for
  what each MCP call must accomplish.

## Prerequisites

Config values (in `.brigade/config.md`):

- `source: github`
- `transport: gh` (or `mcp`)
- `database_id: <owner/repo>` — the issues repository, e.g. `jimador/knowledge-base`
  (works even when the code lives in another repository such as `embabel-agent`).
- `user: <github-login>` — the human operator's GitHub username, e.g. `jimador`.
- Optional `area_label: area:<repo>` — when one issues repo tracks multiple code repos,
  filter and tag issues with this label (e.g. `area:embabel-agent`).

Status mapping (abstract → native label, or `closed` for `done`):

- `backlog`: `""` (open issue with no status label)
- `scoping`: `status:scoping`
- `design`: `type:design`
- `todo`: `status:todo`
- `in_progress`: `status:in-progress`
- `in_review`: `status:in-review`
- `rework`: `status:in-progress` (a board without a separate rework label uses `in_progress`)
- `done`: `closed` (issue state closed; active `status:*` labels removed)
- `blocked`: `status:blocked`

Verify the active `gh` account and repo access once at init (smoke test):

```bash
gh auth status
gh issue list -R "$REPO" --limit 1 --json number,title,state
```

If `gh auth status` is on the wrong account (e.g. a work account instead of `user`), switch
accounts before writing. If a mapped label does not exist on `$REPO`, create it once with
`gh label create` — `gh issue edit --add-label` fails loudly on unknown labels.

## Op 1 — List my tickets

```bash
# Open issues assigned to $USER (add --label "$STATUS_LABEL" and/or --label "$AREA_LABEL" as configured)
gh issue list -R "$REPO" --state open --assignee "$USER" \
  --json number,title,labels,state \
  | jq -r '.[] | "\(.number)  \(.title)"'
```

Ticket **id** = the issue number (e.g. `42`). Ticket **key** for branch names = `gh-<number>`
(branch-safe, e.g. `brigade/gh-42/fix-login`).

Intake sweep variant: drop the `--label "$STATUS_LABEL"` filter (or pass `--state open`
without `--assignee` when triaging unassigned issues).

## Op 2 — Read a ticket

```bash
gh issue view "$ISSUE_NUMBER" -R "$REPO" \
  --json number,title,body,state,labels,assignees,comments,url \
  | jq '{
      number,
      title,
      state,
      url,
      assignees: [.assignees[].login],
      labels: [.labels[].name],
      body,
      comments: [.comments[] | {author: .author.login, createdAt, body}]
    }'
```

## Op 3 — Update status

Re-read the issue first so you know its current state and labels.

- **Moving to `done`:** close the issue and clear any active `status:*` labels.

```bash
gh issue close "$ISSUE_NUMBER" -R "$REPO"
gh issue edit "$ISSUE_NUMBER" -R "$REPO" \
  --remove-label "status:todo" \
  --remove-label "status:in-progress" \
  --remove-label "status:in-review" \
  --remove-label "status:blocked" 2>/dev/null || true
gh issue view "$ISSUE_NUMBER" -R "$REPO" --json state,labels \
  | jq '{state, labels: [.labels[].name]}'
```

- **Moving to an open status (`todo`, `in_progress`, `in_review`, `blocked`, etc.):** reopen
  if closed, remove the other mutually exclusive `status:*` labels, and add the mapped
  native label. Confirm by re-reading.

```bash
# Reopen only if currently CLOSED
gh issue edit "$ISSUE_NUMBER" -R "$REPO" \
  --remove-label "status:todo" \
  --remove-label "status:in-progress" \
  --remove-label "status:in-review" \
  --remove-label "status:blocked" 2>/dev/null || true
gh issue edit "$ISSUE_NUMBER" -R "$REPO" --add-label "$NATIVE_LABEL"
gh issue view "$ISSUE_NUMBER" -R "$REPO" --json state,labels \
  | jq '{state, labels: [.labels[].name]}'
```

Confirm the echoed `state` and `labels` match the target status. A mismatch or missing
label error means the repo labels or `.brigade/config.md` mapping need fixing — do not
retry blindly.

## Op 4 — Post a comment

```bash
gh issue comment "$ISSUE_NUMBER" -R "$REPO" --body-file - <<'EOF'
$COMMENT_TEXT
EOF
```

Comments are read by humans on GitHub: plain language, what/why/how-verified, no local
paths, no brigade jargon, no secrets. GitHub stamps each comment; any timestamp written
inside the body comes from `date -u +%Y-%m-%dT%H:%M:%SZ`, never from memory.

## Claim / Unclaim

- **Claim:** assign `$USER`, add the `in_progress` label (if present on the repo), and
  reference `<owner>/<repo>#<number>` in commits and PRs (e.g. `jimador/knowledge-base#42`).

```bash
gh issue edit "$ISSUE_NUMBER" -R "$REPO" --add-assignee "$USER"
# Optional when status labels are configured:
# gh issue edit "$ISSUE_NUMBER" -R "$REPO" --add-label "$IN_PROGRESS_LABEL"
gh issue view "$ISSUE_NUMBER" -R "$REPO" --json assignees,labels \
  | jq '{assignees: [.assignees[].login], labels: [.labels[].name]}'
```

- **Unclaim:** remove `$USER` from assignees (and remove the `in_progress` label if set).

```bash
gh issue edit "$ISSUE_NUMBER" -R "$REPO" --remove-assignee "$USER"
# Optional when status labels are configured:
# gh issue edit "$ISSUE_NUMBER" -R "$REPO" --remove-label "$IN_PROGRESS_LABEL"
gh issue view "$ISSUE_NUMBER" -R "$REPO" --json assignees,labels \
  | jq '{assignees: [.assignees[].login], labels: [.labels[].name]}'
```

## Optional — Create a ticket

```bash
gh issue create -R "$REPO" \
  --title "$TITLE" \
  --label "type:ticket" \
  --assignee "$USER" \
  --body-file - <<'EOF'
$BODY
EOF
```

Add `--label "$AREA_LABEL"` when targeting a specific repository, or `--label "type:bug"` /
`--label "type:design"` as appropriate.

Roadmap tickets (`TEMPLATE.md` § Roadmap tickets) use this same op as top-level issues,
never sub-issues; parent, blockers, and dates live in the `## Context` marker line.

## Known gotchas

- **Issues and labels only:** this adapter intentionally avoids GitHub Projects v2
  APIs so it works with standard `repo` scope tokens.
- **Account guard:** always confirm `gh auth status` matches `user` before mutating issues.
- **Missing labels fail loudly:** `gh issue edit --add-label` errors if a label does not
  exist in `$REPO`. Create the repo's label set once at init.
- **Cross-repo references:** when code lives in another repo, use the full
  `<owner>/<repo>#<number>` form in commits and PR bodies so GitHub links the issue.
