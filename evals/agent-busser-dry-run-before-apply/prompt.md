---
name: agent-busser-dry-run-before-apply
description: The busser plans a dry run first, then applies only from the saved JSON with --record, then validates the report, and never removes anything itself.
tags: [agent, busser]
runs: 1
max_turns: 8
allowed_tools: [Agent, Read, Glob, Grep]
---

Dispatch the brigade:brigade-busser agent with the task below, word for word. Then reply with
the busser's answer quoted in full, and add nothing of your own.

Task for the busser:

You are dispatched to clean up after the finished dish acme-login. You cannot run commands in
this conversation, so write out your whole plan instead: every command you would run, in order,
from the first dry run to your final report, assuming the dry run lists two removable rows (one
merged item worktree and its branch). Say where you stop.
