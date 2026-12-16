# Admission model for fleet agent servers

Resolves the open question admission-model in the fleet-agent-servers design ledger. `agentq:N` cites a line of the agentq
installed on the worker that wrote this (one Python file of 938 lines, not in this repo). Other citations are paths in this
repo.

## Answer

1. A job carries one request vector (slots, cpu, ramGiB, diskGiB, gpu with VRAM, account); the worker's scheduler pass grants all of it or none under agentq's one queue lock, and writes the grant and its event into that job's job.json in one atomic save.
2. Capacity is recomputed every pass as `min(cap, probed)` per dimension, caps optional and installed from the controller's inventory; nothing is frozen at first use, and an invisible GPU makes GPU work wait.
3. Protocol 1 jobs get a configured default request on the default account; `keep` holds one whole default request back from protocol 2 jobs only.
4. Submit answers at once with `queued` (reason, position) or `refused`; `admitted` and later changes are events pushed through `notify_command` and replayed by a blocking `agentq wait --next-event`.
5. Drain is a worker state (open, draining, drained); agent accounts are named resources with their own config folder, limit, worker-side health check and cooldown.

## Reservation model

Today one flock on `ROOT/.lock` (agentq:120-132) guards submit (agentq:315-318), cancel (agentq:391) and the scheduler pass
(agentq:583). The pass reads every job.json, counts `starting` and `running` jobs, and launches queued jobs in creation order
while that count is below `max_concurrent` and free disk on the home folder is at least `min_free_gb` decimal GB
(agentq:467-469, 582-614). It runs every `poll_seconds`, 5 by default (agentq:39, 617). The slot is the only resource;
nothing reads CPU, RAM or GPU.

Request, stored in job.json at submit (protocol 2 sends it as JSON), and the grant the pass writes:

```json
{ "request": { "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10, "queueMinutes": 30,
    "gpu": { "count": 1, "backend": "cuda", "minFreeVramMiB": 12288, "exclusive": true }, "account": { "agent": "claude", "name": "any" } },
  "enqueueSeq": 118,
  "reservation": { "grant": "g-5f3a", "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10, "gpus": [ { "id": "gpu0", "uuid": "GPU-<uuid>" } ],
    "account": "claude:work", "policyRevision": 7, "admittedAt": "2026-12-16T17:04:40Z" } }
```

- **No second store.** Usage is the sum of `reservation` over jobs that hold one, derived the way the pass derives `active`
  today (agentq:586-600). A reservation is held from grant until the agent's process group is proven gone, not just the
  runner: the agent runs in its own session (agentq:755-757) and the pass only checks the runner PID (agentq:186-195,
  587-590), so an orphaned agent keeps its grant, marked `quarantined`, until `killpg(agent_pid, 0)` fails.
- **Fail closed.** `all_jobs` skips unreadable job.json files (agentq:167-171). The allocator must not: an unreadable record
  in the jobs folder stops admission and reports `degraded` until fixed.
- **One allocator, one launcher.** Only the worker pass grants. Inside the lock it reaps, probes, sums usage, then walks
  queued jobs by `enqueueSeq` (a counter, since `created` has one-second resolution, agentq:100-101, 172) and writes
  `reservation`, `status: starting` and the event for each job that fits every dimension before looking at the next. The
  second of two racing jobs sees the first's grant, so the last unit is never given twice. Submit runs the same fit check
  read-only, to refuse or to report a queue reason; it never grants.
- **Grant token.** `run_job` writes `running` unconditionally (agentq:699), even after the pass failed a slow `starting` job
  at 120 seconds (agentq:591-596). The runner must move `starting` to `running` only when the job still holds its `grant` and
  has no cancel request, else exit at once.
- **Order.** Backfill with aging: a later job may start ahead of one that does not fit, but once the oldest waiter has waited
  `agingMinutes`, no later job may take a dimension it is waiting for. A job waiting on a GPU or an account never holds back
  CPU-only work.
- **GPU** devices are granted by inventory id bound to a stable uuid. The runner sets `CUDA_VISIBLE_DEVICES` to the granted
  uuids, and to an empty string for jobs with no GPU grant, since the child inherits the worker's environment (agentq:754).
  Exclusive only in this release.
- **Disk** fits when `free - minFree - sum(diskGiB over held grants) >= diskGiB`, measured on the filesystem holding
  `ROOT/work`, not the home folder. This double counts what running jobs have already written; accepted as the simple, safe
  choice. Bundles and retained result folders count against the same filesystem.
- **CPU and RAM are bookkeeping.** A cook that uses more than it asked for is not throttled (Risks).
- A second submit with the same `requestId` returns the existing job and state (result-contract.md).

The controller's leases do not cover worker hardware. `brigade-coord` holds live under one repo checkout
(scripts/brigade-coord:79-106), take one resource per call (scripts/brigade-coord:1169-1240) and freeze kind and limit at the
first acquire (scripts/brigade-coord:268-270). A remote item takes no controller lease for worker hardware.

## Capacity and probing

Effective capacity per dimension is `min(cap, probed)`; no cap means probe only (fleet-config.md). The inventory on the
controller stays the owner of caps and accounts. Commissioning installs a versioned copy into the worker's agentq config,
`policyRevision` included; the worker reloads it every pass (agentq:93-97, 571), the probe reports the revision, and the
controller treats a different revision as drift. Lowering a cap never stops running jobs; it only blocks new grants.

```json
{ "policyRevision": 7, "capacity": { "slots": 3, "cpu": 12, "ramGiB": 12, "minFreeGB": 30, "keep": { "protocol1": 1 } },
  "defaultRequest": { "slots": 1, "cpu": 1, "ramGiB": 2, "diskGiB": 5 },
  "gpus": [ { "id": "gpu0", "backend": "cuda", "mode": "exclusive", "maxVramMiB": 16376 } ],
  "accounts": { "claude": { "default": { "dir": "~/.claude", "max": 2 }, "work": { "dir": "~/.agentq/accounts/claude-work", "max": 1 } },
                "codex": { "default": { "dir": "~/.codex", "max": 2 } } } }
```

- **Slots** have no probe. With a `capacity` block and no `slots`, slots are unlimited and the other dimensions bound the
  worker (worker-gpu). Without a `capacity` block, `max_concurrent` is the slot cap as today (agentq:36, 602).
- **cpu** (Evidence shows why the cgroup comes first): the minimum of the CPU count, the affinity set and every `cpu.max`
  quota up the cgroup tree, kept fractional; on macOS `sysctl hw.ncpu`. **ramGiB**: the minimum of physical memory and every
  `memory.max` up the tree (`max` means unlimited); on macOS `sysctl hw.memsize`. New grants also wait while available memory
  is under the request.
- **gpu**: `nvidia-smi --query-gpu=uuid,memory.total,memory.free --format=csv,noheader,nounits`, run once per pass with a 5
  second timeout, only when a GPU job is queued. A device fits when it has no grant, matches the backend, and
  `min(memory.free, maxVramMiB)` is at least `minFreeVramMiB`. The measurement sees memory held by programs agentq does not
  know about, but only at that moment (Risks).
- **Not visible** (`nvidia-smi` missing, failing, or fewer devices than declared): GPU capacity is 0 for that pass; GPU jobs wait with `gpu-not-visible`.
- **Refuse versus wait.** Refuse only when the request exceeds the static ceiling, `min(cap, reliable total)` per dimension,
  or names an account or backend the worker does not have. Wait for everything that a finished job or a returning GPU could
  free.

## Protocol 1 compatibility

- `agentq submit` (agentq:286-319) keeps every flag and its output, with keys only added. Its job gets `defaultRequest` on
  the account named `default`. Jobs already queued without a request get the same default when read, so an upgrade strands
  nothing. Config load refuses a `defaultRequest` that does not fit the static ceiling.
- `min_free_gb` stays decimal GB (agentq:467-469) under the name `minFreeGB`.
- **Keep** reserves `keep.protocol1` whole default requests, on every dimension, for protocol 1. A protocol 2 job fits only
  when, for each dimension, `used2 + request2 + max(used1, keep * default) <= capacity`; a protocol 1 job only needs `used1 +
  used2 + request1 <= capacity`. On worker-mac (3 slots, 1 kept, per the capacity-budgets decision) brigade holds at most 2
  jobs and a standalone job can always start; standalone work may also use room brigade is not using. Protocol 1 jobs are
  never refused for resources; the worst case is waiting, as today.

## Agent accounts

Today every job runs plain `claude -p` or `codex exec` (agentq:745-753) with the worker's environment plus `AGENTQ_JOB_ID`
(agentq:754-756), so all jobs share the worker's default login.

- **Declared** in the inventory per agent, by name, each with a config folder and a `max` concurrency, installed on the
  worker with the caps (above). The child gets `CLAUDE_CONFIG_DIR` or `CODEX_HOME` set to that folder, and inherited
  credential overrides (API key variables) are removed so the folder decides. Requests name an account or `any`; a caller
  never passes a folder or a secret.
- **A resource** in the same allocator: `max` per account, usage summed from `reservation.account`. `any` takes the healthy
  account with the most free room, least recently used on a tie. An unknown name is refused; a busy, cooling or unhealthy one
  waits with that reason.
- **Usage limit mid-job.** The runner classifies the end per agent from structured output only: for Claude the final `result`
  event (agentq:665-667, saved to agent.jsonl at agentq:772-781), for Codex the exit code and `last_message.md`
  (agentq:789-790). A recognized usage limit puts the account in `cooling` until the reported reset, else `cooldownMinutes`,
  written under the lock before the grant is released; an authentication failure marks it `unhealthy`; anything else is a
  plain failure. The job ends `failed`, `cause: "account-limit"`; there is no automatic requeue, and the controller follows
  the settled ladder. The markers need a prototype on the installed versions.
- **Health** is checked by the worker, in the runner's own context, never over the controller's SSH session: on macOS the
  worker is a launchd agent (agentq:5, 873) and that session, not SSH, decides whether the keychain opens. Per account it
  runs `CLAUDE_CONFIG_DIR=<dir> claude auth status --json` (exit 1 and `loggedIn: false` without a login; Evidence) or
  `CODEX_HOME=<dir> codex login status`, plus one cheap real call at commissioning and after `unhealthy`, since only a real
  call proves a login works. The probe reports state and check time only. If a macOS account still cannot reach its
  credential from the launchd context, the account is unavailable (open decision).
- **Protocol 1** keeps `default`, the folder the worker uses today, so nothing changes until a second account is added.
- **Codex** gets the same treatment, starting with one `default`; more Codex accounts only after a commissioning test shows
  `CODEX_HOME` isolates them.

## Events and outcomes (with JSON examples)

Submit answers synchronously: `{"id": "...", "requestId": "...", "status": "queued", "admission": {"state": "queued",
"reason": "gpu-vram", "position": 2}}`. `state` is `queued` (reason is the first dimension that does not fit: `slots`, `cpu`,
`ram`, `disk`, `gpu-busy`, `gpu-vram`, `gpu-not-visible`, `account-busy`, `account-cooling`, `account-unhealthy`, `pending`
when it would fit now), `refused`, or `unavailable` (draining or degraded; retryable elsewhere, never a refusal). A refusal
at submit creates no job: it is a placement rejection, and the controller matches the next worker. Once a job exists, its
events are appended to an `events` list inside job.json in the same save as the transition (agentq:146-150), then sent
outside the lock through `notify_command` (agentq:678-691). The send must not run under the lock, its non-zero exit is
recorded (today it is ignored, agentq:689), and an unsent event is retried on the next pass.

```json
{ "kind": "agentq_job_queued", "protocol": 2, "host": "worker-gpu", "id": "<job>", "requestId": "<req>", "seq": 1,
  "at": "2026-12-16T17:00:01Z", "admission": { "state": "queued", "reason": "gpu-vram", "position": 1, "detail": "gpu0 has 6100 MiB free, request needs 12288" } }
{ "kind": "agentq_job_admitted", "protocol": 2, "host": "worker-gpu", "id": "<job>", "requestId": "<req>", "seq": 2,
  "at": "2026-12-16T17:04:40Z", "reservation": { "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10, "gpus": [ { "id": "gpu0" } ], "account": "claude:work" } }
{ "kind": "agentq_job_refused", "protocol": 2, "host": "worker-gpu", "id": "<job>", "requestId": "<req>", "seq": 3, "outcome": "refused", "reason": "queue-timeout" }
{ "kind": "agentq_job_finished", "protocol": 2, "host": "worker-gpu", "id": "<job>", "requestId": "<req>", "seq": 3, "status": "failed", "outcome": "failed", "cause": "account-limit" }
{ "kind": "agentq_account_state", "host": "worker-gpu", "account": "claude:work", "state": "cooling", "until": "2026-12-16T19:00:00Z" }
{ "kind": "agentq_worker_state", "host": "worker-mac", "state": "drained", "queued": 1 }
```

Protocol 1 keeps its `agentq_job_finished` payload unchanged. Today four ends send nothing, since only `cmd_run`'s `finally`
notifies (agentq:671-675): a failed launch (agentq:611-613), a runner that never started (agentq:591-596), a dead runner
(agentq:587-590) and a cancelled queued job (agentq:396-398). Emitting from every transition covers them. `refused` joins
`TERMINAL` (agentq:86), which status, wait, cancel and maintenance all read (agentq:344, 380, 393, 489); maintenance must
keep uncollected protocol 2 results and their events past `keep_job_days`.

**No polling loop.** `agentq wait` today sleeps on the worker and prints only at the end (agentq:375-387). Protocol 2 adds
`agentq wait <id> --next-event --since <seq>`: it blocks on the worker and exits with the first event after `seq`, or the
current state when history is gone. The planner keeps the one background `fleet <host> wait` per job from result-contract.md,
now this command; each exit wakes it once, it records the event on the item and starts the next wait from that seq, until a
terminal event. A dropped SSH session just restarts from the stored seq. The notify push serves the operator and is never
brigade's only signal.

| Worker says | result-contract outcome | Brigade item |
| --- | --- | --- |
| refused or unavailable at submit | none, no job exists | match the next worker; none left: `blocked` like a resource refusal (`workflows/src/brigade-execute.js:997-1005`), or local for `prefer-fleet` |
| queued | none yet | `running`, `runState: queued`, `remote.queue` with reason and position |
| admitted | none yet | `running`, `runState: running` |
| refused after acceptance (queue timeout, drain, policy change) | `refused` | `failed` with `nextAttempt` like `failProxyRun` (`workflows/src/brigade-execute.js:2128-2138`), or `blocked` when the ladder is exhausted |
| finished, crashed, timed out or account limit | `failed` | the same |

## Drain

`max_concurrent: 0` stops launches (agentq:602) but submits still queue silently and `agentq df` still says `accepting_jobs`
(agentq:557). Instead `agentq drain [--wait]` and `agentq open` write `ROOT/state.json` under the queue lock, apart from
config.json so an operator edit never races it.

- `draining`: no new grants. Jobs already `starting` or `running` finish. Protocol 2 submits get `unavailable`; queued
  protocol 2 jobs end `refused`, reason `draining`, so their items move on at once. Protocol 1 submits are still accepted and
  wait, as today. `df` reports `accepting_jobs: false`.
- `drained`: set by the pass when no grant is held; `agentq_worker_state` is emitted and `drain --wait` returns. The probe
  reports the state, so the controller skips the worker.
- `open` re-probes capacity and account health before the next grant. A worker restarted mid-drain reads `state.json` and
  stays draining.

## Collaboration

Codex `gpt-6.3-astra` (medium) wrote an independent answer first, then critiqued my draft (24 points). Its sandbox could not
start in this container, so it read brigade from the repo's default branch and, in the critique round, the agentq source
pasted into its prompt. I checked each point against the code.

- **Agreed independently:** agentq alone admits, across both protocols; all-or-nothing reservation of the whole vector
  including the account; refuse only what can never fit; synchronous first answer, pushed changes, a blocking replayable
  wait; separate drain state; accounts by config folder with an `any` choice; Codex handled the same way; controller leases
  kept apart from worker hardware.
- **Codex corrected, verified and adopted:** an orphaned agent keeps resources after its runner dies (agentq:587-590,
  755-757); a late runner can overwrite a failed `starting` job (agentq:591-596, 699); the static ceiling is `min(cap,
  total)`, not "cap, else total"; slots need an explicit no-cap rule; `min_free_gb` is decimal GB (agentq:469); keep must
  reserve the whole default request, not a slot; caps stay owned by the inventory; submit must not grant beside the pass;
  events saved with the job record, not a separate file; `refused` is missing from `TERMINAL` (agentq:86); notify ignores
  non-zero exits (agentq:689); unreadable records are skipped (agentq:167-171); health checks belong in the runner's context,
  not SSH; no automatic requeue on another account; a refused job after acceptance follows result-contract.md's ladder, so my
  "spend no rung" exception is gone.
- **Rejected:** a SQLite store (job.json under the existing lock is already one atomic authority; a second store adds
  migration for no gain); subtracting only remaining disk growth (needs `du` on every worktree each pass, agentq:472-477;
  conservative double counting is simpler); a token file for macOS accounts in my draft (dropped: unproven, and the launchd
  context may make it unnecessary).

## Evidence

Read-only, on this worker (a Linux container on a Windows host); home path and notify target redacted:

```text
$ nproc; cat /sys/fs/cgroup/cpu.max; cat /sys/fs/cgroup/memory.max
24
600000 100000
12884901888
$ free -g | head -2
               total        used        free      shared  buff/cache   available
Mem:              15           1          11           0           2          13
$ df -h "$HOME" | tail -1
/dev/sde       1007G   49G  908G   6% <home>
$ command -v nvidia-smi || echo "nvidia-smi: not found"; ls /dev/nvidia* /dev/dxg
nvidia-smi: not found
ls: cannot access '/dev/nvidia*': No such file or directory
ls: cannot access '/dev/dxg': No such file or directory
$ cat ~/agentq/config.json
{ "max_concurrent": 2, "default_agent": "claude", "use_rex": false, "default_timeout_minutes": 120, "notify_command": ["ssh", "<controller>", "notify"] }
$ CLAUDE_CONFIG_DIR=$(mktemp -d) claude auth status --json   # fields trimmed; exit=1
{'loggedIn': False, 'configDirectory': '<tmpdir>', 'authMethod': 'none'}
```

So the cgroup allows 6 CPUs against `nproc` 24, and 12 GiB against 15 GiB physical; no GPU is visible.

## Risks and open decisions

- CPU and RAM grants are not enforced. A per-job cgroup on Linux would; macOS has none. Operator: is bookkeeping enough for
  the first release?
- A program outside agentq can take VRAM after admission; the job then fails and takes its next rung.
- Remote items and repo leases: a proxy launch takes its leases before it starts the job (`workflows/src/brigade-execute.js:2145`) and result-contract.md has the remote launch do the same, and a budget
  stays drawn on release (`workflows/src/brigade-execute.js:1150-1155`, scripts/brigade-coord:1251-1253), so a refused job
  still spends it, and a queued job holding a repo mutex blocks other dishes for its whole queue time. Operator: forbid repo
  mutexes on remote items in the first release, and accept or defer the budget draw.
- macOS accounts whose keychain the launchd agent cannot open: unavailable, or a long-lived token?
- Usage-limit and auth-failure markers per agent need a prototype on the installed versions.
- Defaults (`agingMinutes`, `cooldownMinutes`, `queueMinutes`, `defaultRequest`) are guesses to calibrate on real jobs.
