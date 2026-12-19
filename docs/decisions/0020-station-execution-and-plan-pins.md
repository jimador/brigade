# 0020: Place each operation per kind, and let only a plan item pin a machine

## Context

A station kind can run three operations: `cook`, `job` and `verify`. They need different
machines. A GPU training job and the local check that follows it should not share one
placement. Separately, a station file is shared policy and travels between repos and people,
so a machine name written there would break on any other fleet. A single plan item, though,
sometimes has to run on one named machine, for example the one that already holds its data.
Worker resources have a related risk: a resource the dish calls `gpu` is only a name until
something ties it to what a worker reports, and guessing from the name hides mistakes.

## Decision

- Each operation is placed on its own (OR12). `kinds.execution` is closed to `cook`, `job` and
  `verify`, and each entry carries its own `placement` and `requires`
  (`skills/brigade/STATIONS.md:221-231`; closed set proved by the test `OR1: execution is
  closed, so inspect and proxy are unknown fields` in `test/scripts/station-execution.test.mjs`).
  A proxy kind uses `job` and any other kind uses `cook`; `job` on a non-proxy kind and `cook` on
  a proxy kind are problems (`scripts/brigade-config:523-528`; test `job needs a proxy kind and
  cook refuses one; a station proxy needs models.proxy`).
- A station never names a host. A station placement is parsed with `allowPin: false`
  (`scripts/brigade-config:335`), so `fleet:mac1` is refused there, and the problem names the
  kind (test `E1 / OR12: a station file cannot pin a machine, and the problem names the kind`).
  A pin lives only in global config or in a plan item, which is parsed with `allowPin: true`
  (`scripts/brigade-validate:2575`; test `E2: placement fleet:mac1 validates (OR12)` in
  `test/scripts/brigade-validate-placement.test.mjs`). The accepted values and `requires`
  keys are those of decision 0014.
- `fleet` is refused on a kind with an `agentSpec` (OR15), because that kind runs its inline
  agent in the local session. `prefer-fleet` stays allowed, since it falls back to local
  (`scripts/brigade-config:519-520`; test `E3 / OR15: placement fleet with an agentSpec is a
  problem, prefer-fleet is not`).
- `workerResource` binds a controller resource to a worker resource explicitly (OR14, OR18).
  Its `resource` is one of `gpu`, `vram`, `cpu`, `ram`, `disk` or `host-mutex`, with an
  optional `factor` (`skills/brigade/STATIONS.md:266-268`). It is refused on a `budget`
  (test `E4 / OR18: workerResource on a budget resource is a problem`). `host-mutex` binds only
  a `mutex` resource and the others only a `capacity` one (`scripts/brigade-config:534-537`;
  test `E5 / OR18: host-mutex on a capacity resource is a problem, and a gpu on a mutex too`).
  The binding is never inferred from the name (OR14): a resource named `gpu` with no
  `workerResource` validates and stays unbound (test `E6 / OR14: a resource named gpu with no
  workerResource validates and is never inferred`).
- A plan item may carry `placement` (`local`, `prefer-fleet`, `fleet`, or `fleet:<name>`) and,
  while a remote job runs, `remote: { host, job_id, request_id, operation }`
  (`skills/brigade/SCHEMAS.md:198-205`). The validator enforces these rules
  (`scripts/brigade-validate:2575-2610`): a bad pin name is a problem that names the item
  (test `E3: placement fleet:Bad is a problem naming the item`); `remote` needs all four keys,
  accepts no others, and `operation` must be `cook`, `job` or `verify`; an item with `remote`
  must be `running` and carry a `run_dir` (test `E4: remote without a run_dir is a problem`);
  and a `remote.host` that differs from the pin is a problem (test `E5: a remote.host that
  contradicts the pin is a problem`). A launch record validates as `remote` (test `E6:
  planRemoteFields on a launch record validates as remote`). A plan with neither key reads as
  before (test `E1: a plan without the new keys parses as before`).

## Use cases

- A station for model training sets `execution.job.placement: prefer-fleet` with
  `requires.gpu`, and `execution.verify.placement: local`. Training goes to `gpu1` when it is
  free and the check stays on the controller.
- A plan item needs the data that sits on `linux1`. It sets `placement: fleet:linux1`, and the
  station file stays free of any host name.
- A station author writes `placement: fleet:mac1` in a station file. Validation refuses it and
  names the kind, so the author moves the pin to a plan item.
- A reviewer kind with an `agentSpec` asks for `fleet`. Validation refuses it and suggests
  `prefer-fleet` or `local`.
- A dish limits `train-gpu` to one job at a time. It sets `workerResource.resource: gpu` so the
  limit follows what the worker reports, instead of relying on the name.

## Alternatives rejected

- One placement for the whole kind. A kind with a remote job and a local check would have to
  send both to the same place, or split into two kinds just to place them.
- Pins in station files. A station is shared policy, and a machine name there fails on every
  fleet that lacks that machine. A pin belongs to one run or one operator.
- Inferring a worker resource from its name. A resource called `gpu` could mean a card count,
  a lock or a budget. An explicit binding with a closed set of targets makes a wrong pairing
  a validation problem and not a silent mismatch.

## Consequences

- Authors write one `execution` entry per operation they want to place, and a kind with no
  `execution` block keeps today's behavior.
- Moving a pin from a station to a plan item is a manual edit; validation names the kind.
- A resource that should follow a worker must say so. Existing resources without
  `workerResource` stay unbound.
- A `remote` record in a plan is tied to a `running` item with a `run_dir`, so a stale record
  on a finished item is reported until it is removed.
