# Media overlay: comp

Added to the cook prompt for comp items: compositing a generated element over a plate with a
script (mattes, masks, colour match, grain).

The forbidden shortcuts for comp. Any of these fails the item, whatever the result looks like:

- moving, scaling or warping the subject to fake motion or contact;
- sprites or cut-out stills pasted over the plate in place of generated or rendered motion;
- frozen frames, held or repeated to hide a defect or pad a beat;
- dropped frames, cut out to hide a defect or fix timing.

- Match light, colour and grain numerically (the packet's targets), and keep matte edges tight;
  a halo is a blocker on the quality bar.
- Work from scripts, masks and metric output only. Never open an image or video file to judge
  it yourself.
- Run `brigade-media-check qa` on the output and paste every metric line.
