---
doc: standin
schema: 1
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
id: tiny
summary: "A one-file calculator with a few functions left to write"
keeps:
  - "a function whose answer is easy to get half right"
drops:
  - "state on disk"
  - "more than one source file"
differs_on: "pure functions with hidden test cases"
score: graded
items: [1-sum, 2-ceiling, 3-free, 4-broken]
---

## What it is

A calculator module, calc.mjs, with four functions. Three of them throw until someone writes them; negate already works. Each item is one function to write. Items 2 to 4 are broken on purpose so the stand-in check has something to refuse.

## How it is judged

judge.sh loads calc.mjs from the build folder and calls the item's function on the cases in items/<item>/hidden/cases.json. passed is the number of cases that come back right; valid is 1 when the module loads and exports the function.
