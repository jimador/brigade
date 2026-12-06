---
doc: standin
schema: 1
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
id: has-prompt
summary: "A stand-in that holds a file a plugin eval would run"
keeps:
  - "a function whose answer is easy to get half right"
drops:
  - "state on disk"
  - "more than one source file"
differs_on: "pure functions with hidden test cases"
score: graded
items: [1-sum]
---

## What it is

A stand-in that should never be checked: it holds a prompt.md, which a plugin eval would pick up as an eval case.

## How it is judged

It is refused before any item is built or judged.
