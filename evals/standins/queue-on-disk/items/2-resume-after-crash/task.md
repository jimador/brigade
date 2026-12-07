# Put stuck jobs back after a crash

If the process running a job dies, the job stays `running` in the file forever. Add a way to put such jobs back in the queue.

- Add a new export, `recover(state, now, { leaseMs } = {})`, where `leaseMs` defaults to 30000.
- Every `running` job that started at least `leaseMs` before `now` goes back to `pending`. Its `startedAt` is removed and its original `order` is kept, so among jobs of equal priority it is still picked before jobs added after it.
- Running jobs that started less than `leaseMs` ago stay running. Done and failed jobs are not touched.
- `recover` returns how many jobs it put back, so calling it again with the same `now` returns zero.

Everything else about the queue stays as it is.
