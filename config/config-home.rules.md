# Home station packet rules

These rules hold for every home station packet, beside the universal P and D rules. Cite them
by id.

- **H1 Devices by inventory id.** A packet pastes the inventory rows for every device its item
  names, and the item names devices only by those ids. A device the inventory lacks is an
  inventory item first, never a guess.
- **H2 Fail safe.** A packet for an automation that acts on a lock, a door, an alarm or heating
  states what happens when a device or the network is offline, and the automation does the
  safe thing: locks stay locked, alarms stay armed, heating holds its last setting.
- **H3 One automation per file.** An automation item writes or edits exactly one automation
  file. A routine that needs several automations is several items.
- **H4 Plan before automation.** An automation item quotes the `## Behaviour` lines of the plan
  it implements, and does nothing the plan does not say.
