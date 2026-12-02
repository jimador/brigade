---
doc: quality_bar
schema: 1
dish: <dish-slug>
role: planner
model: <model id that wrote this file>
created: 2026-12-01T00:00:00Z
version: 1
station: media
dimensions:
  - id: integration
    title: Integration
    anchors:
      1: "The subject is plainly pasted on: edges, light or grain do not match the plate."
      2: "Mismatch in light or colour that a casual viewer notices."
      3: "Sits in the plate in most frames; one visible edge or colour slip."
      4: "Matches light, colour and grain; only a close look finds a seam."
      5: "Indistinguishable from footage shot in that place."
  - id: contact
    title: Contact and shadow
    anchors:
      1: "The subject floats or slides; no shadow where one belongs."
      2: "Contact points drift or shadows point the wrong way."
      3: "Contact holds in most frames; one slip or a soft shadow."
      4: "Contact and shadows hold throughout, with small softness."
      5: "Every touch, shadow and occlusion reads as real."
  - id: motion
    title: Motion and weight
    anchors:
      1: "Movement pops, stutters, freezes or slides."
      2: "Motion is visibly synthetic in most of the shot."
      3: "Mostly natural, with one hitch or a floaty moment."
      4: "Weight and follow-through read well; one soft spot."
      5: "Movement carries weight and timing like the reference."
  - id: character
    title: Character
    anchors:
      1: "The subject changes into someone else partway through."
      2: "Shape, markings or proportions drift visibly."
      3: "The same individual, with a small drift in one feature."
      4: "Consistent in every frame; a trained eye finds one wobble."
      5: "Unmistakably the same individual from first frame to last."
  - id: framing
    title: Framing
    anchors:
      1: "The subject is lost, cut off or tiny in frame."
      2: "The subject is small or the camera wanders."
      3: "Readable, with dead space or a restless camera."
      4: "The subject is big in frame and the camera is calm, with minor drift."
      5: "Every frame is composed on purpose and reads at phone size."
  - id: story
    title: Story beat
    anchors:
      1: "The shot does not land the beat the script asks for."
      2: "The beat is there but late, unclear or cluttered."
      3: "The beat lands, with a moment that drags or confuses."
      4: "The beat lands cleanly in its time."
      5: "The beat lands with clarity and a little surprise."
  - id: sound
    title: Sound
    anchors:
      1: "Dialogue is unclear, sync is visibly off, or levels jump."
      2: "Sound distracts: busy music, loud effects or loose sync."
      3: "Clear and in sync, with one level or mix slip."
      4: "Clean, in sync and on target, with restrained music and effects."
      5: "Sound carries the shot without ever being noticed."
references: []
blockers:
  - "The subject is missing in any frame."
  - "A visible matte edge or halo around the subject."
  - "A shortcut from the forbidden list: a moved, scaled or warped subject, a sprite, a frozen or dropped frame, minterpolate, or a still standing in for motion."
  - "An identity break: the subject stops being the same individual."
metric_gates:
  - { name: wer, threshold: { max: 0.1 } }
  - { name: sync_offset_ms, threshold: { min: -45, max: 45 } }
  - { name: identity_similarity, threshold: { min: 0.8 } }
  - { name: loudness_lufs, threshold: { min: -17, max: -15 } }
  - { name: true_peak_dbtp, threshold: { max: -1 } }
---

## How to use this bar

Copy this file into the dish folder before the plan is approved, fill `dish`, `model` and
`created`, and replace each anchor with what a 1 and a 5 look like for this project, ideally
pointing at a reference in `references` (a store id and a note). A change after the plan is
approved is a plan change: bump `version`.

Judges score both sides of a comparison on every dimension from 1 to 5 against these anchors.
Any blocker on a side loses the comparison for that side. Metric gates come from the media
metric ids, and a missing metric fails its gate.
