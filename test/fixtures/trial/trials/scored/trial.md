---
doc: trial
schema: 1
dish: sample
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
trial: scored
kind: prompt
design: "A packet numbers its steps"
fails_when: "A cook following numbered steps finishes fewer checks than one following today's"
properties:
  - { id: easy-half-answer, text: "a function whose answer is easy to get half right" }
factors:
  - { id: wording, levels: [plain, numbered] }
  - { id: tone, levels: [calm, urgent] }
layout: full
columns: []
standins:
  - { id: pair, path: ../../standins/pair, keeps: [easy-half-answer], drops: [state-on-disk], discriminates: yes }
models: [small, mid]
repeats: 2
judging: mechanical
min_effect: 0.15
cost: { tokens_per_run: 90000, approved_runs: 36, approved_at: 2026-12-06T14:20:00Z }
verdict: pending
confirmation: pending
---

## Design under trial

Whether numbering a packet's steps, or wording it urgently, changes how many checks a cook passes.

## Stand-ins

pair: a one-file list helper with two functions to write.

## Layout and cost

Two two-level factors, so every combination runs: 4 pilot runs and 32 main runs.

## Results

runs.jsonl holds every run, scored by hand so read's numbers are easy to check: numbering adds a
third of the checks, tone changes nothing, and pair/1-sum on mid scores full marks every time.

## Strain

None yet.

## Changed as a result

Nothing yet.

## Still open

Everything; the verdict has not been written.

## Verdict

Pending.
