# Media overlay: assembly

Added to the cook prompt for assembly items: cutting approved shots, sound and titles into the
finished piece with a script (ffmpeg, an edit list, a subtitle file).

- Work only from the edit list, the store ids in the packet and the metric lines the checks
  print. Never open an image or video file to look at it; the judgement of how it looks belongs
  to the critics.
- Cut on the marks the packet gives. Never trim, hold or repeat frames to fix timing: a timing
  problem is measured and corrected with `sync-offset` or `beat-align` inside its bound (V6).
- Keep the frame rate, size and pixel format the packet names through the whole chain, and never
  use minterpolate.
- Run `brigade-media-check qa <output> --spec <spec>` on the result and paste every metric line.
