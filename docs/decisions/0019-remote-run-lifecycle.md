# 0019: One launch record and one state table for every remote run

## Context

Remote cook, job and verify runs, and the busser that tidies after them, each need to know
what was sent, to which machine, under which request id, and how far the run got. Proxy items
keep that only in workflow args and in the run folder name `<dish>/runs/<slug>-<stamp>-a<rung>`,
so a controller that restarts mid-launch has to guess whether the submit went out. Budgets add
a second problem: a hold is reserved before the submit, drawn when the worker admits the job
(0018), and given back when it never runs. If each caller decided those moves for itself, one
of them would release a hold on a run that is still going, or draw one twice.

## Decision

`scripts/lib/remote-run.mjs` holds the shared shape, as pure functions.

- **Launch record.** `launch.json` in the run folder holds `requestId`, `operation`, `host`,
  `jobId`, `baseRef`, `baseCommit`, `payloadSha256`, `rung`, `holds: [{ lease, amount }]`,
  `runDir`, `launchedAt` and `runState`, and no other key. It is written once, before the
  submit. After that only `runState` changes, plus `jobId` the first time the worker names the
  job: `jobId` is null while `launching`, required once `admitted`, `finished` or `imported`,
  and may be null in the other states. `runDir` must be absolute, because `brigade-coord`
  resolves `--run-dir` against its own working folder and the hold is keyed on it.
  `launchRecordProblems` checks all of this and returns a list of problems.
- **Did it happen.** Whether a submit went out is read from the stored `requestId` and
  `runState`, never inferred. A record still `launching` is retried with the same `requestId`;
  agentq answers a repeat with the first job, and `res-reserve` returns the hold it already has
  for the same owner and run folder, so the retry is safe (OR21).
- **States and moves.** `RUN_STATES` is `launching, submitted, admitted, finished, imported,
  refused, failed, unknown`. `nextRunState(state, event)` allows exactly:

  | From | Event | To |
  |---|---|---|
  | launching | submitted | submitted |
  | submitted | admitted | admitted |
  | submitted | refused | refused |
  | admitted | finished | finished |
  | finished | imported | imported |
  | any non-terminal | lost | unknown |
  | unknown | admitted | admitted |
  | unknown | finished | finished |
  | submitted, unknown | never-started | failed |
  | launching, submitted, admitted | failed | failed |

  Every other move throws. `imported`, `refused` and `failed` are terminal. `submitted` cannot
  jump to `finished`: a caller whose status poll already reads finished makes the `admitted`
  move first, so the hold is finalized.
- **Hold actions.** `holdActions(from, to)` names the budget command a move needs:
  `reserve` before `launching -> submitted`; `finalize` on any move to `admitted` and on
  `unknown -> finished`; `release` on `submitted -> refused`, `submitted -> failed` and
  `unknown -> failed`; nothing
  on any move to `unknown`, on `launching -> failed`, or on `admitted -> failed`. Lost contact
  is never proof a run is dead, so it never gives money back (OR9, OR21).
- **Never started.** `admissionOf` reads `never-started` for a job that ended before agentq set
  `started`, such as one cancelled while queued, and `finished` only once `started` is set. The
  `never-started` event moves `submitted` or `unknown` to `failed` and releases the hold, since
  the worker never ran the job.
- **Resume rule.** `finalize` and `release` run after the state is written, so a controller that
  dies in between leaves the hold reserved. Before any other move, a resumed run reads its
  hold's state and runs what `pendingHoldAction(state, holdState, { admitted })` names. It names a
  command only while the hold is still reserved, so a second resume runs nothing. A `failed` run
  also passes whether its job ever started.
- **Eligibility.** `remoteEligible({ rung, heavy })` is true only for rung 1 of an item that is
  not heavy. Rework and heavy rungs stay local (OR7). A cook launch record with any other rung
  is a problem.
- **Resources.** `requestResources(requires, sizeEstimate)` always asks for one slot, copies
  `cpu`, `ramGiB` and the GPU `count` and `minFreeVramMiB`, and sets `diskGiB` to
  `scratchGiB + outputsGiB` when a size estimate is given (its own `scratchGiB` first, then
  `requires.scratchGiB`), else to `requires.scratchGiB`. A dimension nobody asked for is left out.
- **Cook result.** `cookResultFrom(manifest, facts)` maps `changes` and `no_changes` to `done`
  and `blocked` to `blocked`, with `filesChanged` from `facts.numstat` (`git apply --numstat -z`
  on the fetched patch), `summary` and `blockedReason` from the report's sections. `failed`, both
  run outcomes and an unreadable manifest give null. So does a patch that disagrees with its
  outcome: `changes` with no files, or `no_changes` or `blocked` with some.
- **PLAN.md fields.** `planRemoteFields(record)` copies `host`, `jobId`, `requestId` and
  `operation` into `{ host, job_id, request_id, operation }`.

## Use cases

- A dish launches a cook: it writes `launch.json` as `launching`, reserves 4 credits, submits
  and records `submitted`. The worker's status shows `started`, `admissionOf` reads `admitted`,
  the dish records `admitted` with the job id and runs `res-finalize`; 4 credits are drawn.
- The worker refuses the submit. The dish records `refused` and runs `res-release`; the 4
  credits come back.
- The controller loses SSH while the job runs. The run goes to `unknown` and its hold stays as it
  was. When contact returns and the job has finished, `unknown -> finished` finalizes the hold;
  if it was already drawn, `res-finalize` draws nothing more.
- The controller dies between reserving and recording `submitted`. On resume the record still
  says `launching`, so the launch is retried with the stored request id; both the reserve and
  the submit come back as the ones already made.

## Consequences

- Remote cook, job, verify and the busser read and move runs through one table, and a move
  outside it fails loudly instead of writing a state the run could not reach.
- A run that goes from `launching` straight to `unknown` may have no reserved hold yet. Its
  caller retries the launch rather than finalizing; who runs the hold commands is still open (Q2).
- An admitted run that later fails keeps its budget spent, as 0018 already does for any
  admitted work.
- Execute changes, SSH, fetching results and writing `launch.json` are left to the callers that
  use this module.
