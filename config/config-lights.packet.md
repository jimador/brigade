# Lights station packet sections

These sections replace the `(code)` sections of the standard work packet for a lights station
item. The header, Goal, Steps with a closing Verify, Acceptance criteria and Out of scope stay
as the standard template has them.

### Channels and song

The channel map rows this item uses, pasted from `channels.csv`, and for a show the song's row
from `songs.json`:

```csv
channel,controller,port,label,watts
1,porch,1,porch railing warm white,40
```

### Power and timing

Only when it applies; omit the section otherwise.

- **Power.** The budget, and the most channels this item turns on at the same moment, with
  their summed watts (rule L3).
- **Controllers.** Each controller the item drives. Timing across more than one controller
  makes the item heavy.
- **Quiet hours.** For a schedule: the hours the show must not run.

### File format

The format the item's file must keep, pasted from an existing file in the repo:

```csv
time_ms,channel,action,level
0,1,on,100
```
