# Admission model for fleet agent servers

## Answer

1. A job carries one request vector (slots, cpu, ramGiB, diskGiB, gpu with VRAM, account); the worker's scheduler pass grants all of it or none under agentq's one queue lock, in the same atomic save that records the event.
2. Capacity is recomputed every pass as `min(cap, probed)` per dimension, caps optional and installed from the controller's inventory; nothing is frozen at first use, and an invisible GPU makes GPU work wait.
3. Protocol 1 jobs get a default request on the default account, unchanged credentials, and a `keep` that holds one default request back from protocol 2 jobs.
4. Submit answers at once with `queued` (reason, position), `refused` or `unavailable`; later changes are events pushed through `notify_command` and replayed by a blocking `agentq wait --next-event`.
5. Drain is a persisted worker state (open, draining, drained); agent accounts are named resources with their own config folder, limit, worker-side health check and cooldown.

Resolves admission-model in the fleet-agent-servers ledger (DESIGN.md, fleet-config.md, result-contract.md: in the controller's
dish folder). `agentq:N` cites the installed agentq (one 938-line Python file, not in this repo).

## Reservation model

Today one flock on `ROOT/.lock` (agentq:120-132, 154) guards submit (agentq:315-318), cancel (agentq:391) and the scheduler pass
(agentq:583). The pass reads every job.json, counts `starting` and `running` jobs, and launches queued jobs by `created` while
that count is below `max_concurrent` and free disk on the home folder is at least `min_free_gb` decimal GB (agentq:161-173,
467-469, 582-614), every `poll_seconds`, 5 by default (agentq:39, 617). The slot is the only resource.

```json
{ "request": { "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10, "queueMinutes": 30, "requestHash": "<sha256 of the request>",
    "gpu": { "count": 1, "backend": "cuda", "minFreeVramMiB": 12288, "exclusive": true }, "account": { "agent": "claude", "name": "any" } },
  "enqueueSeq": 118,
  "reservation": { "grant": "g-5f3a", "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10,
    "gpus": [ { "id": "gpu0", "uuid": "GPU-<uuid>", "vramMiB": 12288 } ], "account": "claude:work", "policyRevision": 7 } }
```

- **One root, one store.** agentq's lock and records live under `AGENTQ_ROOT` (agentq:27-31). A worker has exactly one admitting
  root; the probe reports it and a second worker loop on another root refuses to start. Usage is the sum of `reservation` over
  jobs that hold one, derived the way `active` is today (agentq:586-600); no second ledger can drift from the records.
- **Validation at submit.** Numbers finite, non-negative and within the static ceiling; `agent`, account name and backend from
  the declared lists; `requestId` at most 200 characters of `[A-Za-z0-9._:/-]`. Anything else is refused.
- **Idempotent submit.** Lookup and insert of `requestId` happen under the queue lock. The same id with the same `requestHash`
  returns the existing job; a different hash is refused (`conflict`). The id stays in `ROOT/requests.json` after the job folder
  is collected, so a late retry gets the old answer instead of a second cook.
- **Allocator.** Only the worker pass grants. Under the lock it reaps, probes, sums usage, then walks queued jobs by
  `enqueueSeq` (a counter: `created` has one-second resolution, agentq:100-101) and, for each job that fits every dimension,
  writes `reservation`, a fresh `grant`, `status: starting` and the event before looking at the next job. The second of two
  racing jobs sees the first's grant. Submit runs the same fit check read-only; it never grants.
- **Grant token.** The launcher passes only the job id (agentq:442-444) and `run_job` sets `running` unconditionally
  (agentq:153-158, 699), even after the pass failed a slow `starting` job at 120 seconds (agentq:591-596). The pass now passes
  `run <id> --grant <g>`, and the runner's first step is a conditional update under the lock: `starting` with that grant and no
  cancel request becomes `running`; anything else exits at once.
- **Release.** A grant is held until the runner and the agent's process group are both proven gone. Setup runs before the agent
  starts and publishing after it exits (agentq:706-742, 803-838), and the agent runs in its own session (agentq:755-757), so
  neither alone is enough. "Gone" means `ESRCH` for a recorded pid whose recorded start time still matches; `EPERM`, a
  mismatched start time, or a runner that died before writing `agent_pid` (agentq:755-757) marks the grant `quarantined`, still
  counted, until `agentq release <id>` after the operator checks. A `starting` job with no runner after 120 seconds loses its
  grant, and the token keeps a late runner from using it.
- **Fail closed.** `all_jobs` skips unparsable records (agentq:167-171). The allocator stops granting and reports `degraded`
  when any job folder lacks a readable job.json or any I/O error occurs, until fixed.
- **Order.** Backfill with aging: a later job may start ahead of one that does not fit. Once the oldest waiter has waited
  `agingMinutes` and lacks only slots, cpu, ram or disk, later protocol 2 jobs may not take those; a job waiting on a GPU, VRAM
  or an account never holds back anything else, and protocol 1 room under `keep` is never held.
- **GPU** devices are granted by inventory id bound to a stable uuid, `count` of them all or nothing. The runner sets
  `CUDA_VISIBLE_DEVICES` to the granted uuids, and to an empty string for jobs without a GPU grant, since the child inherits the
  worker's environment (agentq:754). CUDA is the only backend in this release; exclusive only.
- **Disk** is checked on every filesystem agentq writes to: `ROOT/jobs`, `ROOT/repos`, `ROOT/work` (agentq:28-30) and the bundle
  staging folder. On each, `free - minFree - sum(diskGiB of held grants) >= diskGiB`, with `minFreeGB` converted to GiB. Held
  grants double count what jobs already wrote; accepted as the simple, safe choice. A bundle upload is refused (`unavailable`,
  reason `disk`) before it is written when its size would cross `minFree` on the staging filesystem.

The controller's leases do not cover worker hardware. `brigade-coord` holds live under one repo checkout
(scripts/brigade-coord:79-106), take one resource per call (scripts/brigade-coord:1169-1240) and freeze kind and limit at the
first acquire (scripts/brigade-coord:268-270). A remote item takes no controller lease for worker hardware.

## Capacity and probing

Effective capacity per dimension is `min(cap, probed)`; no cap means probe only (fleet-config.md). The inventory stays the owner
of caps and accounts. Commissioning writes a versioned copy to `ROOT/policy.json` (temporary file, then rename); the pass
reloads it, keeps the last good copy when a new one does not parse or would strand `defaultRequest`, and reports `degraded`. The
probe reports `policyRevision`, and the controller treats a different revision as drift. Lowering a cap only blocks new grants.

```json
{ "policyRevision": 7, "capacity": { "slots": 3, "cpu": 12, "ramGiB": 12, "minFreeGB": 30, "keep": { "protocol1": 1 } },
  "defaultRequest": { "slots": 1, "cpu": 1, "ramGiB": 2, "diskGiB": 5 },
  "gpus": [ { "id": "gpu0", "backend": "cuda", "mode": "exclusive", "maxVramMiB": 16376 } ],
  "accounts": { "claude": { "default": { "dir": null, "max": 2 }, "work": { "dir": "~/.agentq/accounts/claude-work", "max": 1 } },
                "codex": { "default": { "dir": null, "max": 2 } } } }
```

- **Slots** have no probe. `policy.json` with `capacity.slots: null` written on purpose means unlimited (worker-gpu); no
  `policy.json` means `max_concurrent` and `min_free_gb` from config.json (agentq:36, 43, 602), exactly as today.
- **cpu** (Evidence shows why the cgroup comes first): the minimum of the CPU count, the affinity set and every `cpu.max` quota
  up the cgroup tree, kept fractional; on macOS `sysctl hw.ncpu`. **ramGiB**: the minimum of physical memory and every
  `memory.max` up the tree; on macOS `sysctl hw.memsize`. Live headroom is `memory.max - memory.current` of the worker's own
  cgroup, else `MemAvailable`; a grant also waits while headroom is under its `ramGiB`.
- **gpu**: `nvidia-smi --query-gpu=uuid,memory.total,memory.free --format=csv,noheader,nounits`, once per pass with a 5 second
  timeout, only when a GPU job is queued. A device fits when it has no grant, matches the backend, and `min(memory.free,
  maxVramMiB)` is at least `minFreeVramMiB`. Declared devices missing from the output are unavailable for that pass; if the
  command is missing or fails, all are, and GPU jobs wait with `gpu-not-visible`.
- **Refuse versus wait.** Refuse only what can never fit: per dimension, the request exceeds `min(cap, reliable total)`, minus
  `keep * defaultRequest` for protocol 2 and minus `minFree` for disk; or `count` exceeds the declared devices; or it names an
  account or backend the worker does not have. Wait for anything a finished job or a returning GPU could free.

## Protocol 1 compatibility

- `agentq submit` (agentq:286-319) keeps every flag and output; `--json` keeps exactly `id`, `status`, `branch` (agentq:319)
  unless `--protocol 2` is passed. Its job gets `defaultRequest` on account `default`; jobs queued before the upgrade get the
  same default when read, and the policy check above keeps the default always fittable.
- **Keep** applies to slots, cpu, ramGiB and diskGiB, plus one concurrency of the default account; GPU is excluded. A protocol 2
  job fits only when, per dimension, `used2 + request2 + max(used1, keep * defaultRequest) <= capacity`; a protocol 1 job needs
  `used1 + used2 + request1 <= capacity`. Worked example on worker-mac (3 slots, 1 kept, per the capacity-budgets decision):
  with 2 brigade jobs running and none standalone, `2 + 1 + max(0, 1) = 4 > 3`, so a third brigade job waits, while a standalone
  job fits (`0 + 2 + 1 = 3`). Standalone work therefore never waits on brigade beyond the kept amount; it can still wait on
  other standalone jobs, the disk floor or its own account, as today. It is never refused for resources.

## Agent accounts

Today every job runs plain `claude -p` or `codex exec` (agentq:745-753) with the worker's environment plus `AGENTQ_JOB_ID`
(agentq:754-756), so each job uses whatever login that environment selects. There is no per-job choice.

- **Declared** in the inventory per agent, by name, each with a config folder and a `max` concurrency, installed with the
  policy. A folder must be absolute after `~` expansion, under `~/.agentq/accounts/`, not a symlink, mode 0700 and used by one
  account only; the worker refuses a policy that breaks this. Requests carry a name or `any`, never a folder or secret.
- **Launch.** The `default` account (`dir: null`) leaves the inherited environment untouched, so protocol 1 authenticates
  exactly as today. A named account sets `CLAUDE_CONFIG_DIR` or `CODEX_HOME` to its folder and removes inherited credential
  variables so the folder decides.
- **A resource** in the same allocator: `max` per account, usage summed from `reservation.account`. `any` takes the healthy
  account with the most free room, least recently used on a tie. An unknown name is refused; a busy, cooling or unhealthy one
  waits with that reason.
- **Usage limit mid-job.** The runner classifies the end per agent: for Claude the final `result` event (agentq:665-667, raw
  stream saved at agentq:772-781); for Codex no structured signal exists today (only the exit code at agentq:785 and the last
  message at agentq:789-790), so it stays a plain failure until a prototype finds one. A recognized usage limit sets the account
  `cooling` until the reported reset, else `cooldownMinutes`; an authentication failure sets `unhealthy`. Account state lives in
  `ROOT/accounts.json`, written under the queue lock before the grant is released, so it survives restarts. The job ends
  `failed` with `cause` `account-limit`, `account-auth` or `agent-failed`. No automatic requeue; the controller's ladder
  decides.
- **Health** is checked by the worker pass itself, never over the controller's SSH session: on macOS agentq runs as a launchd
  agent (agentq:5, 873), and the session it runs in, not SSH, decides whether the keychain opens. Commissioning confirms the
  runner inherits that same context (`use_rex: false`, agentq:446, or a check run through the same launcher). Per account, every
  `probeMaxAgeSeconds` and on `agentq open`, it runs `claude auth status --json` (exit 1 and `loggedIn: false` without a login;
  Evidence) or `codex login status` in that account's environment, plus one cheap real call at commissioning and after
  `unhealthy`, since only a real call proves a login works. Events and the probe carry state and check time only, never command
  output or folder paths.
- **Codex** gets the same treatment, starting with `default` only; more Codex accounts after a commissioning test shows
  `CODEX_HOME` isolates them.

## Events and outcomes (with JSON examples)

Submit answers synchronously. Accepted: `{"id": "<job>", "requestId": "<req>", "status": "queued", "admission": {"state":
"queued", "reason": "gpu-vram", "position": 2}}`. Rejected, with no job created: `{"requestId": "<req>", "admission": {"state":
"refused", "reason": "gpu", "detail": "needs 1 cuda GPU; none declared"}}`, or `"state": "unavailable"` (draining, degraded,
disk) which is retryable elsewhere. Queue reasons are the first dimension that does not fit: `slots`, `cpu`, `ram`, `disk`,
`gpu-busy`, `gpu-vram`, `gpu-not-visible`, `account-busy`, `account-cooling`, `account-unhealthy`, or `pending` when it fits
now. `position` is the rank by `enqueueSeq` among queued jobs; under backfill it is a rank, not a promise.

Once a job exists, its events go into an `events` list in job.json in the same save as the transition (agentq:146-150), with the
file and folder synced before submit returns. They are sent after the lock is released through `notify_command`
(agentq:678-691), whose non-zero exit is ignored today (agentq:689); an unsent event is retried each pass. Delivery is at least
once: receivers dedupe on `(host, id, seq)`, and account and worker events carry their own per-worker `seq`. A queued event is
sent when the reason or position changes, at most once a minute per job.

```text
{ "kind": "agentq_job_queued", "protocol": 2, "host": "worker-gpu", "id": "<job-a>", "requestId": "<req-a>", "seq": 1, "at": "2026-12-16T17:00:01Z", "admission": { "state": "queued", "reason": "gpu-vram", "position": 1, "detail": "gpu0 has 6100 MiB free, needs 12288" } }
{ "kind": "agentq_job_admitted", "protocol": 2, "host": "worker-gpu", "id": "<job-a>", "requestId": "<req-a>", "seq": 2, "at": "2026-12-16T17:04:40Z", "reservation": { "slots": 1, "cpu": 4, "ramGiB": 8, "diskGiB": 10, "gpus": [ { "id": "gpu0", "vramMiB": 12288 } ], "account": "claude:work" } }
{ "kind": "agentq_job_finished", "protocol": 2, "host": "worker-gpu", "id": "<job-a>", "requestId": "<req-a>", "seq": 3, "status": "failed", "outcome": "failed", "cause": "account-limit" }
{ "kind": "agentq_job_refused", "protocol": 2, "host": "worker-gpu", "id": "<job-b>", "requestId": "<req-b>", "seq": 2, "status": "refused", "outcome": "refused", "reason": "queue-timeout" }
{ "kind": "agentq_account_state", "host": "worker-gpu", "seq": 41, "account": "claude:work", "state": "cooling", "until": "2026-12-16T19:00:00Z" }
{ "kind": "agentq_worker_state", "host": "worker-mac", "seq": 42, "state": "drained", "queued": 1 }
```

Protocol 1 keeps its `agentq_job_finished` payload. Today four ends send nothing, since only `cmd_run`'s `finally` notifies
(agentq:671-675): a failed launch (agentq:611-613), a runner that never started (agentq:591-596), a dead runner (agentq:587-590)
and a cancelled queued job (agentq:396-398); emitting from every transition covers them. `refused` joins `TERMINAL` (agentq:86),
which status, wait, cancel and maintenance read (agentq:344, 380, 393, 489). A post-acceptance refusal writes a result folder
holding only `manifest.json` with `outcome: refused`, in the same transition, so resume reads it like any result. Protocol 2 job
folders, refused and cancelled included, stay until the controller runs `agentq ack <id>`.

**No polling loop on the controller.** `agentq wait` today sleeps on the worker and prints only at the end (agentq:375-387).
Protocol 2 adds `agentq wait <id> --next-event --since <seq>`: on the worker it re-reads job.json every second (events are saved
before they are sent, so there is no gap) and exits with the first event after `seq`; when the job folder is gone it prints
`{"state": "unknown"}`, which the controller treats as lost track (result-contract.md). The planner's one background `fleet
<host> wait` per job (result-contract.md) becomes this command. Each exit wakes it once: it applies the event, which is safe to
repeat since resume is idempotent (result-contract.md), then stores the seq and starts the next wait.

| Worker says | result-contract outcome | Brigade item |
| --- | --- | --- |
| refused or unavailable at submit | none, no job exists | next matching worker; none left: `blocked` like a resource refusal (`workflows/src/brigade-execute.js:997-1005`), or local for `prefer-fleet` |
| queued / admitted | none yet | `running`, `runState` `queued` (with `remote.queue` reason and position) or `running` |
| finished `changes`, `no_changes` or `blocked` | as reported | resume path of result-contract.md |
| refused after acceptance (queue timeout, drain), finished `failed`, or cancelled | `refused` / `failed` | `failed` with `nextAttempt` like `failProxyRun` (`workflows/src/brigade-execute.js:2128-2138`), `blocked` when exhausted |

## Drain

`max_concurrent: 0` stops launches (agentq:602), but submits still queue and `agentq df` reports `accepting_jobs` from disk
alone (agentq:557). Instead `agentq drain [--wait]` and `agentq open` write `ROOT/state.json` under the queue lock, apart from
config.json so an operator edit never races it.

- `draining`, in the same locked step: no new grants; queued protocol 2 jobs end `refused`, reason `draining`, so their items
  move on at once; `starting` jobs already hold a grant and proceed. Protocol 2 submits get `unavailable`; protocol 1 submits
  are accepted and wait, as today. `df` reports `accepting_jobs: false`. A restarted pass re-applies the persisted state.
- `drained`: set by the pass when no grant is held; `agentq_worker_state` is emitted. `drain --wait` re-reads `state.json` every
  second and exits 0 on `drained`, 1 if `open` replaced the drain. `open` re-probes capacity and account health before the next grant.

## Collaboration

Codex `gpt-6.3-astra` (medium) answered independently, then critiqued my draft; a Codex `gpt-6.2-sol` red team and brigade's
review checked the revision. Codex's sandbox could not start here, so it read agentq pasted into its prompt. I checked every
accepted point against the code.

- **Agreed independently:** worker-side all-or-nothing admission across both protocols, account included; refuse only the
  impossible; synchronous first answer, then pushed events and a replayable wait; a drain state; accounts by config folder.
- **Codex corrected, verified and adopted:** runner setup, publishing and orphaned agents outlive one pid (agentq:706-742,
  755-757, 803-838); a late runner can overwrite a failed `starting` job (agentq:591-596, 699); the ceiling is `min(cap, total)`
  with keep; an explicit no-cap slot rule; decimal GB (agentq:469); keep covers the whole default request; inventory owns caps;
  only the pass grants; events saved with the job; `refused` missing from `TERMINAL` (agentq:86); ignored notify exits
  (agentq:689); skipped unreadable records (agentq:167-171); health in the runner's context; default account keeps its
  credentials; no automatic requeue; post-acceptance refusals follow the ladder.
- **Rejected:** a SQLite store (job.json under the lock is already one atomic authority); charging only remaining disk growth
  (needs `du` per worktree each pass, agentq:472-477); a macOS token file (unproven).

## Evidence

Run on this worker (a Linux container on a Windows host); home path and notify target redacted:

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
$ command -v nvidia-smi || echo "nvidia-smi: not found"; ls /dev/nvidia* /dev/dxg 2>&1 | wc -l   # both missing
nvidia-smi: not found
2
$ cat ~/agentq/config.json
{ "max_concurrent": 2, "default_agent": "claude", "use_rex": false, "default_timeout_minutes": 120, "notify_command": ["ssh", "<controller>", "notify"] }
$ d=$(mktemp -d); CLAUDE_CONFIG_DIR=$d claude auth status --json | <python filter printing three fields>; echo "exit=${PIPESTATUS[0]}"
{'loggedIn': False, 'configDirectory': '<tmpdir>', 'authMethod': 'none'}
exit=1
```

The cgroup allows 6 CPUs against `nproc` 24, and 12 GiB against the 15 GiB `free` sees; no GPU is visible.

## Risks and open decisions

- CPU and RAM grants are not enforced; a per-job cgroup on Linux would. Operator: is bookkeeping enough at first?
- A program outside agentq can take VRAM after admission, and the job may then fail and take its next rung.
- A proxy launch takes its leases before starting (`workflows/src/brigade-execute.js:2145`), as the remote launch will, and
  budgets stay drawn on release (`workflows/src/brigade-execute.js:1150-1155`, scripts/brigade-coord:1251-1253). Operator:
  forbid repo mutexes on remote items at first; accept a budget spent by a later refused job, or draw at `admitted`.
- macOS accounts the launchd agent cannot open: unavailable, or a long-lived token?
- Prototype first: usage-limit and auth markers per agent; the last-unit race, a late runner past 120 seconds, an orphaned
  agent, an unreadable job.json, `--next-event` after a dropped session.
- Defaults to calibrate: `agingMinutes` 15, `cooldownMinutes` 60, `queueMinutes` 30; zero or negative is refused.
