---
description: Review a branch, PR, or commit range along the configured dimensions (advisory, tier-scaled)
argument-hint: "[branch|range|PR] [--ids <id,...>] [--folder <path>] [--tier star]"
---

Arguments: $ARGUMENTS

Resolve the input ref: the first non-flag argument, else ask (unless `--ids` or `--folder` is
given: see Outputs reviews below). Resolve the tier: an
explicit `--tier <star>` flag wins; otherwise `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" resolve --json`'s
`.config.tier`. Resolve `mainLine`: that same call's `.config.mainBranch`; if unset, fall
back to `git symbolic-ref --short refs/remotes/origin/HEAD` (strip the `origin/` prefix),
then to `main` if even that fails.

Infer the input kind from the ref: contains `..` → `range`; a bare number, `#<number>`, or
a URL ending in a PR/issue number → `pr`; anything else → `branch`. Resolve `reviewSlug`
with `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" review-key <ref>`. It lowercases the ref and collapses every run
outside `[a-z0-9]` to a single `-`, trimmed of leading/trailing `-`
(`feature/Foo_Bar` → `feature-foo-bar`, `123` → `123`,
`main..feature/x` → `main-feature-x`).

Before building the Workflow args, run `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-risk"
--json` over the resolved input's changed files: `--range <mainLine>...<ref>` for branch,
`--range <ref>` for range, `--files` from `gh pr diff --name-only <n>` for pr (no fetch
needed yet). If escalate, bump `tier` one level (capped at three-star), note categories.

**Outputs reviews.** `--ids <id>[,<id>...]` and `--folder <path>` review stored outputs
(renders, recordings, metric files) instead of a git ref. Either flag makes it an outputs review,
and both may be given together. Then skip the input-kind inference and `brigade-risk` (there are
no changed files), and:

- Build `input: { kind: "outputs", ids: [<id>, ...], folder: "<path>" }`, leaving out whichever
  was not given. Ids are stored object ids (letters, digits, `.`, `_`, `:` and `-`). A
  relative folder is read from the repo root.
- Add `storeRoot`: the path `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" get store.root`
  prints. When the folder sits inside a dish folder, also add `dishDir`: that dish's absolute
  `.brigade/dishes/<dish-slug>` path. A folder outside both is refused before any reviewer runs.
- Resolve `reviewSlug` with `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-coord" review-key
  outputs-<first id, else the folder's last segment>`.

The workflow lists the files without opening them, then reviews them through the active
station's `review.lenses` when it has any, otherwise the eight dimensions. With the station's
`review.outputsRead: metadata`, media files (video, audio, images) are listed as "not read:
metadata only" and no reviewer opens them. The report records `input: { kind: outputs, ref }`
and `range: none`. See docs/reviews.md for the details.

Acquire coordination key `review-<reviewSlug>` as `claude` before creating the review
worktree or report. If held, stay read-only and report the holder. Retain the owner token
and release it on every exit path after Workflow cleanup, including Resolve failures.

Build args (may be passed as a JSON string): `{ repoRoot, now, tier, mainLine, reviewSlug,
input: { kind, ref }, boardConfigured, overrides, promptOverrides }` — `overrides` is the
`config` object from `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" resolve --json` (passing the whole resolve output also
works — the script unwraps `.config`), `promptOverrides` is `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config" prompts --json`.
`boardConfigured` is true when `.brigade/config.md`'s `## Source` section has a
`database_id` set (a ticket board this review's context probe and board-mirror comment can
use), false otherwise.

Invoke the Workflow tool by name, `name: "brigade:brigade-review"`, the same as every other
brigade workflow. Never pass a `scriptPath` into the plugin cache — the tool rejects paths
outside the directories the session can read.

On return: if `error` is set, the Resolve phase failed before anything else ran — report it
verbatim, release the review lease, and stop. Otherwise present, in order: finding counts by severity (`counts`), the
context tier (bare/documented/tracked) and its disclosure line from the written report's
`## Context disclosure` section, the top 3-5 findings by severity, and the report path
(`reportPath`, under `.brigade/reviews/<reviewSlug>/report.md`). Close by reminding the
user these findings are **advisory only** — no PASS/FAIL gate — and are packet-shaped
(files, fix direction, verify hint) so any of them can be dispatched later as a cook packet
through `brigade-execute`, unchanged. Release the review lease before returning.
