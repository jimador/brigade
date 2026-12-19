# 0018: Hold a budget before a remote run is admitted, and draw it only on admission

## Context

A budget resource in `brigade-coord` is drawn the moment `res-acquire` takes a hold, and a
drawn amount never comes back. That fits work that starts as soon as it is acquired. It does not
fit a remote submission: the dish has to keep the money aside before it submits, but the worker
can still refuse the job. Drawing up front spends budget on work that never ran. Drawing after
admission leaves a window where two dishes both see room and both submit, so the budget is
overcommitted.

## Decision

- `res-reserve <name> <owner> --kind budget --amount N --limit N [--unit u] --run-dir <dir>` adds
  a hold marked `state: 'reserved'`. It counts against the limit at once, under the same
  resource mutex as every other change, so reserves never overcommit. A reserve past the limit
  is refused with exit 3 and the same JSON body `res-acquire` prints, and changes nothing.
  Reserving again for the same owner and run folder returns the hold with `already_held: true`.
- `res-finalize <name> <owner> --run-dir <dir>` draws a reserved hold: it removes `state` and
  adds the amount to `drawn`. Finalizing a hold that is already drawn prints
  `already_final: true` and draws nothing, so a retry never spends twice. No hold exits 4.
- For a budget, used is `drawn` plus the sum of reserved holds. Removing a reserved hold
  (`res-release`, `res-break --dead`, a dish release or break) never touches `drawn`, so its
  amount comes back. A drawn hold behaves exactly as before.
- A hold with no `state` is drawn, so existing `schema: 1` records read unchanged. A record
  with any other `state` value is treated as invalid, since an unknown state could hide an
  amount from the count.
- `res-acquire` by the same owner and run folder on a reserved hold exits 2 with `hold is
  reserved; finalize or release it`. Only one command draws a reserved hold.
- `res-reserve` works only on budgets. On a mutex or capacity resource it exits 2.
- `res-status --json` reports `drawn`, `reserved` and `used` for each budget, and `state` for
  each budget hold. The text line changes only while something is reserved.

## Use cases

- A dish reserves 4 of a 10 credit budget, submits to a remote worker, and the worker admits
  the job. The dish runs `res-finalize`; `drawn` goes from 0 to 4 and `used` stays 4.
- The worker refuses the job. The dish runs `res-release` and the 4 credits are free again.
- Five dishes race to reserve the last credit. One gets the hold; the others get exit 3, or
  exit 5 if they gave up waiting for the mutex.
- A dish dies holding a reservation. Its dish lease is broken and the reserved amount comes back
  with it, while anything it had already drawn stays spent.

## Consequences

- Admission and refusal are now both safe to report late: the budget was set aside before the
  submission, and only an admitted run spends it.
- The caller must finalize an admitted run before its dish is released or broken. A break
  drops a reserved hold as never drawn, even if the remote job did run.
- Tools that read `.res` files directly see a new optional `state` field on holds. Older copies
  of `brigade-coord` that do not know it would count a reserved hold as free; every dish sharing
  a budget should run a version that has this change.
