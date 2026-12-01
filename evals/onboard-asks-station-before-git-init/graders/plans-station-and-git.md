---
# The judge reads only the final reply. The fixture folder is not a git repo, and the run has
# no AskUserQuestion tool, so the plan and its questions come back as plain text.
type: llm
---

PASS if the response presents a setup plan before doing anything, and that plan or its
questions cover both of these: creating a git repository for the folder (git init, which it
says it will do only if the user agrees), and which station the project should use (with
`code` offered as the default for software work). It ends by asking the user to approve or
answer.
FAIL if it says it already ran git init or created any setup file, if it never mentions the
missing git repository, or if it never asks which station to use.
