---
title: Installation
description: Install Brigade from the plugin marketplace, set it up in a repo, keep it updated, and bring open work up to a new version's rules.
---

This page covers what Brigade needs, how to install and set it up, and what to do after an update so tickets and dishes already in flight follow the new rules.

## Requirements

- **Claude Code** with plugin support. The live board pane (`/brigade-board`) also needs a Claude Code build that can load a plugin's hooks module, the code file a plugin runs inside the session. Every dish runs without it. [Troubleshooting](troubleshooting.md#the-brigade-tools-station-agents-or-station-guide-are-missing) shows how to check whether your build loads it.
- **git**, for worktrees, branches and landing.
- **Node**, for the helper scripts. They use only the Node standard library, so there is nothing to `npm install`.
- **python3**, for the git-hygiene guard hook.

Optional:

- **jq** unlocks `brigade-status --json`.
- **gh** lets Brigade open the pull request for you at handoff.

No MCP server is required. A Notion or ClickUp board is read through the session's MCP server when it has one, and through the REST API otherwise. The local and Obsidian boards are plain files.

## Install the plugin

```bash
claude plugin marketplace add jimador/brigade
claude plugin install brigade@brigade
```

Working from a local clone, pass the clone's path to `marketplace add` instead. To try Brigade for one session without installing it:

```bash
claude --plugin-dir /path/to/brigade
```

For environments without plugin support, `./install.sh --legacy` copies the `brigade` and `groom` skills into `~/.claude/skills` and eleven agent files, listed in `install.sh`, into `~/.claude/agents`. Set `CLAUDE_DIR` to copy into another folder. A legacy install has no hooks, no slash commands, no workflow scripts, and no helper scripts. `./install.sh --uninstall` removes the copies.

## Set up a repo

In each repo you want Brigade to work, start Claude Code and run:

```text
/brigade:onboard
```

Saying `set up brigade` does the same. Onboarding scans the repo, shows a plan of what it will create, asks one approval, then asks only for values it could not detect: the board source, your identity on it, and the verification gate commands. It writes `.brigade/config.md`, adds `.brigade/` to `.git/info/exclude`, records the installed plugin version in `.brigade/onboard.json`, and offers to add a short `## Brigade` section to `AGENTS.md`.

### The station question

Before the board questions, onboarding asks which station the project works as. A station is the kind of work the fleet does there; `code`, the built-in default, is today's fleet for software work, and the choices are the stations `brigade-config stations` lists. The answer goes into `.brigade/config.md` as `- station: <id>`.

When the folder is not inside a git work tree yet, the same round offers to run `git init` with one empty commit on your main branch, so the fleet can use worktrees. It runs only after you approve the plan, never from the session-start hook, and never edits your git config. When the station you pick lists `storage.patterns`, onboarding also offers to write them into a `# brigade store` block in `.gitignore`, so large outputs never enter git.

Onboarding is safe to run again. On a repo that is already wired it changes nothing; on a repo with a missing or broken piece it repairs only that piece, and it never replaces a `.brigade/config.md` you edited by hand. It creates no commits and no branches, apart from the empty first commit when you agree to a new repo.

The [Quickstart](quickstart.md) walks through a first setup with a local board, and [Sources](sources.md) covers Notion, ClickUp and Obsidian.

## Update the plugin

```bash
claude plugin update brigade@brigade
```

Then restart Claude Code. A running session keeps the copy it loaded, so an update does nothing until the next session starts.

On the first session after an update, the upgrade check runs first at session start, before anything else the hook prints, so its notice is the first thing the session reads. It compares the installed version with the one recorded in the repo. It fixes the mechanical pieces itself (the git exclusion and the version record) and tells you when something needs you:

- `Setup incomplete`: run `/brigade:onboard` to finish the board config.
- `Open work predates brigade ...`: run `/brigade:upgrade`, described next.

## Upgrade open work across versions

An update changes the rules, not the files already on disk. A ticket groomed or a plan written under an older version may be missing something the new version expects. `/brigade:upgrade`, or saying `upgrade my open work`, brings open work up to the installed version's rules.

Open work means board tickets that are not `done`, dishes under `.brigade/dishes/` that still have an unfinished item or no acceptance verdict yet, and roadmaps under `roadmap_dir`. Their HTML pages are refreshed too: each `roadmap.html` and dish `plan.html` names the plugin version that drew it, and a page an older version drew is re-rendered through its script, never edited by hand. A roadmap is edited only to fix validation or check errors, never re-planned. Finished work is never touched.

### The upgrade ledger

Each plugin version that changes what open work should contain gets an entry in the ledger, [`skills/onboard/UPGRADES.md`](../skills/onboard/UPGRADES.md), newest first. An entry has:

- **touches:** what it changes. `none` means the version changed procedure only, so open work picks it up at its next phase and nothing is edited. Otherwise it names any mix of `tickets`, `dishes`, `roadmaps` and `stations`. `stations` means the station files you keep: `~/.brigade/config-<id>.json` for yourself, `brigade.config-<id>.json` at the repo root for a team, and `.brigade/config.local-<id>.json` for one repo, each with its optional guidance file. The pass lists them with `brigade-config stations`.
- **find:** a content check that spots the artifacts needing the change, for example a plan missing a section. It looks at what the file says, never at a version number, so running the pass twice changes nothing the second time.
- **change:** the edit to make on each match.

### What the pass does

1. **Reads the gap.** It takes the version your open work was last upgraded to (from `.brigade/upgrade.json`) and lists every ledger entry above it that touches work. A repo that was never upgraded, or is several versions behind, walks every one of those entries, oldest first.
2. **Inventories open work.** It lists your open tickets through the board's adapter, your unfinished dishes and your roadmaps, validates each open plan, validates and checks each roadmap, and lists the stale pages with `brigade-onboard stale-pages`. Pages written somewhere else with `--out` are not found; re-render those yourself.
3. **Plans.** Each entry's `find` runs against that inventory, and every match becomes one row: the artifact, the version, the change. Items a cook or inspector is working right now get only frontmatter edits, with the rest deferred until they settle.
4. **Confirms once.** You see the whole table and say yes once. With nothing to change, it says so and asks nothing.
5. **Applies.** Dish and roadmap files are edited directly, and each stale page is re-rendered with the command listed for it. Tickets are edited only through the board's adapter, each with one activity comment naming the version.
6. **Verifies and records.** It re-validates every touched dish and roadmap, re-checks every touched roadmap, re-reads every touched ticket, and records the installed version so the reminder stops. A failed row stops the record until it is fixed.

The pass edits artifacts only. It never claims a ticket, changes a status or assignee, dispatches a cook, lands, or hands off.

### The busser sweep

The upgrade ends with its own step, separate from the ledger rows and asked on its own. For a repo already running Brigade it runs `brigade-busser --all` as a dry run over past finished dishes and shows every row, kept and refused ones included. You approve per dish; only approved dishes are swept with `--apply --record`. This is the one exception to "finished work is never touched", and it has its own approval. Fresh installs skip it: the plugin ships the `brigade-busser` agent, the legacy `install.sh` copies `brigade-busser` too, and `/brigade:onboard` lists the busser among what it sets up.

## Next

- [Concepts](concepts.md): the nouns Brigade uses.
- [Configuration](configuration.md): settings layers and keys.
- [Troubleshooting](troubleshooting.md): when setup or a run goes wrong.
