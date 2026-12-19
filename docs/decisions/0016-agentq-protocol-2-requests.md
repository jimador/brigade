# 0016 agentq protocol 2 requests

## Context

A placed cook, job or verify reaches a worker as an `agentq submit --protocol 2` payload: a tar
of `request.json`, `prompt.md` and `base.bundle`. The worker refuses any other tar entry, keys
idempotency on the request id plus a hash of the three files, and prints one JSON reply. The
request is the only thing the controller sends across that boundary, so whatever builds it
decides what a worker can be told to do.

## Decision

`scripts/lib/agentq-request.mjs` holds Brigade's side of the submit. It is pure: no file, clock
or network access.

- `requestIdFor` gives `<dish>/<item>/<operation>/a<rung>/<stamp>`. Each part must be present and
  free of `/`, and the whole id must match the worker's `REQUEST_ID` pattern, else it throws.
  The same inputs always give the same id, so a retry after a dropped connection is a repeat.
- `baseRefFor` gives `refs/brigade/base/<delivery>/<item>/a<rung>`, one ref per attempt.
- `buildRequest` copies only the allow-listed keys (`requestId`, `operation`, `agent`,
  `account`, `model`, `baseRef`, `baseCommit`, `repo`, `title`, `timeoutMinutes`, `resources`,
  `sizeEstimate`, `recipe`, `gate`), and the nested objects have allow-lists of their own. Any
  other key is a problem. When there is any problem the request is `null`, so a bad request
  cannot be sent by mistake.
- `operation` defaults to `cook` and is always written. A cook needs `agent` `claude` or
  `codex`. A job and a verify carry no `agent` or `account`. A job needs `recipe` and
  `sizeEstimate`; a verify needs a non-empty `gate`. `recipe` outside a job and `gate` outside a
  verify are problems.
- `recipe.sha256` is the lowercase hex SHA-256 of the recipe text's UTF-8 bytes. When
  `recipe.content` is given, its hash must match. The JSON form of the text and a base64 digest
  never count.
- Keys are written in one fixed order whatever order the caller used, so the same content gives
  the same `request.json` bytes and the worker's repeat check works.
- `capabilityProblems` refuses a worker whose facts do not say `protocol: 2`, treats a missing
  `operations` list as `['cook']`, and refuses an operation the worker does not advertise.
- `parseSubmit` turns the reply and exit code into `queued`, `repeat`, `refused` or `error`.
  Anything that is not one of the three known replies is `error` with the raw text in `detail`.

## Use cases

- A cook rework submits `acme/parser/cook/a2/<stamp>`; the SSH call drops and the retry comes
  back `repeat` with the first job id instead of starting a second cook.
- A job whose recipe file changed after its hash was taken is stopped at the controller, before
  any tar is built.
- A worker still on protocol 1, or one that only cooks, is skipped for a verify with a reason
  the operator can read.
- A caller that adds a `push` or a token field to the input gets a problem, never a request.

## Consequences

- Adding a request field means changing the allow-list here and the worker together.
- Validation the worker also does (request id pattern, base commit) runs twice. The controller
  copy gives an earlier, clearer error; the worker stays the authority at admission.
- Tar and bundle building, SSH and reading results live elsewhere and call this module.
