---
description: Upgrade open tickets, dishes and roadmaps, and re-render their HTML pages, to the installed brigade version's rules
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-config:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-roadmap:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-roadmap-view:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-plan-view:*)
---

## Context

- !`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-onboard" status --json`

## Task

Follow `skills/onboard/UPGRADES.md` (read the gap, inventory open work, plan, confirm once,
apply, verify and record) using the status above as the gap. When a pending entry touches `stations`, the inventory
also lists the personal, team and local station files with `brigade-config stations --json`.

Then run the busser sweep, step 7 of the pass, as its own step with its own approval: run
`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser" --all` (a dry run), show every would-remove,
kept and refused row grouped by dish, ask per dish with AskUserQuestion, and apply only the
dishes the operator approved, each with `--apply --from <its saved dry run> --record`. If `drift` is also true and
`board-config` is pending, finish that with `skills/onboard/SKILL.md` first.
