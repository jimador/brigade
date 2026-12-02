---
title: Stations
description: Set Brigade up for a kind of work other than code, and see what changes and what never does.
---

Brigade was built to cook code. A station lets the same fleet work on another kind of task,
such as planning documents or a holiday light show, with the agents, checks and handoff that
suit that work. If you never set a station, nothing changes: every dish runs as the built-in
`code` station, which is today's fleet exactly.

## What a station holds

A station is a named block of settings. It can say:

- which **kinds** of work item it has, and which agent cooks each kind
- what proves an item of each kind done (its **gate**) and what counts as evidence
- which kinds start on the stronger model, and what makes a kind hard
- what a **work packet** looks like, and the station's own packet rules and size limits
- what you review at **handoff**, and the one apply step you run yourself afterwards
- settings that only this station cares about

The full field list lives in
[`skills/brigade/STATIONS.md`](../skills/brigade/STATIONS.md). `brigade-config profile-fields`
prints every accepted field name.

## Defining one

A station is a profile of your normal [config](configuration.md#stations): a file named
`config-<id>.json` next to a config file you already have, holding only the settings that
change for that kind of work, plus an optional `config-<id>.md` with guidance for the Planner.
Put a station in your home folder to use it in every repo, `~/.brigade/config-planning.json`:

```json
{
  "kinds": [{ "id": "plan-doc", "agent": "brigade:brigade-cook", "gate": ["./scripts/check-plan"] }]
}
```

Commit it at a repo root as `brigade.config-planning.json` to share it with your team. Tune it
for one repo in `.brigade/config.local-planning.json` without restating it:

```json
{ "kinds": [{ "id": "plan-doc", "heavy": true }] }
```

Files for the same station merge, and kinds merge by `id`, so the local file adds `heavy` and
keeps the agent and gate. Brigade checks the merged result as a whole, so a kind left with no
agent or no gate fails `brigade-config doctor`.

The plugin ships two stations you can use as they are or copy: `java` (Maven, with the
wrapper when the repo has one) and `python` (uv, pytest and ruff). Both only add to code.

## Picking one

The first of these wins: `--station <id>` on a `brigade-config` command, the
`BRIGADE_STATION` environment variable, and a `station` key in your config. That key can come
from `- station: <id>` under `## Repo` in `.brigade/config.md`, your global file, the
**Default station** row in the plugin's `/config` menu, the team file or your local file, with
later ones winning. With none of them, the station is `code`. The menu lists the stations the
plugin ships; pick a team's own station in a config file.

A plan names its station with `station: <id>` in its frontmatter, and a single plan item can
name its own, such as `station: java` for the one Java item in a dish that is otherwise
Python. That item gets its packet, gate and evidence from its own station; every other item
uses the dish's.

```bash
brigade-config stations                # the stations you have, their files, and the active one
brigade-config station show java       # one station's values, each with where it came from
brigade-config resolve --origins       # everything, with the source and file behind each value
brigade-config doctor                  # checks every station file and the merged result
```

Everything in Brigade reads station values from `brigade-config`, never from your files
directly.

## How a dish changes

- **Routing.** Each plan item's `kind` picks its agent and gate from the station. One dish can
  mix kinds. Items with no kind run as they do today.
- **Packets.** Packets follow the universal packet rules plus the station's own, and the
  station's packet template replaces the code-only parts of the standard one. The cook and
  inspector skip their code-only steps.
- **Hard work.** A kind can start on the stronger model (`heavy: true`) or list its own
  `triggers`; the Planner marks matching items heavy.
- **Handoff.** You see what the station says to review. If the station has an apply step, you
  get its recorded dry run and the command, and you run it. The fleet never applies work to the
  world.

## What never changes

- You still have exactly two checkpoints: approve the plan, review the handoff.
- Every item still passes the inspector, with real command output as evidence. No station can
  skip the acceptance pass or the evidence requirement.
- Work still lives in git, and every cook works in its own worktree. The `worktreeRoot`
  setting picks where worktrees go (default `.brigade/worktrees`).

## Extras in Claude Code

Claude Code sessions with Brigade's hooks module get a few extras on top of the scripts. Codex
and older builds work the same without them.

- **Station guide.** When your repo's station is not `code` and has a `config-<id>.md`, the
  brigade skill loads with that guidance already appended, so the Planner reads it once.
- **Inline agents.** A kind can define its agent in the station file with `agentSpec` instead of
  shipping an agent file; the module registers it when the session starts.
- **Guards.** Subagents may not force-delete branches, force-remove worktrees or `git clean -fdx`,
  and a station's `toolGuard` (such as the media station's local-only privacy) is enforced for
  every subagent.
- **Jobs.** While a dish is open the status line shows `station: <id>, <n> jobs`, and the session
  is told once when each long job ends.
- **Typed tools.** `mcp__brigade__brigade_config`, `mcp__brigade__brigade_station` and
  `mcp__brigade__busser_dry_run` answer with the same JSON as the scripts, read-only.

## Onboarding and cleanup

`/brigade:onboard` offers the stations you have and records your pick. In a folder with no git
yet, it offers `git init` and waits for your yes.

The busser cleans up after finished dishes on every station: merged worktrees and branches and
dish scratch. It always shows a dry run first and never removes dirty or unmerged work.
