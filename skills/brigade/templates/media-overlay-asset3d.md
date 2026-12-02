# Media overlay: asset3d

Added to the cook prompt for asset3d items: building or fixing a 3D asset with headless Blender
(`blender --background --python <script>`) for use as a guide.

- The asset is a guide for generation (depth, pose, silhouette), not a final render. Never render
  frames for delivery, and keep any preview to what the packet names.
- Take the `blender` lease before you start Blender and release it when you finish; only one
  Blender runs at a time.
- Write the Blender script into the repo and run it headless; report the objects, dimensions and
  file it wrote from the script's own output. Never open an image to check it.
