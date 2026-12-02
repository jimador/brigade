# Home station packet sections

These sections replace the `(code)` sections of the standard work packet for a home station
item. The header, Goal, Steps with a closing Verify, Acceptance criteria and Out of scope stay
as the standard template has them.

### Devices and plan lines

The inventory rows for every device this item names, pasted from `inventory/devices.csv`, and
for an automation item the `## Behaviour` lines of the plan it implements:

```csv
id,room,type,capabilities
hall-light,hall,light,on-off dim
```

### Safety and household

Only when it applies; omit the section otherwise.

- **Fail safe.** For a lock, a door, an alarm or heating: what the automation does when the
  device or the network is offline (rule H2).
- **Quiet hours.** For anything that makes light or noise at night: the hours it must not run.
- **Manual override.** How a person in the house undoes the automation by hand.

### File format

The format the item's file must keep, pasted from an existing file in the repo: the headings
of a plan, or the shape of an automation:

```json
{ "id": "evening-hall", "trigger": { "at": "sunset" }, "actions": [{ "device": "hall-light", "set": "on" }] }
```
