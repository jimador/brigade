# Media station notes

Seed lessons for the media station that its rules do not already state. The rules cover the
rest: fix a local defect locally (V1), generate rather than fake (V2), declare the variables an
experiment changes (V3), lock identity before motion (V4), depth before breadth (V5), and measure
then correct in post (V6). The Planner reads these with the rules and quotes what an item needs.

## Frame the subject big and keep the camera calm

Short vertical video is watched small. A subject that fills a good part of the frame and a
camera that barely moves read better than a wide, busy shot, and they give generation less to
get wrong.

## Go from 16 to 24 fps by frame interpolation, never minterpolate

Generated clips often come out at 16 fps. Raise them to 24 with a frame interpolation model and
check the result with `brigade-media-check qa`. ffmpeg's minterpolate smears and warps motion,
and the qa check fails any recipe command that uses it.

## Restraint in sound

Clear dialogue first, then sparse effects, then music well under the voice. Hit the loudness
target (about -16 LUFS integrated, true peak under -1 dBTP) instead of pushing level, and let a
beat land on a narration mark with `beat-align` rather than a busier track.

## Check disk before downloads

Models and generated frames fill a disk quickly. Check free space against the station's
`storage.minFreeGb` and the disk budget before any model download or long run, and clear
scratch through the busser rather than by hand.
