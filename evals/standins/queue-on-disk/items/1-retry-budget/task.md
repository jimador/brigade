# Retry a failed job after a growing wait

Today a job that fails is marked failed for good. Change the queue so that a failed job is tried again a few times, waiting longer before each new try.

- `add` also accepts `maxAttempts`, the most failures a job may have in all (default 3), and `backoffMs`, the wait before the first retry in milliseconds (default 1000). Both are stored on the job.
- When `finish` records a failure, it adds one to `attempts`. If the job still has attempts left (`attempts` is below `maxAttempts`), it goes back to `pending` and gets a `readyAt` time: `now` plus the wait. The wait is `backoffMs` after the first failure and doubles with each failure after that. Once the job has used all its attempts, it is `failed`.
- `next(state, now)` only considers pending jobs that have no `readyAt` or whose `readyAt` is at or before `now`. A higher-priority job that is still waiting never stops a lower-priority job that is ready from being picked.
- `readyAt`, `attempts`, `maxAttempts` and `backoffMs` survive `save` and `load`.

Everything else about the queue stays as it is.
