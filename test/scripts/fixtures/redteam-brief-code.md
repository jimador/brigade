---
doc: red_team_brief
schema: 1
role: planner
model: brigade-pr
created: <created>
head: <head>
range: main...<head>
lenses: [correctness, failure, security, concurrency, compatibility, tests, scope]
---
# Red-team review brief

Range: `main...<head>`. Review only this range. Do not edit any file.

The passes run in separate contexts. The find pass hunts for defects through every lens, and the
review pass reads the change cold for what bug hunting leaves out. The verify pass tries to refute
each candidate. Only what survives is reported.

## The find pass

Read the changed code, the code it calls and the tests. Then go through each lens and try to
make the change fail:

- Correctness. Wrong results, broken invariants, unhandled states, off-by-one limits. Try to make the change return a wrong answer.
- Failure handling. Error paths, partial failure, retries, timeouts, cleanup. Make it fail halfway and check what is left behind.
- Security. Trust boundaries, untrusted input, injection, secrets, authorization. Attack it as a hostile caller.
- Concurrency. Races, ordering, shared state, re-entrancy, lost updates.
- Compatibility. Callers, stored data and public contracts that stop working. Run the old caller against the new code.
- Tests and evidence. Tests that pass for the wrong reason or never ran in the mode they name (theme, browser, locale), missing refusal and edge cases, claims in the pull request with no evidence behind them.
- Scope. Changes outside the stated purpose, dead code, leftovers, one layer doing two things. Docs, help text and messages that still describe the old behavior.

Write each candidate in the finding format below. Keep candidates you are unsure of; the
verify pass decides.

## The review pass

Read the change cold, in the changed code only, not code the range does not touch. Read the repo's
own agent instructions first (CLAUDE.md, AGENTS.md, and any in the folders the range touches): a
broken rule there is a candidate. Read the range's commit messages for intent only. What a
ruling below or a decision record older than the range settled is not a finding. Go through every lens above, then
these four:

1. Missing tests. Name the new branch, case or failure path that no test drives, and the test that
   would. Search the tests for that behavior first, and say what you searched for.
2. Bugs. Name the input or state that gives a wrong result, and prove it where you can without
   changing a file.
3. Missing or stale docs. A public type or non-obvious function that does not say why it is there,
   a doc that describes the old behavior, a user-facing message that is now wrong.
4. Patterns. Search for a helper, convention or pattern the repo already has for what the change
   does by hand, and say what you searched for. If that pattern is itself poor (a known
   anti-pattern, a cause of past bugs, a workaround for a problem that is gone), do not ask the
   change to copy it: name it, where it lives and the better one as a `note` marked pre-existing,
   so it becomes its own ticket.

Leave style and taste out: report only what you would hold a PR for, and pre-existing patterns. An
`error` or a `warning` names who is harmed and how; without that it is a `note` or nothing.
Write each candidate in the finding format below; the verify pass decides. When the range is too
large to read in full, take the riskiest areas first, each with its tests. End with a `Not read:` list of every changed
file or folder you did not read, or `Not read: nothing`. Say `CLEAN` only when you found nothing
and that list is empty.

## The verify pass

For each candidate, in a fresh context:

1. Try to refute it from the source: the guard that already prevents it, the caller that
   never reaches it, the test that already covers it.
2. When it survives, prove it with the smallest thing that shows the defect: a failing test,
   a command and its output, or a trace through the code with file and line at each step.
3. Mark it `reproduced` (a test or command shows it) or `traced` (a code trace shows it),
   or drop it as refuted.

Deduplicate findings that share one cause. Label a defect that predates the range as
pre-existing.

## The finding format

```text
error[review:rule-name]: one line stating the defect
  --> path/to/file:42
  trigger: the input or state that causes it
  impact: what goes wrong for a caller or a user
  help: the change that fixes it
  evidence: reproduced by <test or command>, or traced through <file:line, file:line>
```

`rule-name` is the name of the repository rule the defect breaks, otherwise a short kebab-case name.

Severity: `error` (blocks merge), `warning` (fix it, or record a decision), `note` (advice only).
