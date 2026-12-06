---
doc: trial
schema: 1
dish: sample
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
trial: packet-wording
kind: prompt
design: "A packet words its steps one per sentence and its contract as clauses"
fails_when: "A cook following the new wording skips a step more often than one following today's"
properties:
  - { id: easy-half-answer, text: "a function whose answer is easy to get half right" }
factors:
  - { id: steps_style, levels: [today, one-per-sentence] }
  - { id: contract_form, levels: [prose, clauses] }
  - { id: verify_loop, levels: [loop, once] }
  - { id: hazard, levels: [none, named] }
layout: L8
columns: [1, 2, 4, 7]
standins:
  - { id: pair, path: ../../standins/pair, keeps: [easy-half-answer], drops: [state-on-disk], discriminates: yes }
models: [small, mid]
repeats: 1
judging: mechanical
cost: { tokens_per_run: 90000 }
verdict: pending
confirmation: pending
---

## Design under trial

How a packet words its steps, its contract, its verify loop and its hazards.

## Stand-ins

pair: a one-file list helper with two functions to write.

## Layout and cost

Four two-level factors on L8; brigade-trial plan prints the run table and the cost.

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
