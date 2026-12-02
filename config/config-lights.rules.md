# Lights station packet rules

These rules hold for every lights station packet, beside the universal P and D rules. Cite them
by id.

- **L1 Channels by number, from the map.** A packet pastes the `channels.csv` rows for every
  channel its item uses, and the item uses only those channels. A channel the map lacks is a
  wiring item first, never a guess. A packet that tells the cook to stop when the map differs
  from what it pastes pastes the whole map, so an unused channel never reads as a difference.
- **L2 Timing from the song.** A show packet pastes the song's length and tempo from
  `songs.json`, and every cue lands inside the song. Cue times are whole milliseconds, sorted.
- **L3 Power budget stated.** A show packet states the power budget and the most channels the
  item turns on at once, so the inspector can check the sum without running anything.
- **L4 Everything ends dark.** Every channel a show turns on is off by the song's last cue.
