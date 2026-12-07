---
doc: trial
schema: 1
dish: sample
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
trial: one-factor
kind: interface
design: "A station override names only the fields it changes"
fails_when: "A station has to restate a field it does not change"
properties:
  - { id: easy-half-answer, text: "a function whose answer is easy to get half right" }
factors:
  - { id: set-shape, levels: [whole-kind, fragment] }
layout: full
columns: []
standins:
  - { id: pair, path: ../../standins/pair, keeps: [easy-half-answer], drops: [state-on-disk], discriminates: yes }
models: [mid]
repeats: 1
judging: mechanical
cost: { tokens_per_run: 90000, approved_runs: 8, approved_at: 2026-12-06T14:20:00Z }
verdict: pending
confirmation: pending
---

## Design under trial

Whether a station override names only the fields it changes.

## Stand-ins

pair: a one-file list helper with two functions to write.

## Layout and cost

One two-level factor, so every combination runs.

## Results

None yet.

## Strain

None yet.

## Changed as a result

Nothing yet.

## Still open

Everything; the trial has not run.

## Verdict

Pending.
