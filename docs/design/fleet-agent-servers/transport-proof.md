# Transport proof: fleet agent servers

Does bundle out, binary patch in, apply, tree check and commit lose nothing? This tests the fleet
ledger's `result-contract.md` (in the dish folder, not the repo): checks 1 protocol and requestId,
2 base = HEAD, 3 patch sha256, 4 `git apply --check --binary`, `--binary --index`, 5 write-tree =
resultTree, 6 secret scan. `transport-proof.sh` is a reference script that no gate runs.

## Answer

**Held.** A full bundle bootstraps a worker with no remote. `git diff --binary --full-index -M`
carried a changed binary, a NUL-free binary-looking file (a text hunk with CR bytes and trailing
spaces), a rename with an edit, a chmod +x, a deletion, names with spaces and a new nested
directory. Tree, bytes and modes matched the worker's. A base mismatch, a corrupted patch, a stale
requestId and lossy patches were refused with nothing committed; repeats were safe. This proves
tracked-tree fidelity only (see Risks).

**Broke, in the contract's wording rather than in git:**
1. A bundle cannot pin a bare commit id ("Refusing to create empty bundle"); it needs a named ref.
2. Repeat order: after the commit HEAD is past base, so check 2 refuses a landed resume.
3. A crash between apply and commit leaves the index at resultTree and `apply --check` fails.
   Resume must read the index (`git write-tree`), not only `HEAD^{tree}`.
4. Plain `git apply` follows the controller's `apply.whitespace`; with `fix` it quietly
   rewrote a file (5f), and only the tree check caught it.
5. `stewardCommitPrompt` commits the paths `git diff --cached --name-only` prints
   (`workflows/src/brigade-execute.js:404,412`). A rename prints only its new path, so the old
   path's deletion stayed staged and the commit missed resultTree (4b).
6. Git refuses a patch made without `--binary` only while the controller lacks the new blob (5c).
   Once an earlier attempt left the blob in the object store, git applies the stub (5c').

## Steps

1. Controller: a delivery branch with an unpushed commit and an item worktree on
   `wip/<delivery>/<item>`, as `makeWorkspace` makes it (`workflows/src/brigade-execute.js:117-121`).
   Bundle a pinned ref; check it with `list-heads` and `verify`. Code lines cited as of `d2f52c7`.
2. Worker: `git init`, fetch the ref from the bundle, make the six changes, commit, and write
   manifest.json, changes.patch, a report.md stub and verify.log.
3. Controller: `land` runs checks 1 to 5 with the amendments below, then commits unsigned. 4b
   replays today's path-limited commit. 5a to 5f: refusals in fresh clones (5c' reuses step 4's
   blobs). 6 to 6d: repeats. 7: transfer sizes for this repo.

## Evidence

`bash docs/design/fleet-agent-servers/transport-proof.sh` from a clean clone at aab8120 (the script's
last change; later commits touch only this file), exit 0. Step 7 numbers change with every commit.

```text
== 1. controller: repo, delivery branch, item worktree, pinned bundle
ok   bundle pins 34173dd213fe34c9ba4bc6ef1119c38e946fdafd (one head, complete history, 1236 bytes)
== 2. worker: clone from the bundle alone
ok   worker HEAD = base, no remote, fsck clean, 2 commits of history
==    worker: make the change (binary, rename, mode, delete, spaces, new dir)
     create mode 100644 assets/new-icon.bin; create mode 100644 docs/release notes.md; rename docs/{old name.txt => renamed note.txt} (84%)
     delete mode 100644 obsolete.txt; create mode 100644 src/new dir/deep/module.py; mode change 100644 => 100755 tool.sh
== 3. worker: result folder per result-contract.md
ok   changes.patch manifest.json report.md verify.log; patch 2982 bytes, resultTree f9cd92aaabbcf5878715714ddaaa695436b760ff
== 4. controller: checks in order, then commit
     checks 1 2 3 4 5, committed 121eccf, its tree = resultTree
ok   landed: tree, bytes, modes and diff --summary equal the worker's
== 4b. the staged-work commit step as written today, on the same applied patch
     committed tree 273d775 != resultTree f9cd92a; still staged: D docs/old name.txt
ok   path-limited commit drops the rename's old path; commit the verified index whole instead
== 5a. negative: base does not match HEAD
     checks 1, REFUSED at check 2 (base 34173dd213fe != HEAD 3f8de48b49fd)
ok   base mismatch: refused, HEAD unchanged, worktree clean
== 5b. negative: corrupted patch (hash mismatch)
     checks 1 2, REFUSED at check 3 (patch sha256 mismatch)
ok   corrupted patch: refused, HEAD unchanged, worktree clean
== 5c. negative: patch made without --binary (honest manifest, hash matches)
     git: error: missing binary patch data for 'assets/logo.bin'
     git: error: binary patch does not apply to 'assets/logo.bin'
     git: error: assets/logo.bin: patch does not apply
     (git alone refuses it here: the controller lacks the new blob)
     checks 1 2 3, REFUSED at check 4 (a 'Binary files differ' stub: patch not self-contained)
ok   patch without --binary: refused, HEAD unchanged, worktree clean
== 5c'. same patch where the controller already holds the new blobs (after step 4)
     plain git apply --check passes here: git finds the full-index blob ids locally
     checks 1 2 3, REFUSED at check 4 (a 'Binary files differ' stub: patch not self-contained)
ok   stub patch with blobs present: refused, HEAD unchanged, worktree clean
== 5d. negative: lossy patch that git apply accepts (mode lines and one binary stripped)
     plain git apply --check accepts it
     checks 1 2 3, REFUSED at check 5 (trial tree e9cf0164415c != resultTree f9cd92aaabbc; worktree untouched)
ok   lossy patch: refused, HEAD unchanged, worktree clean
== 5e. negative: requestId from another launch
     checks, REFUSED at check 1 (protocol or requestId)
ok   stale requestId: refused, HEAD unchanged, worktree clean
== 5f. controller with apply.whitespace=fix, apply run without --whitespace=nowarn
     checks 1 2 3, REFUSED at check 5 (trial tree 72e6d2f53282 != resultTree f9cd92aaabbc; worktree untouched)
     git: warning: 1 line applied after fixing whitespace errors.
ok   whitespace-fixed apply: refused, HEAD unchanged, worktree clean
ok   same config with --whitespace=nowarn: lands, tree = resultTree
== 6. repeat safety
     checks 1, HEAD has this request's trailer, parent = base, tree = resultTree: already landed
ok   second run after commit: no apply, no new commit
== 6b. repeat after a crash between apply and commit
     checks 1 2 3 4 (result already staged, apply skipped) 5, committed 121eccf, its tree = resultTree
ok   resume with the patch already staged: skipped apply, committed once
== 6c. crash resume with an unstaged edit on top of the staged result
     checks 1 2 3, REFUSED at check 4 (index = resultTree but the worktree has other edits)
ok   refused; nothing committed, staged result and the edit both kept
== 6d. HEAD with parent = base and tree = resultTree but no request trailer
     checks 1, REFUSED at check 2 (base 34173dd213fe != HEAD 8b81f0ed3a2f)
ok   untagged commit with the same tree: refused, HEAD unchanged, worktree clean
== 7. transfer cost for the checkout this script sits in
     at aab8120: 772 commits, 845 tracked files
     full bundle 4912435 bytes; HEAD~10..HEAD bundle 88308 bytes; last commit's patch 6929 bytes
ok   an incremental bundle needs its prerequisite commits; a fresh worker needs the full bundle
ALL CHECKS PASSED
```

## Sizes

Full bundle 4.9 MB, needed by a fresh worker; last 10 commits 88 KB but unusable on an empty repo;
demo patch 3 KB. About 5 MB a cook is cheap over SSH; incremental bundles can wait.

## Changes this suggests to result-contract.md

- **Pin a ref** `refs/brigade/base/<delivery>/<item>/a<rung>` and record its commit at launch.
- **Order:** 1; repeat guard; 2; 3; 4 refuses any `Binary files ... differ` line and a dirty
  worktree, then trial-applies on a temp index (`GIT_INDEX_FILE`, `git apply --cached`); 5 trial
  tree = resultTree; then the real `apply --check --index`, `apply --index`, write-tree again;
  6; commit; HEAD^{tree} = resultTree. Every apply uses `--binary --whitespace=nowarn`.
- **Repeat guard:** HEAD has a `Brigade-Request: <requestId>` trailer, HEAD^ = base and
  HEAD^{tree} = resultTree. Tree and parent alone do not tie a commit to an attempt (6d).
- **Staged resume:** skip apply only when nothing is unstaged or untracked; otherwise stop (6c).
- **Commit the verified index whole.** Do not reuse the path-list commit or its `committed: false`
  gate (`brigade-execute.js:397-400`): the worker's report may say it committed. Check scope on
  `git diff --cached --no-renames --name-only -z` so both sides of a rename count.
- **Worker diff:** add `--no-ext-diff --no-textconv --no-color` (untested). **no_changes:** no
  patch, resultTree = base.tree; landing refuses a commitless branch (`brigade-execute.js:1754-1755`).

## Collaboration

Codex `gpt-6.3-astra` (medium) answered blind, then critiqued the draft (unable to run the script).
- **Agreed:** lossless at tree level; named ref; guard first; `--whitespace=nowarn`; stub risk.
- **Codex corrected, verified:** trial apply on a temp index (now in `land`); refuse a staged
  resume with other edits (6c); keep scope checks when committing the index whole
  (`brigade-execute.js:407-409`); the commit gate trusts the report (`:397-400`); no_changes
  has no landing path (`config.js:381`); bind repeats to the attempt (trailer, 6d).
- **Rejected:** "never reset after a failed tree check": the reset follows a required clean
  worktree, and the trial index now catches mismatches first. Its attempt-binding citation
  (`brigade-execute.js:1703-1704`) is dispatch code, though the point stands. Its fresh-clone
  self-containment test became the lexical stub check.

## Risks

- Untested: `.gitattributes` eol and filters, autocrlf, LFS, submodules, symlinks, and a worker
  with `core.filemode=false`, which never stages a chmod (use `update-index --chmod=+x`).
- Gitignored env files copied into worktrees (`brigade-execute.js:372-382`) never reach a worker.
- The hash detects corruption, not tampering (trust rests on SSH). Real commits are signed and
  may run hooks, so the post-commit tree check stays after them.
