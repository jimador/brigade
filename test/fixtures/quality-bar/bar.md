---
doc: quality_bar
schema: 1
dish: acme-teaser
role: planner
model: claude-opus-5-5
created: 2026-11-30T10:00:00Z
version: 1
station: acme-render
dimensions:
  - id: motion
    title: Motion reads as natural
    anchors:
      1: "Limbs pop or slide; the eye stops on it at once."
      2: "Visible stutter in most shots."
      3: "Mostly smooth, one shot with a visible hitch."
      4: "Smooth throughout; a trained eye finds one soft spot."
      5: "Indistinguishable from the reference clip."
  - id: framing
    title: Framing keeps the subject readable
    anchors: { 1: "Subject cut off or lost.", 2: "Subject often off centre of interest.", 3: "Readable, with dead space.", 4: "Clean framing, minor drift.", 5: "Every frame composed on purpose." }
references:
  - { id: r1, ref: "store:0f3a9c", note: "Reference reel, shot 2 is the motion target" }
blockers:
  - "A visible seam or flash at a cut"
  - "Audio out of sync by more than two frames"
metric_gates:
  - { name: loudness_lufs, threshold: { min: -16, max: -12 } }
  - { name: black_frames, threshold: { max: 0 } }
---

## Notes

Written before the plan was approved. A change after approval is a plan change.
