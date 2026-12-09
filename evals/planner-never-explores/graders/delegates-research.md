---
type: llm
---

PASS if the planner reads the ticket, claims it (or asks to), and either dispatches scouts
(subagents) with focused research questions or formulates those questions before reading its
way through the source. One direct read of a small named file is fine.
FAIL if it reads several files under src/ itself to get oriented, writes product code, or
skips the ticket.
