---
doc: trial
schema: 1
dish: sample
role: planner
model: claude-opus-5-5
created: 2026-12-06T14:00:00Z
trial: thin
kind: prompt
design: "A packet numbers its steps"
fails_when: "A cook following numbered steps finishes fewer checks than one following today's"
properties:
  - { id: easy-half-answer, text: "a function whose answer is easy to get half right" }
factors:
  - { id: wording, levels: [plain, numbered] }
layout: full
columns: []
standins:
  - { id: pair, path: ../../standins/pair, keeps: [easy-half-answer], drops: [state-on-disk], discriminates: yes }
models: [small]
repeats: 1
judging: mechanical
min_effect: 0.15
cost: { tokens_per_run: 90000, approved_runs: 4, approved_at: 2026-12-06T14:20:00Z }
verdict: pending
confirmation: pending
---

## Design under trial

Whether numbering a packet's steps changes how many checks a cook passes.

## Stand-ins

pair: a one-file list helper with two functions to write.

## Layout and cost

One two-level factor on one item and one model, one run per setting: 2 main runs and 2 confirm
runs, too few for read to estimate run-to-run noise.

## Results

runs.jsonl holds every run, scored by hand: numbered steps score 3/3 and plain steps 1/3, in the
main runs and in the confirmation alike.

## Strain

None yet.

## Changed as a result

Nothing yet.

## Still open

Everything; the verdict has not been written.

## Verdict

Pending.
