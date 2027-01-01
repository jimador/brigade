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

Two passes run in separate contexts. The find pass hunts for defects through every lens. The
verify pass tries to refute each candidate. Only what survives is reported.

## The find pass

Read the changed code, the code it calls and the tests. Then go through each lens and try to
make the change fail:

- Correctness. Wrong results, broken invariants, unhandled states, off-by-one limits. Try to make the change return a wrong answer.
- Failure handling. Error paths, partial failure, retries, timeouts, cleanup. Make it fail halfway and check what is left behind.
- Security. Trust boundaries, untrusted input, injection, secrets, authorization. Attack it as a hostile caller.
- Concurrency. Races, ordering, shared state, re-entrancy, lost updates.
- Compatibility. Callers, stored data and public contracts that stop working. Run the old caller against the new code.
- Tests and evidence. Tests that pass for the wrong reason or never ran in the mode they name (theme, browser, locale), missing refusal and edge cases, claims in the pull request with no evidence behind them.
- Scope. Changes outside the stated purpose, dead code, leftovers, one layer doing two things.

Write each candidate in the finding format below. Keep candidates you are unsure of; the
verify pass decides.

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
