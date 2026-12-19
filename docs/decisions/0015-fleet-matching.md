# 0015 Fleet matching

## Context

Placed operations (cook, job, verify) need one answer to "where may this run". The inventory
says what a machine is allowed to do. A probe measures what it can do right now. A plan item or
station says what the operation requires. Without one matcher, each caller would combine those
three differently.

## Decision

`matchPlacement` in `scripts/lib/fleet.mjs` is the one matcher. It is pure: inventory, probe
facts, controller facts, operation, placement, requires, repo and `now` all come in as
arguments, and it reads no file or clock.

- `local` returns local without reading the inventory.
- `fleet:<name>` considers that machine only. `fleet` considers all of them.
- A machine is dropped with the first failing reason, in `REFUSALS` order, so the same input
  always gives the same reason.
- Capacity is the smaller of the inventory cap and the probed number (`effectiveCapacity`).
  A dimension the probe did not report fails any requirement that names it.
- A GPU requirement is met only by probed GPUs with the right backend, `computeOk: true` and
  enough free VRAM. A label never stands in for one. A GPU the inventory declares and the facts
  lack is `drift`.
- `executionOS` compares to the probed execution OS, so a WSL2 machine counts as linux.
- Survivors rank: no GPU first when none is required, then fewer cores, then less RAM, then name.
- Only `prefer-fleet` falls back to local, and only when the controller's own facts meet
  `requires`. Otherwise the result is a refusal with the reason under the key `local`.

The result is advice. The worker still decides at admission.

## Use cases

- A cook with no needs lands on the smallest machine that fits, leaving the GPU machine free.
- A job asking for CUDA with 8 GiB free goes to the machine whose probe shows it, not the one
  labelled `gpu`.
- A pinned machine that is stale is refused with `stale-facts` rather than replaced.

## Consequences

- Callers read facts from disk and pass them in; the matcher stays easy to test.
- Every refusal has a named reason an operator can act on.
- Ranking prefers small machines, so large ones stay free but a big job may wait for them.
- Account health and cooldowns are not considered here.
