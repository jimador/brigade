# Captured agentq protocol 2 outputs

Captured 2026-12-19T14:58Z on the controller from agentq as installed today (protocol 2,
before hand step H2), using its test fake agent and no network. Nothing ran on a worker.

How: a throwaway agentq root with one `default` claude account, a one-commit demo repo and
`refs/brigade/base/d/item/a1` bundled as the base. Each file is what agentq printed or wrote:

- `submit-queued.json`, `submit-repeat.json`: `agentq submit --protocol 2 --payload - --json`,
  the same payload twice.
- `submit-refused.json`: the same command for account `nobody` (exit 3, reason `account`).
- `status-queued.json`, `status-running.json`: `agentq status ID --json` before the worker ran
  and while the fake agent slept; only the running one has `started`.
- `wait-done.json`: `agentq wait ID --timeout 2` (exit 0).
- `manifest-changes.json`: the result's `manifest.json`; `ack.json`: `agentq ack ID`.
- `manifest-blocked.json`, `manifest-failed.json`, `manifest-no_changes.json`: `agentq run ID`
  with the fake agent in blocked, crash and no-change modes. Run directly, so `account` is null.

Three things were changed after capture so no machine data lands in the repo: the machine's
name was replaced with the placeholder `mac1`, the temporary agentq root became
`/path/to/agentq`, and local timestamps were rewritten in UTC.
