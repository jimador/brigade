---
doc: standin
schema: 1
role: planner
model: claude-opus-5-5
created: 2026-12-06T20:57:02Z
id: queue-on-disk
summary: "A job queue that keeps its state in one JSON file"
keeps:
  - "state on disk that two calls both change"
  - "a rule that only shows when two settings combine"
drops:
  - "network calls"
  - "more than four source files"
differs_on: "stateful library with persisted state"
score: graded
items: [1-retry-budget, 2-resume-after-crash]
---

## What it is

A tiny job queue library, `jobq`, that keeps its whole state in one JSON file and has one source file and one test file. `build.sh` writes it into an empty folder and commits it. Each item asks for a change where two rules have to hold at once: retries whose wait doubles while a waiting job never blocks a ready one, and crash recovery that keeps a job's place in line and treats the lease boundary as expired.

## How it is judged

`judge.sh <item> <build folder>` copies the build, runs the item's hidden tests against it, and prints `<item> valid=<0|1> passed=<k> total=<n>`. The score is graded: k of n hidden tests passed, 8 for `1-retry-budget` and 7 for `2-resume-after-crash`. A build whose `src/queue.js` does not load, or whose test file cannot run as a whole, is `valid=0` with no tests passed. Each item's `reference/` scores n of n and its `weak/` scores less.
