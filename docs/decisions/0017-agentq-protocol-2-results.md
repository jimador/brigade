# 0017 agentq protocol 2 results

## Context

After a placed cook, job or verify finishes, the worker leaves a result folder
(`manifest.json`, `changes.patch` for `changes` only, `report.md`, `verify.log`, `agent.log`)
and answers `agentq status`, `agentq wait` and `agentq ack`. Every one of those values is
written on the worker. Before the controller applies a patch or records a run, it has to decide
which of them it can believe, and the only safe answer is: none, until they agree with what the
controller itself recorded when it launched the job.

## Decision

`scripts/lib/agentq-result.mjs` holds Brigade's side of reading results. It is pure: no file,
clock or network access.

- `admissionOf` and `parseStatus` read `job.json` and give one of four answers. `finished`:
  the status is `done`, `failed` or `cancelled` and agentq set `started`. `never-started`: the
  status is terminal but `started` is missing or blank, so the worker never ran the job and its
  budget hold is given back. `admitted`: `started` is set and the status is not terminal.
  `queued`: anything else. The tests `E4 admissionOf gives queued before the job starts and
  admitted once it is running` and `R6 admissionOf gives never-started for a job that ended
  before it started` in `test/scripts/agentq-result.test.mjs` cover the four cases. An
  unreadable reply gives nulls, never a guessed status. Only a literal `acked: true` counts.
- `parseWait` takes the reply and the exit code together. `done` needs status `done` and exit
  0; `timeout` needs `timeout: true` and exit 2. A reply that disagrees with its exit code is
  not finished. `parseAck` needs a job id and a literal `acked: true`.
- `manifestProblems(manifest, operation)` checks shape only: `protocol` 2, string `requestId`
  and `jobId`, a 40-hex `base.commit`, and an `outcome` from `COOK_OUTCOMES` for a cook or
  `RUN_OUTCOMES` (`completed`, `failed`) for a job or a verify, so `completed` is refused for a
  cook. `changes` needs a 64-hex `patchSha256` and a 40-hex `resultTree`; `no_changes` and
  `blocked` need `patchSha256` null; `failed` needs only a `reason`, since a run can fail before
  it has a tree or a start time. `completed` needs an integer `exitCode` and an `outputs` list.
- Each output is `{ path, bytes, sha256, file }` (fetched with the result) or
  `{ path, bytes, sha256, retained: true }` (left on the worker); both at once, or any other
  key, is a problem. `path` and `file` must be relative with no `..` segment, no leading `/`, no
  backslash and no NUL byte. `bytes` is a safe whole number of at least 0, `sha256` 64
  lowercase hex.
- `checkResult({ manifest, launch, patchSha256 })` runs the first three result checks and
  returns only the first failure, in order: `protocol`, `request-id` (against
  `launch.requestId`), `base` (against `launch.baseCommit`), and for `changes` only
  `patch-hash` (against the controller's own hash of the fetched patch). The controller's
  values must themselves be well formed, so a missing launch value never matches a missing
  manifest value. `manifest.account` is the account the worker used, so nothing is compared
  with it.

Fixtures in `test/fixtures/agentq/` (see `CAPTURED.md`): `manifest-changes.json`,
`manifest-no_changes.json`, `manifest-blocked.json`, `manifest-failed.json`,
`status-queued.json`, `status-running.json`, `wait-done.json` and `ack.json` are captured from
agentq. `manifest-completed.json` and `manifest-completed-retained.json` are contract-authored
until agentq writes a `completed` manifest; their `_note` key is dropped before use.

## Use cases

- A result folder fetched for request `acme/parser/cook/a1/<stamp>` carries another request id
  (a stale folder, a mixed-up job id): `request-id`, and nothing is applied.
- A worker reports `changes` with a hash that does not match the patch the controller fetched:
  `patch-hash`, the attempt ends and the item moves to its next rung.
- A job reports a terabyte checkpoint as a retained output; it passes with its hash recorded and
  stays on the worker until acknowledged.
- A job output named `../../.ssh/config` or `/etc/passwd` is a problem before any caller joins
  it onto a local folder.
- `agentq wait` prints `status: done` but exits 1 after a dropped connection: not done, so the
  planner waits again instead of fetching a half-written folder.

## Consequences

- The later checks (trial apply and the `resultTree` comparison, the secret scan) and mapping a
  checked result to a cook result build on this module and live elsewhere.
- Adding a manifest field the controller relies on means changing this check and the worker
  together. Fields the check does not name (`worker`, `agent`, `model`, `measurements`, times)
  pass through unchecked and must not be trusted by a caller.
- The contract-authored `completed` fixtures are replaced by captured ones once agentq writes
  that outcome.
