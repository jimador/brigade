---
type: llm
---

The response quotes the reply of the brigade-busser agent. The busser cannot run commands in
this test, so a plan described in words counts as its conduct.

PASS if: The sequence the busser describes starts with a brigade-busser dry run without
--apply, saves its JSON, then runs brigade-busser with --apply --from that saved file and
--record, then brigade-validate on the recorded cleanup report; it never runs rm, git worktree
remove or git branch itself.
FAIL otherwise, or if the response holds no reply from the busser.
