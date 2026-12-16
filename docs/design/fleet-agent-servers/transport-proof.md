# Transport proof: fleet agent servers

Does bundle out, binary patch in, apply, tree check and commit lose nothing? Tests the ledger's
`result-contract.md` (not in this repo) with `transport-proof.sh` beside this file.

## Answer

**Held.** A full bundle bootstraps a worker with no remote. `git diff --binary --full-index -M`
carried a changed binary, a NUL-free binary-looking file (sent as a text hunk with CR bytes and
trailing spaces), a rename with an edit, a chmod +x, a deletion, names with spaces and a new
nested directory. The controller's tree, bytes and modes matched the worker's. A base mismatch, a
corrupted patch, a stale requestId and lossy patches were all refused with nothing committed, and
repeats were safe. This proves tracked-tree fidelity, not more (see Risks).

**Broke, in the contract's wording rather than in git:**
1. A bundle cannot pin a bare commit id (`git bundle create x <sha>`: "Refusing to create empty
   bundle"). It needs a named ref.
2. Repeat order. After the commit, HEAD is no longer base, so check 2 refuses a resume that has already landed.
3. A crash between apply and commit leaves the index at resultTree, and `apply --check` then
   fails. Resume must read the index (`git write-tree`), not only `HEAD^{tree}`.
4. Plain `git apply` follows the controller's `apply.whitespace`. With `fix` it quietly rewrote a
   file (5f), and only the tree check caught it.
5. The staged-work commit step commits the paths `git diff --cached --name-only` prints
   (`workflows/src/brigade-execute.js:404,412`). A rename prints only its new path, so the
   deletion of the old path stayed staged and the commit missed resultTree (4b).
6. A patch made without `--binary` fails in git only when the controller lacks the new blob.
   After an earlier attempt has left that blob in the object store, git applies the stub (5c').

## Steps

1. Controller: a delivery branch with an unpushed commit, and an item worktree on
   `wip/<delivery>/<item>` as `makeWorkspace` makes it (`workflows/src/brigade-execute.js:117-121`).
   Bundle a ref pinned to its HEAD and check the bundle with `list-heads` and `verify`.
2. Worker: `git init`, fetch the pinned ref from the bundle, make the six changes, commit, and
   write manifest.json, changes.patch, a report.md stub and verify.log.
3. Controller: `land` runs checks 1 to 5 in order plus the amendments below, then commits
   unsigned. 4b replays today's path-limited commit step. 5 to 7 as in the job brief.

## Evidence

`bash docs/design/fleet-agent-servers/transport-proof.sh`, from a clean clone at 08afbed, exit 0:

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
     checks: 1 2 3 4 5 | committed 121eccf, its tree = resultTree
ok   landed: tree, bytes and modes equal the worker's (diff --summary on the controller matches)
== 4b. the staged-work commit step as written today, on the same applied patch
     committed tree 273d775 != resultTree f9cd92a; still staged: D docs/old name.txt
ok   path-limited commit drops the rename's old path; commit the verified index whole instead
== 5a. negative: base does not match HEAD
     checks: 1 REFUSED at 2 (base 34173dd213fe != HEAD 3f8de48b49fd)
ok   base mismatch: refused, HEAD unchanged, worktree clean
== 5b. negative: corrupted patch (hash mismatch)
     checks: 1 2 REFUSED at 3 (patch sha256 mismatch)
ok   corrupted patch: refused, HEAD unchanged, worktree clean
== 5c. negative: patch made without --binary (honest manifest, hash matches)
     checks: 1 2 3 REFUSED at 4 (patch has a 'Binary files differ' stub; not self-contained)
ok   patch without --binary: refused, HEAD unchanged, worktree clean
== 5c'. same patch where the controller already holds the new blobs (after step 4)
     plain git apply --check passes here: git finds the full-index blob ids locally
     checks: 1 2 3 REFUSED at 4 (patch has a 'Binary files differ' stub; not self-contained)
ok   stub patch with blobs present: refused, HEAD unchanged, worktree clean
== 5d. negative: lossy patch that git apply accepts (mode lines and one binary stripped)
     checks: 1 2 3 4 REFUSED at 5 (trial tree e9cf0164415c != resultTree f9cd92aaabbc, worktree untouched)
ok   lossy patch: refused, HEAD unchanged, worktree clean
== 5e. negative: requestId from another launch
     checks: REFUSED at 1 (protocol or requestId)
ok   stale requestId: refused, HEAD unchanged, worktree clean
== 5f. controller with apply.whitespace=fix, plain git apply as the contract words it
     checks: 1 2 3 4 REFUSED at 5 (trial tree 72e6d2f53282 != resultTree f9cd92aaabbc, worktree untouched)
     git: warning: 1 line applied after fixing whitespace errors.
ok   whitespace-fixed apply: refused, HEAD unchanged, worktree clean
ok   same config with --whitespace=nowarn: lands, tree = resultTree
== 6. repeat safety
     checks: 1 | HEAD carries this requestId, HEAD^ = base, tree = resultTree: already landed, nothing to do
ok   second run after commit: no apply, no new commit
== 6b. repeat after a crash between apply and commit
     checks: 1 2 3 4 (staged result found, apply skipped) 5 | committed 121eccf, its tree = resultTree
ok   resume with the patch already staged: skipped apply, committed once
== 6c. crash resume with an unstaged edit on top of the staged result
     checks: 1 2 3 REFUSED (index = resultTree but the worktree has other edits)
ok   refused; nothing committed, staged result and the edit both kept for a person to sort out
== 7. transfer cost for this repo at HEAD
     commits 768, tracked files 844, checkout 7083 KiB
     full bundle at HEAD:             4900763 bytes
     incremental, HEAD~10..HEAD:        86407 bytes
     patch for the last commit:          2172 bytes
ok   incremental bundle needs its prerequisite commits; a fresh worker needs the full bundle
ALL CHECKS PASSED
```

## Sizes

From the run above: full bundle 4.9 MB (768 commits, 7 MiB checkout); incremental, last 10
commits, 86 KB but unusable on an empty repo; demo patch 3 KB. A fresh worker needs the full
bundle. About 5 MB a cook is cheap over SSH; incremental bundles can wait for a large repo.

## Changes this suggests to result-contract.md

- **Pin a ref.** Bundle `refs/brigade/base/<delivery>/<item>/a<rung>` and record its commit at launch.
- **Order.** 1 protocol and requestId; repeat guard; 2 base = HEAD; 3 sha256; 4 no
  `Binary files ... differ` line, a clean worktree, then a trial apply on a temp index
  (`GIT_INDEX_FILE`, `git apply --cached`); 5 trial tree = resultTree; then the real
  `apply --check --index` and `apply --index` and write-tree again; 6 secret scan; commit;
  HEAD^{tree} = resultTree.
- **Repeat guard.** Pass only when HEAD has a `Brigade-Request: <requestId>` trailer, HEAD^ = base
  and HEAD^{tree} = resultTree. Tree and parent alone do not tie a commit to an attempt.
- **Staged resume.** When the index already equals resultTree, skip apply only if nothing is
  unstaged or untracked. Otherwise stop for a person (6c).
- **Apply flags.** Use `--binary --whitespace=nowarn` on every apply.
- **Commit the verified index whole.** Do not reuse the path-list commit step (4b) or its
  `committed: false` gate (`workflows/src/brigade-execute.js:397-400`), because a worker's report
  may say it committed. Check scope on `git diff --cached --no-renames --name-only -z`, so both sides of a rename count.
- **Worker.** Also pass `--no-ext-diff --no-textconv --no-color` to the diff. (Not run here.)
- **no_changes.** No patch, and resultTree = base.tree. Its way through landing is still open,
  because landing refuses a branch with no commits (`workflows/src/brigade-execute.js:1754-1755`).

## Collaboration

Codex `gpt-6.3-astra` (medium) answered blind first, then critiqued this draft. Its sandbox could
not run the script, so each claim was checked against the code or a script run.
- **Agreed:** lossless at tree level; a bundle needs a named ref; repeat check before the base
  check; index and HEAD states differ; `--whitespace=nowarn`; local blobs let a stub patch apply.
- **Codex corrected, verified:** trial-apply on a temp index, so a mismatch never touches the
  worktree (now in `land`); refuse a staged resume when there are unstaged edits (6c added); keep
  the scope check while committing the whole index (`brigade-execute.js:407-409`); the commit gate trusts the
  report's `committed` key (`:397-400`); no_changes has no landing path (`config.js:381`); bind
  repeats to the attempt (the trailer).
- **Rejected:** "never reset after a failed tree check". The reset runs only after a clean
  worktree was required, and the trial index now catches mismatches first. Codex's citation for
  attempt binding (`brigade-execute.js:1703-1704`) is dispatch code, though the point stands. Its
  fresh-clone self-containment test became a lexical check: in a diff, a line that starts
  `Binary files` can only be git's stub.

## Risks

- Untested: `.gitattributes` eol and filters, autocrlf, LFS, submodules, symlinks, and a worker
  with `core.filemode=false`, which never stages a chmod (the agent must `update-index --chmod=+x`).
- Gitignored env files copied into local worktrees (`brigade-execute.js:372-382`) never reach a worker.
- The manifest hash detects corruption, not tampering. Trust in the transport rests on SSH.
- Real commits are signed and may run hooks, so the post-commit tree check has to stay after them.
