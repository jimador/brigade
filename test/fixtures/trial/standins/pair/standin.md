---
doc: standin
schema: 1
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
id: pair
summary: "A one-file list helper with two functions left to write"
keeps:
  - "a function whose answer is easy to get half right"
drops:
  - "state on disk"
  - "more than one source file"
differs_on: "pure functions with hidden test cases"
score: graded
items: [1-sum, 2-max]
---

## What it is

A list helper module, calc.mjs, with sum and max left to write and count already working. Both items can tell a careful answer from a hasty one.

## How it is judged

judge.sh loads calc.mjs from the build folder and calls the item's function on the cases in items/<item>/hidden/cases.json. passed is the number of cases that come back right; valid is 1 when the module loads and exports the function.
