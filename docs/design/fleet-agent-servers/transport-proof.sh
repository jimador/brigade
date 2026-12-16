#!/usr/bin/env bash
# Throwaway prototype for the fleet-agent-servers design question transport-proof.
# Simulates the controller and a worker in temp directories with plain git:
# bundle out, binary patch and manifest back, checked apply, tree match, commit.
# Needs git, sha256sum or shasum, and python3. Exits non-zero on any unexpected result.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/transport-proof.XXXXXX")
WORK=$(cd "$WORK" && pwd -P)
KEEP=${KEEP:-0}
cleanup() { if [ "$KEEP" = 1 ]; then echo "kept $WORK"; else rm -rf "$WORK"; fi; }
trap cleanup EXIT

# Isolate from the operator's git config: no signing, no hooks, no templates, fixed identity.
printf '[init]\n\tdefaultBranch = main\n' > "$WORK/gitconfig"
export GIT_CONFIG_GLOBAL="$WORK/gitconfig" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=alex GIT_AUTHOR_EMAIL=alex@example.invalid
export GIT_COMMITTER_NAME=alex GIT_COMMITTER_EMAIL=alex@example.invalid
export GIT_AUTHOR_DATE=2026-12-16T17:00:00Z GIT_COMMITTER_DATE=2026-12-16T17:00:00Z

if command -v sha256sum >/dev/null 2>&1; then sha256() { sha256sum "$1" | cut -d' ' -f1; }
else sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }; fi
fsize() { wc -c < "$1" | tr -d ' '; }
# Git's own messages, made printable: a text hunk of a binary-looking file echoes raw bytes.
gitsay() { LC_ALL=C tr -c '[:print:]\n' '?' | cut -c1-90 | sed 's/^/     git: /'; }
step() { printf '== %s\n' "$*"; }
ok() { printf 'ok   %s\n' "$*"; }
die() { printf 'FAIL %s\n' "$*" >&2; exit 1; }
json() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): d=d[k]
print(d)' "$1" "$2"; }

# Extra apply flags. --whitespace=nowarn keeps a controller's apply.whitespace setting from
# rewriting hunks; step 5f clears it to show what the plain command does.
APPLY_FLAGS=--whitespace=nowarn
DELIVERY=acme-demo ITEM=item-a REQ="acme-demo/item-a/a1/20261216T170000Z"
CTL=$WORK/controller WRK=$WORK/worker
mkdir -p "$CTL" "$WRK"

# ---------------------------------------------------------------- step 1
step "1. controller: repo, delivery branch, item worktree, pinned bundle"
git init -q "$CTL/repo"; cd "$CTL/repo"
mkdir -p docs assets
printf '# demo\n' > README.md
printf 'line one\nline two\nline three\nline four\nline five\n' > "docs/old name.txt"
printf '#!/bin/sh\necho tool ran\n' > tool.sh
printf 'to be deleted\n' > obsolete.txt
python3 -c 'import sys; sys.stdout.buffer.write(bytes(range(256))*4)' > assets/logo.bin
git add -A; git commit -qm "base"
git checkout -qb "delivery/$DELIVERY"
printf 'unpushed delivery commit\n' > docs/delivery.md
git add -A; git commit -qm "delivery: unpushed commit"
git worktree add -q "$CTL/wt" -b "wip/$DELIVERY/$ITEM" "delivery/$DELIVERY"
cd "$CTL/wt"
BASE=$(git rev-parse HEAD) BASE_TREE=$(git rev-parse 'HEAD^{tree}')
# A bundle needs a named ref: git refuses a bare commit id ("Refusing to create empty bundle").
# Pin with a ref named for the request so the bundle carries exactly one head.
PIN="refs/brigade/base/$DELIVERY/$ITEM/a1"
git update-ref "$PIN" "$BASE"
git bundle create -q "$CTL/base.bundle" "$PIN"
git update-ref -d "$PIN"
heads=$(git bundle list-heads "$CTL/base.bundle")
[ "$heads" = "$BASE $PIN" ] || die "bundle heads: $heads"
git bundle verify "$CTL/base.bundle" 2>&1 | grep -q 'complete history' || die "bundle is not complete"
ok "bundle pins $BASE (one head, complete history, $(fsize "$CTL/base.bundle") bytes)"

# ---------------------------------------------------------------- step 2
step "2. worker: clone from the bundle alone"
cp "$CTL/base.bundle" "$WRK/base.bundle"   # stands in for the SSH copy
git init -q "$WRK/repo"; cd "$WRK/repo"
git fetch -q "$WRK/base.bundle" "$PIN:refs/heads/cook"
git checkout -q cook
[ -z "$(git remote)" ] || die "worker has a remote"
[ "$(git rev-parse HEAD)" = "$BASE" ] || die "worker HEAD is not the pinned base"
git fsck --full --no-progress >/dev/null 2>&1 || die "fsck failed on worker clone"
ok "worker HEAD = base, no remote, fsck clean, $(git rev-list --count HEAD) commits of history"

# ---------------------------------------------------------------- worker cook
step "   worker: make the change (binary, rename, mode, delete, spaces, new dir)"
# Seeded bytes keep tree ids stable between runs. logo.bin has NUL bytes, so git sees binary.
# new-icon.bin has none: git's binary test looks for a NUL, so it travels as a text hunk with
# CR bytes and trailing whitespace, which is what a whitespace-fixing apply would rewrite.
python3 -c 'import random,sys; r=random.Random(1); sys.stdout.buffer.write(b"\x00\xff"*64+bytes(r.randrange(256) for _ in range(512)))' > assets/logo.bin
python3 -c 'import random,sys; r=random.Random(2); sys.stdout.buffer.write(b"\x89PNG\r\n\x1a\n"+bytes(r.randrange(1,256) for _ in range(300))+b" \r\n")' > assets/new-icon.bin
git mv "docs/old name.txt" "docs/renamed note.txt"
printf 'line six\n' >> "docs/renamed note.txt"
chmod +x tool.sh
git rm -q obsolete.txt
printf 'notes with spaces in the name\n' > "docs/release notes.md"
mkdir -p "src/new dir/deep"
printf 'def hello():\n    return "hi"\n' > "src/new dir/deep/module.py"
git add -A
git commit -qm "cook: remote attempt"
RESULT=$(git rev-parse HEAD) RESULT_TREE=$(git rev-parse 'HEAD^{tree}')
git diff --summary -M "$BASE" "$RESULT" | sed 's/^/     /'

# ---------------------------------------------------------------- step 3
step "3. worker: result folder per result-contract.md"
make_result() { # $1 = out dir, rest = extra diff flags
  local out=$1; shift
  mkdir -p "$out"
  git -C "$WRK/repo" diff "$@" --full-index -M "$BASE" "$RESULT" > "$out/changes.patch"
  printf -- '---\ndoc: report\n---\n## Summary\nRemote attempt stub.\n' > "$out/report.md"
  { echo '$ sh tool.sh'; sh "$WRK/repo/tool.sh"; echo 'exit 0'; } > "$out/verify.log"
  python3 - "$out" "$REQ" "$BASE" "$BASE_TREE" "$RESULT_TREE" "$(sha256 "$out/changes.patch")" <<'PY'
import json, sys
out, req, base, base_tree, result_tree, psha = sys.argv[1:]
json.dump({"protocol": 2, "requestId": req, "jobId": "a1b2c3", "worker": "worker-linux",
  "agent": "claude", "base": {"commit": base, "tree": base_tree}, "outcome": "changes",
  "resultTree": result_tree, "patchSha256": psha, "exitCode": 0,
  "verify": [{"cmd": "sh tool.sh", "exit": 0}]}, open(out + "/manifest.json", "w"), indent=2)
PY
}
make_result "$WRK/result" --binary
echo "     $(cd "$WRK/result" && echo *)"
ok "changes.patch $(fsize "$WRK/result/changes.patch") bytes, resultTree $RESULT_TREE"

# ---------------------------------------------------------------- step 4
# The controller side. Returns 0 when landed or already landed, 1 when refused.
land() { # $1 = worktree, $2 = result dir, $3 = expected requestId
  local wt=$1 res=$2 want=$3 m=$2/manifest.json p=$2/changes.patch
  local base rtree head trial idx=$2.trial-index
  base=$(json "$m" base.commit) rtree=$(json "$m" resultTree)
  cd "$wt"
  # One line per run: the checks passed, then the outcome.
  say() { printf '     %s\n' "$*"; }
  undo() { git reset -q --hard HEAD; git clean -qfd; }
  local t="checks:"
  # 1. protocol and requestId
  [ "$(json "$m" protocol)" = 2 ] && [ "$(json "$m" requestId)" = "$want" ] \
    || { say "$t REFUSED at 1 (protocol or requestId)"; return 1; }
  t="$t 1"
  head=$(git rev-parse HEAD)
  # Repeat guard, before the base check: once committed, HEAD has moved past base. The
  # commit's request trailer ties it to this attempt; tree and parent alone would not.
  if [ "$(git log -1 --format='%(trailers:key=Brigade-Request,valueonly)' | sed '/^$/d')" = "$want" ] &&
     [ "$(git rev-parse 'HEAD^{tree}')" = "$rtree" ] &&
     [ "$(git rev-parse -q --verify 'HEAD^1' || true)" = "$base" ]; then
    say "$t | HEAD carries this requestId, HEAD^ = base, tree = resultTree: already landed, nothing to do"
    return 0
  fi
  # 2. base equals HEAD
  [ "$head" = "$base" ] || { say "$t REFUSED at 2 (base ${base:0:12} != HEAD ${head:0:12})"; return 1; }
  t="$t 2"
  # 3. patch hash
  [ "$(sha256 "$p")" = "$(json "$m" patchSha256)" ] || { say "$t REFUSED at 3 (patch sha256 mismatch)"; return 1; }
  t="$t 3"
  # 4. The patch must carry every byte itself: git applies a "Binary files differ" stub
  # whenever the controller happens to hold the new blob (step 5c').
  if grep -aq '^Binary files .* differ$' "$p"; then
    say "$t REFUSED at 4 (patch has a 'Binary files differ' stub; not self-contained)"; return 1
  fi
  if [ "$(git write-tree)" = "$rtree" ]; then
    # Resume after a crash between apply and commit: the index already holds the result.
    # Unstaged or untracked files would reach inspection without being in resultTree.
    git diff --quiet && [ -z "$(git ls-files --others --exclude-standard)" ] \
      || { say "$t REFUSED (index = resultTree but the worktree has other edits)"; return 1; }
    t="$t 4 (staged result found, apply skipped)"
  else
    git diff --quiet HEAD && [ -z "$(git ls-files --others --exclude-standard)" ] \
      || { say "$t REFUSED (worktree not clean)"; return 1; }
    # Trial apply on a throwaway index seeded from HEAD: the worktree is not touched.
    rm -f "$idx"; GIT_INDEX_FILE=$idx git read-tree HEAD
    GIT_INDEX_FILE=$idx git apply --cached --binary $APPLY_FLAGS "$p" > "$res.trial.err" 2>&1 \
      || { say "$t REFUSED at 4 (trial git apply --cached)"; gitsay < "$res.trial.err"; rm -f "$idx"; return 1; }
    trial=$(GIT_INDEX_FILE=$idx git write-tree); rm -f "$idx"
    [ "$trial" = "$rtree" ] || { say "$t 4 REFUSED at 5 (trial tree ${trial:0:12} != resultTree ${rtree:0:12}, worktree untouched)"
      grep -a '^warning:' "$res.trial.err" | gitsay; return 1; }
    git apply --check --index --binary $APPLY_FLAGS "$p" > "$res.check.err" 2>&1 \
      || { say "$t REFUSED at 4 (git apply --check --index)"; gitsay < "$res.check.err"; return 1; }
    git apply --index --binary $APPLY_FLAGS "$p" > "$res.apply.err" 2>&1 \
      || { say "$t REFUSED at 4 (git apply --index)"; gitsay < "$res.apply.err"; undo; return 1; }
    t="$t 4"
    # Backstop: the real index must match too. Safe to reset: the worktree was clean.
    [ "$(git write-tree)" = "$rtree" ] || { say "$t REFUSED at 5 (write-tree != resultTree)"; undo; return 1; }
  fi
  t="$t 5"   # 6, the secret scan, is out of scope for this prototype
  git -c commit.gpgsign=false commit -q -m "remote cook: $ITEM" -m "Brigade-Request: $want"
  [ "$(git rev-parse 'HEAD^{tree}')" = "$rtree" ] || { say "$t then the committed tree differs"; return 1; }
  say "$t | committed $(git rev-parse --short HEAD), its tree = resultTree"
}
expect_refused() { # $1 = label, then land args; asserts refusal, no commit, clean tree
  local label=$1 wt=$2 before; shift
  before=$(git -C "$wt" rev-parse HEAD)
  if land "$@"; then die "$label: landed but should be refused"; fi
  [ "$(git -C "$wt" rev-parse HEAD)" = "$before" ] || die "$label: HEAD moved"
  [ -z "$(git -C "$wt" status --porcelain)" ] || die "$label: worktree left dirty"
  ok "$label: refused, HEAD unchanged, worktree clean"
}
fresh_wt() { # a controller clone at the base whose object store lacks the worker's blobs
  git clone -q --no-local --single-branch -b "delivery/$DELIVERY" "$CTL/repo" "$CTL/$1"
  git -C "$CTL/$1" checkout -q -b "wip/$DELIVERY/$ITEM"; echo "$CTL/$1"
}
shared_wt() { # a worktree of the controller repo, which already holds the landed blobs
  git -C "$CTL/repo" worktree add -q "$CTL/$1" -b "wip/$DELIVERY/$1" "$BASE"; echo "$CTL/$1"
}

step "4. controller: checks in order, then commit"
cp -R "$WRK/result" "$CTL/run"           # stands in for fetching the result folder
land "$CTL/wt" "$CTL/run" "$REQ" || die "clean round trip refused"
cd "$CTL/wt"
[ "$(git rev-parse 'HEAD^{tree}')" = "$RESULT_TREE" ] || die "tree differs from worker"
# Byte and mode check, independent of the tree id: every path's mode and sha256 on both sides.
listing() { (cd "$1" && git ls-files -s | while read -r mode _ _ path; do
  printf '%s %s %s\n' "$mode" "$(sha256 "$path")" "$path"; done); }
diff <(listing "$WRK/repo") <(listing "$CTL/wt") >/dev/null || die "file bytes or modes differ"
[ -x "$CTL/wt/tool.sh" ] || die "tool.sh lost its executable bit in the checkout"
ok "landed: tree, bytes and modes equal the worker's (diff --summary on the controller matches)"
[ "$(git diff --summary -M HEAD^ HEAD)" = "$(git -C "$WRK/repo" diff --summary -M "$BASE" "$RESULT")" ] \
  || die "controller commit summary differs from the worker's"

step "4b. the staged-work commit step as written today, on the same applied patch"
# stewardCommitPrompt lists paths with git diff --cached --name-only and commits only those
# (workflows/src/brigade-execute.js:404,412). Renames show only their new path there.
WT=$(fresh_wt steward-paths); cd "$WT"
git apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch"
[ "$(git write-tree)" = "$RESULT_TREE" ] || die "4b: index should equal resultTree before commit"
names=(); while IFS= read -r n; do names+=("$n"); done < <(git diff --cached --name-only)
git -c commit.gpgsign=false commit -q -m "Implement $ITEM" -- "${names[@]}"
left=$(git diff --cached --name-status | tr '\t' ' ' | paste -sd, -)
[ "$(git rev-parse 'HEAD^{tree}')" != "$RESULT_TREE" ] && [ -n "$left" ] \
  || die "4b: expected the path-limited commit to miss part of the change"
echo "     committed tree $(git rev-parse --short 'HEAD^{tree}') != resultTree ${RESULT_TREE:0:7}; still staged: $left"
ok "path-limited commit drops the rename's old path; commit the verified index whole instead"
cd "$CTL"

# ---------------------------------------------------------------- step 5
step "5a. negative: base does not match HEAD"
WT=$(fresh_wt neg-base)
printf 'someone landed first\n' > "$WT/README.md"; git -C "$WT" commit -qam "moved on"
expect_refused "base mismatch" "$WT" "$CTL/run" "$REQ"

step "5b. negative: corrupted patch (hash mismatch)"
WT=$(fresh_wt neg-hash)
cp -R "$CTL/run" "$CTL/run-corrupt"
python3 - "$CTL/run-corrupt/changes.patch" <<'PY'
import sys; p = sys.argv[1]; b = bytearray(open(p, "rb").read())
i = b.index(b"line six"); b[i] ^= 0x01; open(p, "wb").write(bytes(b))
PY
expect_refused "corrupted patch" "$WT" "$CTL/run-corrupt" "$REQ"

step "5c. negative: patch made without --binary (honest manifest, hash matches)"
WT=$(fresh_wt neg-nobin)
make_result "$CTL/run-nobin"
grep -c '^Binary files .* differ$' "$CTL/run-nobin/changes.patch" | sed 's/^/     "Binary files differ" lines: /'
expect_refused "patch without --binary" "$WT" "$CTL/run-nobin" "$REQ"
step "5c'. same patch where the controller already holds the new blobs (after step 4)"
WT=$(shared_wt nobin-shared)
git -C "$WT" apply --check --index --binary "$CTL/run-nobin/changes.patch" \
  || die "5c': expected git to apply the stub from local blobs"
echo "     plain git apply --check passes here: git finds the full-index blob ids locally"
expect_refused "stub patch with blobs present" "$WT" "$CTL/run-nobin" "$REQ"

step "5d. negative: lossy patch that git apply accepts (mode lines and one binary stripped)"
WT=$(fresh_wt neg-lossy)
cp -R "$CTL/run" "$CTL/run-lossy"
python3 - "$CTL/run-lossy/changes.patch" <<'PY'
import re, sys; p = sys.argv[1]; t = open(p, "rb").read()
parts = re.split(rb"(?m)^(?=diff --git )", t)
parts = [x for x in parts if b"new-icon.bin" not in x]                   # drop a new binary
parts = [re.sub(rb"(?m)^(old|new) mode \d+\n", b"", x) for x in parts]   # drop mode change
parts = [x for x in parts if x.strip() != b"diff --git a/tool.sh b/tool.sh"]
open(p, "wb").write(b"".join(parts))
PY
sha256 "$CTL/run-lossy/changes.patch" > "$WORK/h"
python3 - "$CTL/run-lossy/manifest.json" "$(cat "$WORK/h")" <<'PY'
import json, sys; m = json.load(open(sys.argv[1])); m["patchSha256"] = sys.argv[2]
json.dump(m, open(sys.argv[1], "w"), indent=2)
PY
expect_refused "lossy patch" "$WT" "$CTL/run-lossy" "$REQ"

step "5e. negative: requestId from another launch"
WT=$(fresh_wt neg-req)
expect_refused "stale requestId" "$WT" "$CTL/run" "acme-demo/item-a/a1/20261216T160000Z"

step "5f. controller with apply.whitespace=fix, plain git apply as the contract words it"
WT=$(fresh_wt neg-ws); git -C "$WT" config apply.whitespace fix
APPLY_FLAGS= expect_refused "whitespace-fixed apply" "$WT" "$CTL/run" "$REQ"
WT=$(fresh_wt ws-nowarn); git -C "$WT" config apply.whitespace fix
land "$WT" "$CTL/run" "$REQ" >/dev/null || die "--whitespace=nowarn should land under apply.whitespace=fix"
ok "same config with --whitespace=nowarn: lands, tree = resultTree"

# ---------------------------------------------------------------- step 6
step "6. repeat safety"
before=$(git -C "$CTL/wt" rev-parse HEAD) n=$(git -C "$CTL/wt" rev-list --count HEAD)
land "$CTL/wt" "$CTL/run" "$REQ" || die "repeat refused"
[ "$(git -C "$CTL/wt" rev-parse HEAD)" = "$before" ] && [ "$(git -C "$CTL/wt" rev-list --count HEAD)" = "$n" ] \
  || die "repeat made a commit"
ok "second run after commit: no apply, no new commit"
step "6b. repeat after a crash between apply and commit"
WT=$(fresh_wt crash)
(cd "$WT" && git apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch")
land "$WT" "$CTL/run" "$REQ" || die "resume after crash refused"
[ "$(git -C "$WT" rev-parse 'HEAD^{tree}')" = "$RESULT_TREE" ] || die "crash resume tree"
ok "resume with the patch already staged: skipped apply, committed once"
step "6c. crash resume with an unstaged edit on top of the staged result"
WT=$(fresh_wt crash-dirty)
(cd "$WT" && git apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch" && echo stray >> README.md)
if land "$WT" "$CTL/run" "$REQ"; then die "6c: landed with an unstaged edit"; fi
[ "$(git -C "$WT" rev-parse HEAD)" = "$BASE" ] && grep -q stray "$WT/README.md" \
  && [ "$(git -C "$WT" write-tree)" = "$RESULT_TREE" ] || die "6c: state changed"
ok "refused; nothing committed, staged result and the edit both kept for a person to sort out"

# ---------------------------------------------------------------- step 7
step "7. transfer cost for this repo at HEAD"
REPO=$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)
cd "$REPO"
[ "$(git rev-parse --is-shallow-repository)" = false ] || die "shallow checkout: sizes would be wrong"
# HEAD is a named ref, so the bundles need no new ref in this checkout.
git bundle create -q "$WORK/full.bundle" HEAD
DEPTH=$(( $(git rev-list --count HEAD) > 10 ? 10 : $(git rev-list --count HEAD) - 1 ))
git bundle create -q "$WORK/inc.bundle" "HEAD~$DEPTH..HEAD"
git diff --binary --full-index -M HEAD~1 HEAD > "$WORK/last.patch"
printf '     commits %s, tracked files %s, checkout %s KiB\n' "$(git rev-list --count HEAD)" \
  "$(git ls-files | wc -l | tr -d ' ')" "$(( $(git ls-files -z | xargs -0 cat | wc -c) / 1024 ))"
printf '     full bundle at HEAD:            %8s bytes\n' "$(fsize "$WORK/full.bundle")"
printf '     incremental, HEAD~%s..HEAD:     %8s bytes\n' "$DEPTH" "$(fsize "$WORK/inc.bundle")"
printf '     patch for the last commit:      %8s bytes\n' "$(fsize "$WORK/last.patch")"
git init -q "$WORK/inc-clone"
if git -C "$WORK/inc-clone" fetch -q "$WORK/inc.bundle" HEAD 2>/dev/null; then
  die "incremental bundle fetched into an empty repo"
fi
ok "incremental bundle needs its prerequisite commits; a fresh worker needs the full bundle"

printf '\nALL CHECKS PASSED\n'
