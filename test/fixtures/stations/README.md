# Station profile fixtures

`full-profile.json` uses every field a station profile accepts, with made-up values. The
pins in `test/regression.d` copy it into a scratch repo, patch one field at a time, and run
`brigade-config doctor` on the result. Where the profile is stored is decided by one helper
in those pins (`stations_store`), so a change of storage touches only that helper.

`lessons-guidance.md` is a station guidance file with a `## Lessons` section, the shape a
brain-upgrade pass writes; the pins copy it beside a station file and check that `doctor`
accepts it and `station guidance` prints it.
