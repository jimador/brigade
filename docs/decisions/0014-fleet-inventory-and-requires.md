# 0014: Describe the fleet with an inventory, a `requires` object and a placement value

## Context

Brigade work can run on other machines, but nothing yet says which machines exist, what a piece
of work needs, or where it wants to run. Station profiles, plan items and the matcher each
need that vocabulary, and three separate definitions would drift apart.

## Decision

- `scripts/lib/fleet.mjs` holds the single definition: `parsePlacement`, `requiresProblems`
  and `inventoryProblems`, each pure and never throwing.
- A placement is `local`, `prefer-fleet`, `fleet` or `fleet:<name>`. The pinned form names one
  machine and is refused where a pin makes no sense, such as the inventory default.
- `requires` is a closed mapping: `executionOS`, `agent`, `account`, `tools`, `labels`, `cpu`,
  `ramGiB`, `scratchGiB`, `wallMinutes`, `display` and `gpu`. Absent or empty means no demands.
- The inventory is closed at every level and states permission only. A machine may narrow
  `allowRepos` and `allowAgents` from the defaults, never widen them. Hardware facts such as
  cores, total RAM, GPU model and VRAM size have no field: a probe measures them, and typing
  them in fails as an unknown field.
- `runner: wsl2` is valid only on a Windows host.

## Use cases

- Cook: an item with `requires.gpu` and placement `prefer-fleet` can be sent to a machine that
  has a CUDA GPU, and stays local when none qualifies.
- Job: a long job pinned with `fleet:linux1` runs on that one machine or not at all.
- Verify: a gate that needs Linux asks for `executionOS: [linux]`, so a Windows host with a
  WSL2 runner can serve it only through its declared environment.

## Consequences

- One vocabulary: every consumer reports problems in the same `<where>.<path> <message>` form.
- A typo in an inventory or a `requires` object is caught at validation, not at match time.
- Adding a field later means editing this one module and its tests.
- Matching, capacity and ranking are separate work and are not decided here.
