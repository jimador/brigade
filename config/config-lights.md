# Lights station

Guidance for the Planner, read with `brigade-config station guidance lights`. Quote the parts
an item needs into its packet; cooks see only the packet.

The lights station plans a holiday light show as text in git: a channel map, a cue sheet per
show and a schedule. The fleet writes and checks the text and may play it in a simulator. It
never drives a controller; uploading the show is the human's one apply step at handoff, and it
switches real lights, so its effects are `physical`.

## What the repo holds

The station expects this layout. A repo that keeps the same things elsewhere says so in its
local conventions, and its check script follows it.

- `channels.csv`: one channel per row, with `channel`, `controller`, `port`, `label` and
  `watts`, plus the power budget in the repo's conventions.
- `songs.json`: each song's `id`, length in milliseconds and tempo.
- `shows/<name>.csv`: a cue sheet, one cue per row, with `time_ms`, `channel`, `action` and
  `level`, sorted by time.
- `schedule.json`: which show runs on which nights, between which hours.
- `scripts/check-show`: the gate. It exits non-zero, with one line per problem, when a cue
  names an unknown channel, cues are out of order, a cue lands after its song ends, a channel
  is left on at the end, the channels on at once draw more than the power budget, or the
  schedule runs outside its hours. `--strict` adds the checks the real controller needs.
- `scripts/upload-show`: sends the show and schedule to the controller. `--dry-run` prints
  what it would send and touches nothing. It finds the controller from a setting or a fixed
  path, never from where the checkout sits, because the handoff dry run runs from a worktree.

A repo without `scripts/check-show` cannot run this station's gate. Say so at plan time and
make writing the check its own first item, of kind `wiring`, before any other item.

## Kinds

- `show`: one cue sheet. Heavy when it changes timing across more than one controller, or
  raises how many channels are on at the same moment.
- `schedule`: the schedule file.
- `wiring`: the channel map, the power budget or the check script. Always heavy, because a
  wrong channel or budget reaches real wiring.

## Setting

`preview.target` is `simulator` (the default) or `controller`. With `controller`, the show
kind's gate becomes `./scripts/check-show --strict`. Read the value with
`brigade-config get stationSettings.lights.preview.target`.

## Verify

- The gate is `./scripts/check-show`, or the show kind's strict gate when the setting asks for
  it. Paste it into every packet's Verify step and paste its real output into the report.
- The upload dry run is not a gate. It runs once on the head at handoff, and its output rides
  the handoff for the human.

## Packets

Packets follow the universal P and D rules, the L rules in the station's rules file, and the
station's packet template. They are held to at most 2 files and about 160 changed lines; a cue sheet for a
short song fits, and a long song is split into sections by the plan, not by the cook.
