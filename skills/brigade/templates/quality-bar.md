---
doc: quality_bar
schema: 1
dish: <dish-slug>
role: planner
model: <model id that wrote this file>
created: <ISO 8601 UTC time, such as 2026-07-04T03:10:00Z>
version: 1
station: <station-id>
dimensions:
  - id: <dimension-id>
    title: "<what this dimension judges, in one line>"
    anchors:
      1: "<what a 1 looks like: the reviewer stops on the defect at once>"
      2: "<what a 2 looks like>"
      3: "<what a 3 looks like: acceptable, with a defect a viewer notices>"
      4: "<what a 4 looks like>"
      5: "<what a 5 looks like: as good as the reference>"
references:
  - { id: r1, ref: "<store id, URL or repo path of a reference output>", note: "<what to look at in it>" }
blockers:
  - "<a defect that fails an output whatever it scores>"
metric_gates:
  - { name: <metric-name>, threshold: { min: <lowest-allowed>, max: <highest-allowed> } }
---

## How to fill this in

- Save the filled bar as `.brigade/dishes/<dish-slug>/bar.md`, or start from the station's
  `review.bar` and copy it there. Write it before the plan is approved.
- `station`: the station whose kinds define the metrics the gates name. Leave the line out to
  use the active station.
- One `dimensions` entry per thing a judge scores. Copy the entry for each one. Every anchor
  from 1 to 5 says what that score looks like, so two judges pick the same number.
- `references`: outputs that show the target. Leave the list empty (`references: []`) when
  there are none yet.
- `blockers`: defects that fail an output on sight. May be empty (`blockers: []`).
- `metric_gates`: each `name` is a metric from `brigade-config resolve --json`, under
  `kinds[].metrics[].name`. `threshold` is a number, a word, or `{ min, max }` with one or both.
  Empty (`metric_gates: []`) when nothing is measured.
- Record the bar in PLAN.md as `bar: bar.md` and `bar_sha256: <sha256 of the file>`
  (`shasum -a 256 bar.md`). Any later change is a plan change: bump `version`, record the new
  hash, and get the plan approved again.
- Check it with `brigade-validate bar.md`. Replace this section with your own notes.
