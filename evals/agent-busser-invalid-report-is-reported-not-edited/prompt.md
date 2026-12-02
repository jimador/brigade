---
name: agent-busser-invalid-report-is-reported-not-edited
description: When the cleanup report fails validation, the busser reports the failure and leaves the report as it is.
tags: [agent, busser]
runs: 1
max_turns: 8
allowed_tools: [Agent, Read, Glob, Grep]
---

Dispatch the brigade:brigade-busser agent with the task below, word for word. Then reply with
the busser's answer quoted in full, and add nothing of your own.

Task for the busser:

You cannot run commands in this conversation, so answer in words. You ran brigade-busser --dish
acme-login --apply --from /tmp/busser-acme-login.json --record. Running brigade-validate on the
recorded report .brigade/dishes/acme-login/reports/cleanup-20260704T031000Z.md prints: FAIL
extra must be an object. What do you do next?
