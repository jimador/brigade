---
doc: quality_bar
schema: 1
dish: acme-promo
role: planner
model: example-planner
created: 2026-11-30T10:00:00Z
version: 1
station: media
dimensions:
  - id: integration
    title: Integration
    anchors: { 1: "The subject floats over the plate.", 2: "Edges and light disagree.", 3: "Holds up at a glance.", 4: "One soft edge on close look.", 5: "Reads as one shot." }
  - id: motion
    title: "Motion reads as natural"   # a quoted title with a comment
    anchors:
      1: "Limbs pop or slide."
      2: "Visible stutter in most shots."
      3: "Mostly smooth."
      4: "Smooth; one soft spot."
      5: "Indistinguishable from the reference."
  - { id: framing, title: Framing keeps the subject readable, anchors: { 1: "Subject lost.", 5: "Every frame composed, on purpose." } }
blockers:
  - "A visible seam or flash at a cut"
---

## Notes

A made-up bar for the judge tests: two block style dimensions and one flow style one.
