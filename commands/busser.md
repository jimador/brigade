---
description: Clean up after finished dishes: dry run first, show what would go, apply only on your word
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser:*), Bash(${CLAUDE_PLUGIN_ROOT}/scripts/brigade-validate:*)
---

## Context

- !`"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser" --all`

## Task

The dry run above lists, for every finished dish, what the busser would remove and what it
keeps or refuses, with reasons. It changed nothing.

1. Show it as one table per dish that has rows: path, would remove / kept / refused, reason,
   size. Say which dishes are unfinished and were skipped, the total bytes that would be
   freed, and the disk budget line from `extra` (call out `budget_warning: true`).
2. Ask the user which dishes to clean, with AskUserQuestion. Apply only after the user says
   yes, and only for the dishes they named.
3. For each approved dish, save that dish's dry-run JSON to a scratch file outside the repo
   and run `"${CLAUDE_PLUGIN_ROOT}/scripts/brigade-busser" --dish <slug> --apply --from <file> --record`,
   then `brigade-validate` on the report path it prints as `recorded`.
4. Report what was removed, anything the apply kept because it changed since the dry run, and
   the bytes freed. Never remove anything by hand, and never offer a force flag.
