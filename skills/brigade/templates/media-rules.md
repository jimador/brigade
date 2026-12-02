# Media packet rules

The media station's own packet rules, numbered under `V`. They sit beside the universal P and
D rules in `DECOMPOSE.md` and never replace one. The Planner reads this file while drafting
every media packet and quotes the rules an item needs into its packet.

## V1. Fix a local defect locally

A defect in one region or a few frames gets the smallest fix at that place: a masked insert, a
local restore, a short re-time. Never re-generate the whole shot to fix a hand, and never change
a second thing while fixing the first.

## V2. Generate rather than fake

Motion and contact come from a generation or a render, never from a 2D trick. The forbidden
shortcuts:

- moving, scaling or warping the subject to fake motion or contact;
- sprites or cut-out stills pasted over the plate;
- frozen frames, held or repeated to hide a defect or pad a beat;
- dropped frames, cut out to hide a defect or fix timing;
- a still image panned, zoomed or cross-faded to stand in for motion;
- minterpolate, or any frame blending, to change the frame rate.

A packet that cannot reach its goal without one of these is blocked, not bent.

## V3. Declare the variables an experiment changes

Every challenger names what it changes and what it keeps. A single known defect is fixed with
one variable. A designed experiment may change several variables at once, but only the ones its
declared design lists; anything else changing is a failed review, whatever the result looks like.

## V4. Lock identity before motion

The subject's look (identity reference, keyframe, markings) is approved and locked before any
motion item that depends on it is planned. A motion item names the locked identity in its
`locks` and never re-rolls it.

## V5. Depth before breadth

Bring one shot to the bar before starting the next. A dish that opens many shots at once and
finishes none has spent its budget on drafts.

## V6. Measure, then correct in post

Timing and level problems (sync, drift, beat alignment, loudness) are measured first and fixed
by a bounded, deterministic correction (`sync-offset`, `beat-align`, a loudness pass), never by
re-generating and never by a hand tweak. A correction past its bound blocks the item.
