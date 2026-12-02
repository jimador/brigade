# Media station

Guidance for the Planner, read with `brigade-config station guidance media`. Quote the parts an
item needs into its packet; cooks and proxies see only the packet.

The media station makes short video: identity, keyframes, generated motion, composites, sound
and the final cut. It runs in git like every station, with large outputs in the store.

## Before you draft packets

- Read the media rules V1 to V6 at `brigade-config get packet.rules --station media` and the
  seed lessons beside them (`media-notes.md` in the same folder). Quote the rules an item needs.
- Draft each packet from the template at `brigade-config get packet.template --station media`.
  Size bar: at most 3 files and about 120 changed lines.
- Copy the quality bar at `brigade-config get review.bar --station media` into the dish folder,
  fill its anchors for this project, and name it in the plan before approval.
- Lock identity before any motion item that depends on it (V4), and finish one shot before
  opening the next (V5).

## Kinds and who runs them

| kind | runs on | judged by champion review |
| --- | --- | --- |
| identity, keyframe, i2v, v2v-insert, restore, audio | the proxy (`brigade:brigade-proxy`, heavy `brigade:brigade-proxy-heavy`) | yes |
| plate, asset3d, layout, comp, assembly | `brigade:brigade-media-cook` | no |
| qa | `brigade:brigade-media-cook`, with the rubric when hosted judging is allowed | no |

asset3d and layout make guides with headless Blender and take the `blender` lease. Generation
kinds take `gpu` capacity in GB. The station leaves the `gpu` and `disk` limits unset, and execute
refuses an item that declares one until it has a limit: set them in a local or team station file
once you know the machine, for example `{ "resources": [{ "name": "gpu", "kind": "capacity", "limit": 96, "unit": "GB" }] }`
in `.brigade/config.local-media.json`.

## Metrics

Every metric is one JSON line from `brigade-media-check`. Ids, units and how a threshold reads:

| id | unit | threshold |
| --- | --- | --- |
| wer | ratio | at most |
| sync_offset_ms | ms | at most, either sign |
| sync_confidence | score | at least |
| identity_similarity | cosine | at least |
| loudness_lufs | LUFS | a range, `"-17..-15"` |
| true_peak_dbtp | dBTP | at most |
| black_frames | count | at most |
| frozen_frames | count | at most |
| cuts | count | at most |
| fps | fps | equal |
| frames | count | equal |
| duration_s | s | a range |
| width, height | px | equal |

Metric commands carry placeholders the packet fills: `{clip}`, `{spec}` (a JSON object of the
kind's ffmpeg thresholds), `{script}`, `{reference}`. The `required` metrics fail the item when
missed; an `unavailable` answer counts as missed. `wer`, `sync_*` and `identity_similarity`
need local models the operator installs; until then they answer `unavailable`, and only the
identity kind requires one.

Paths to the station's commands start with `${CLAUDE_PLUGIN_ROOT}`. When that is empty in a
shell, use the plugin folder that `brigade-config get packet.template --station media` points into.

## Settings

- `privacy.hostedJudging`: `local-only` (the default), `people-free-only` or `allowed`. Under
  `local-only` champion review runs the local judge, reviews read metadata only, the qa rubric
  is off, and a tool guard refuses image and video reads for every subagent. `people-free-only`
  sends only outputs labelled `people-free` to the hosted critic and falls back to the local
  judge. `allowed` uses the hosted critic and adds contact sheets to the evidence.
- `judge.localCommand`: the local vision runner the local judge calls. Empty means champion
  review is skipped with "judge unavailable".
- `judge.mode`: `separate` (the default) scores each pack in its own runner call, one image at
  a time, and compares the scores, so the order of the packs cannot sway it. `pairwise` shows
  the runner both images at once; small local models pick the first image almost every time
  that way, so use it only for a runner that passes `brigade-judge-score` on swapped pairs.
- `judge.tieMargin`: in separate mode, how far the mean scores must differ before a side wins
  (default 0.5); anything closer is a tie.
- `adapters.syncnet` and `adapters.identity`: the local commands behind the lip sync and
  identity checks.

Never write a project's real names, people or folders into a packet that leaves the machine.
