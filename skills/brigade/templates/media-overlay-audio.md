# Media overlay: audio

Added to the prompt for audio items: dialogue, effects and music beds.

- Restraint: dialogue first, sparse effects, music well under the voice.
- Hit the loudness target in the packet (about -16 LUFS integrated, true peak under -1 dBTP) with
  a measured loudness pass, and prove it with `brigade-media-check qa` metric lines.
- Put a music beat on a narration mark with `brigade-media-check beat-align` inside its stretch
  bound; never re-time by ear.
- When the packet asks for word error rate, run `brigade-media-check wer` against the script and
  paste the line, or the `unavailable` line when the local model is missing.
