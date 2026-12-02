# Home station

Guidance for the Planner, read with `brigade-config station guidance home`. Quote the parts an
item needs into its packet; cooks see only the packet.

The home station plans a smart home as text in git: room plans, an inventory of devices, and
automation rules. The fleet writes and checks the text. It never talks to a hub, a device or
the network; installing the automations is the human's one apply step at handoff.

## What the repo holds

The station expects this layout. A repo that keeps the same things elsewhere says so in its
local conventions, and its check script follows it.

- `inventory/devices.csv`: one device per row, with `id`, `room`, `type` and `capabilities`.
- `plans/<name>.md`: a plan for one routine or one room, in plain prose with a `## Goal`,
  `## Devices` and `## Behaviour` section.
- `automations/<name>.json`: one automation, with a `trigger`, optional `conditions` and
  `actions` that name devices by inventory id.
- `scripts/check-home`: the gate. It exits non-zero, with one line per problem, when a plan
  misses a section, an automation does not parse, or anything names a device the inventory
  does not list.
- `scripts/apply-home`: installs the automations. `--dry-run` prints what it would install,
  change and remove, and touches nothing. It finds the hub from a setting or a fixed path,
  never from where the checkout sits, because the handoff dry run runs from a worktree.

A repo without `scripts/check-home` cannot run this station's gate. Say so at plan time and
make writing the check its own first item, of kind `inventory`, before any other item.

## Kinds

- `plan`: a plan document. Heavy when it covers more than one room or more than one system.
- `automation`: one automation file. Heavy when it acts on a lock, a door, an alarm or
  heating, or when its condition spans more than one device or room. A condition applies to
  every action in its file, so a routine with one conditional and one unconditional action is
  two automations, and two items.
- `inventory`: changes to the device list or the check script.

An automation item depends on the plan item that describes it, and on any inventory item that
adds a device it names.

## Verify

- The gate is `./scripts/check-home`. Paste it into every packet's Verify step and paste its
  real output into the report.
- The apply dry run is not a gate. It runs once on the head at handoff, and its output rides
  the handoff for the human.

## Packets

Packets follow the universal P and D rules, the H rules in the station's rules file, and the
station's packet template. They are held to at most 3 files and about 150 changed lines.
