#!/usr/bin/env bash
# Reference prototype for the fleet-agent-servers question transport-proof; no gate runs it.
# Simulates the controller and a worker in temp directories with plain git: bundle out,
# binary patch and manifest back, checked apply, tree match, commit. Needs git, sha256sum or
# shasum, and python3. Exits non-zero on any unexpected result. Steps 1 to 6 build their own
# repos; step 7 measures the checkout this script sits in and skips on a shallow one.
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
WORK=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/transport-proof.XXXXXX")" && pwd -P)
trap 'rm -rf "$WORK"' EXIT
# Isolate from the operator's git config: no signing, hooks or templates; fixed identity and dates.
printf '[init]\n\tdefaultBranch = main\n' > "$WORK/gitconfig"
export GIT_CONFIG_GLOBAL="$WORK/gitconfig" GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=alex GIT_AUTHOR_EMAIL=alex@example.invalid GIT_AUTHOR_DATE=2026-12-16T17:00:00Z
export GIT_COMMITTER_NAME=alex GIT_COMMITTER_EMAIL=alex@example.invalid GIT_COMMITTER_DATE=2026-12-16T17:00:00Z

if command -v sha256sum >/dev/null 2>&1; then sha256() { sha256sum "$1" | cut -d' ' -f1; }
else sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }; fi
fsize() { wc -c < "$1" | tr -d ' '; }
# Git's messages made printable: a text hunk of a binary-looking file echoes raw bytes.
gitsay() { LC_ALL=C tr -c '[:print:]\n' '?' | cut -c1-90 | sed 's/^/     git: /'; }
step() { printf '== %s\n' "$*"; }
say() { printf '     %s\n' "$*"; }
ok() { printf 'ok   %s\n' "$*"; }
die() { printf 'FAIL %s\n' "$*" >&2; exit 1; }
json() { python3 -c 'import json,sys; d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): d=d[k]
print(d)' "$1" "$2"; }

DELIVERY=acme-demo ITEM=item-a REQ="acme-demo/item-a/a1/20261216T170000Z"
CTL=$WORK/controller WRK=$WORK/worker SCRATCH=$WORK/scratch
mkdir -p "$CTL" "$WRK" "$SCRATCH"

step "1. controller: repo, delivery branch, item worktree, pinned bundle"
git init -q "$CTL/repo"; cd "$CTL/repo"; mkdir -p docs assets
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
cd "$CTL/wt"; BASE=$(git rev-parse HEAD) BASE_TREE=$(git rev-parse 'HEAD^{tree}')
# git refuses a bare commit id ("Refusing to create empty bundle"): pin with a named ref.
PIN="refs/brigade/base/$DELIVERY/$ITEM/a1"
git update-ref "$PIN" "$BASE"; git bundle create -q "$CTL/base.bundle" "$PIN"; git update-ref -d "$PIN"
[ "$(git bundle list-heads "$CTL/base.bundle")" = "$BASE $PIN" ] || die "bundle has other heads"
git bundle verify "$CTL/base.bundle" 2>&1 | grep -q 'complete history' || die "bundle is not complete"
ok "bundle pins $BASE (one head, complete history, $(fsize "$CTL/base.bundle") bytes)"

step "2. worker: clone from the bundle alone"
cp "$CTL/base.bundle" "$WRK/base.bundle"   # stands in for the SSH copy
git init -q "$WRK/repo"; cd "$WRK/repo"
git fetch -q "$WRK/base.bundle" "$PIN:refs/heads/cook"; git checkout -q cook
[ -z "$(git remote)" ] || die "worker has a remote"
[ "$(git rev-parse HEAD)" = "$BASE" ] || die "worker HEAD is not the pinned base"
git fsck --full --no-progress >/dev/null 2>&1 || die "fsck failed on worker clone"
ok "worker HEAD = base, no remote, fsck clean, $(git rev-list --count HEAD) commits of history"

step "   worker: make the change (binary, rename, mode, delete, spaces, new dir)"
# Seeded bytes keep tree ids stable. logo.bin has NUL bytes, so git treats it as binary.
# new-icon.bin has none, so it travels as a text hunk with CR bytes and trailing whitespace.
python3 -c 'import random,sys; r=random.Random(1); sys.stdout.buffer.write(b"\x00\xff"*64+bytes(r.randrange(256) for _ in range(512)))' > assets/logo.bin
python3 -c 'import random,sys; r=random.Random(2); sys.stdout.buffer.write(b"\x89PNG\r\n\x1a\n"+bytes(r.randrange(1,256) for _ in range(300))+b" \r\n")' > assets/new-icon.bin
git mv "docs/old name.txt" "docs/renamed note.txt"; printf 'line six\n' >> "docs/renamed note.txt"
chmod +x tool.sh; git rm -q obsolete.txt
printf 'notes with spaces in the name\n' > "docs/release notes.md"
mkdir -p "src/new dir/deep"; printf 'def hello():\n    return "hi"\n' > "src/new dir/deep/module.py"
git add -A; git commit -qm "cook: remote attempt"
RESULT=$(git rev-parse HEAD) RESULT_TREE=$(git rev-parse 'HEAD^{tree}')
git diff --summary -M "$BASE" "$RESULT" | sed 's/^ *//' | paste -d';' - - - | sed 's/;/; /g; s/^/     /'

step "3. worker: result folder per result-contract.md"
make_result() { # $1 = out dir, rest = extra diff flags
  local out=$1; shift; mkdir -p "$out"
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
ok "$(cd "$WRK/result" && echo *); patch $(fsize "$WRK/result/changes.patch") bytes, resultTree $RESULT_TREE"

# The controller step: 0 when landed or already landed, 1 when refused. Refusals name the
# contract's check number. Apply flags default to --whitespace=nowarn (step 5f passes none).
land() { # $1 worktree, $2 result dir, $3 expected requestId, $4 apply flags
  local wt=$1 m=$2/manifest.json p=$2/changes.patch want=$3 flags=${4---whitespace=nowarn}
  local base rtree trial t="checks" err=$SCRATCH/apply.err idx=$SCRATCH/trial-index; AT=
  base=$(json "$m" base.commit) rtree=$(json "$m" resultTree); cd "$wt"
  no() { AT=${1%% *}; say "$t, REFUSED at check $*"; }   # AT: the refusing check, for refused()
  clean() { git diff --quiet "$@" && [ -z "$(git ls-files --others --exclude-standard)" ]; }
  [ "$(json "$m" protocol)" = 2 ] && [ "$(json "$m" requestId)" = "$want" ] || { no "1 (protocol or requestId)"; return 1; }
  t="$t 1"
  # Repeat guard, before check 2 (after the commit HEAD is past base). The request trailer
  # ties the commit to this attempt; tree and parent alone would not (step 6d).
  if git log -1 --format='%(trailers:key=Brigade-Request,valueonly)' | grep -qFx -- "$want" &&
     [ "$(git rev-parse 'HEAD^{tree}')" = "$rtree" ] && [ "$(git rev-parse -q --verify 'HEAD^1' || true)" = "$base" ]; then
    say "$t, HEAD has this request's trailer, parent = base, tree = resultTree: already landed"; return 0
  fi
  [ "$(git rev-parse HEAD)" = "$base" ] || { no "2 (base ${base:0:12} != HEAD $(git rev-parse --short=12 HEAD))"; return 1; }
  t="$t 2"
  [ "$(sha256 "$p")" = "$(json "$m" patchSha256)" ] || { no "3 (patch sha256 mismatch)"; return 1; }
  t="$t 3"
  # In a diff, a line starting "Binary files" can only be git's stub for a missing --binary.
  ! grep -aq '^Binary files .* differ$' "$p" || { no "4 (a 'Binary files differ' stub: patch not self-contained)"; return 1; }
  if [ "$(git write-tree)" = "$rtree" ]; then
    # Crash between apply and commit: the index holds the result. Other edits would reach
    # inspection without being in resultTree, so they stop the run for a person.
    clean || { no "4 (index = resultTree but the worktree has other edits)"; return 1; }
    t="$t 4 (result already staged, apply skipped)"
  else
    clean HEAD || { no "4 (worktree not clean)"; return 1; }
    # Trial apply on a throwaway index seeded from HEAD; the worktree is not touched.
    rm -f "$idx"; GIT_INDEX_FILE=$idx git read-tree HEAD
    GIT_INDEX_FILE=$idx git apply --cached --binary $flags "$p" > "$err" 2>&1 || { no "4 (trial apply)"; gitsay < "$err"; return 1; }
    trial=$(GIT_INDEX_FILE=$idx git write-tree)
    [ "$trial" = "$rtree" ] || { no "5 (trial tree ${trial:0:12} != resultTree ${rtree:0:12}; worktree untouched)"
      grep -a '^warning:' "$err" | gitsay; return 1; }
    git apply --check --index --binary $flags "$p" > "$err" 2>&1 || { no "4 (apply --check --index)"; gitsay < "$err"; return 1; }
    git apply --index --binary $flags "$p" > "$err" 2>&1 || { no "4 (apply --index)"; gitsay < "$err"; git reset -q --hard; return 1; }
    t="$t 4"
    # Backstop; resetting is safe because the worktree was required clean above.
    [ "$(git write-tree)" = "$rtree" ] || { no "5 (index != resultTree)"; git reset -q --hard; git clean -qfd; return 1; }
  fi
  t="$t 5"   # check 6, the secret scan, is out of scope here
  git -c commit.gpgsign=false commit -q -m "remote cook: $ITEM" -m "Brigade-Request: $want"
  [ "$(git rev-parse 'HEAD^{tree}')" = "$rtree" ] || { say "$t, then the committed tree differs"; return 1; }
  say "$t, committed $(git rev-parse --short HEAD), its tree = resultTree"
}
refused() { # $1 label, $2 expected check, then land args: refused there, no commit, clean worktree
  local label=$1 at=$2 before; shift 2; before=$(git -C "$1" rev-parse HEAD)
  if land "$@"; then die "$label: landed but should be refused"; fi
  [ "$AT" = "$at" ] || die "$label: refused at check $AT, expected $at"
  [ "$(git -C "$1" rev-parse HEAD)" = "$before" ] && [ -z "$(git -C "$1" status --porcelain)" ] || die "$label: state changed"
  ok "$label: refused, HEAD unchanged, worktree clean"
}
fresh_wt() { # a controller clone at base whose object store lacks the worker's blobs
  git clone -q --no-local --single-branch -b "delivery/$DELIVERY" "$CTL/repo" "$CTL/$1"
  git -C "$CTL/$1" checkout -q -b "wip/$DELIVERY/$ITEM"; echo "$CTL/$1"
}
corrupt() { cp -R "$CTL/run" "$CTL/$1"; python3 - "$CTL/$1" "$2" <<'PY'
import hashlib, json, re, sys
d, how = sys.argv[1:]; p = d + "/changes.patch"; b = open(p, "rb").read()
if how == "flip":   # one flipped bit, manifest untouched
    i = b.index(b"line six"); b = b[:i] + bytes([b[i] ^ 1]) + b[i + 1:]
else:               # drop the mode change and one new binary, manifest hash recomputed
    parts = [x for x in re.split(rb"(?m)^(?=diff --git )", b) if b"new-icon.bin" not in x]
    parts = [re.sub(rb"(?m)^(old|new) mode \d+\n", b"", x) for x in parts]
    b = b"".join(x for x in parts if x.strip() != b"diff --git a/tool.sh b/tool.sh")
    m = json.load(open(d + "/manifest.json")); m["patchSha256"] = hashlib.sha256(b).hexdigest()
    json.dump(m, open(d + "/manifest.json", "w"))
open(p, "wb").write(b)
PY
}

step "4. controller: checks in order, then commit"
cp -R "$WRK/result" "$CTL/run"   # stands in for fetching the result folder
land "$CTL/wt" "$CTL/run" "$REQ" || die "clean round trip refused"
cd "$CTL/wt"
listing() { (cd "$1" && git ls-files -s | while read -r mode _ _ path; do printf '%s %s %s\n' "$mode" "$(sha256 "$path")" "$path"; done); }
diff <(listing "$WRK/repo") <(listing "$CTL/wt") >/dev/null || die "file bytes or modes differ"
[ -x tool.sh ] || die "tool.sh lost its executable bit in the checkout"
[ "$(git diff --summary -M HEAD^ HEAD)" = "$(git -C "$WRK/repo" diff --summary -M "$BASE" "$RESULT")" ] || die "summary differs"
ok "landed: tree, bytes, modes and diff --summary equal the worker's"

step "4b. the staged-work commit step as written today, on the same applied patch"
# stewardCommitPrompt commits only the paths git diff --cached --name-only prints, and a
# rename prints only its new path there.
WT=$(fresh_wt steward-paths); cd "$WT"
git apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch"
[ "$(git write-tree)" = "$RESULT_TREE" ] || die "4b: index should equal resultTree before commit"
names=(); while IFS= read -r n; do names+=("$n"); done < <(git diff --cached --name-only)
git -c commit.gpgsign=false commit -q -m "Implement $ITEM" -- "${names[@]}"
left=$(git diff --cached --name-status | tr '\t' ' ' | paste -sd, -)
[ "$(git rev-parse 'HEAD^{tree}')" != "$RESULT_TREE" ] && [ -n "$left" ] || die "4b: expected a partial commit"
say "committed tree $(git rev-parse --short 'HEAD^{tree}') != resultTree ${RESULT_TREE:0:7}; still staged: $left"
ok "path-limited commit drops the rename's old path; commit the verified index whole instead"

step "5a. negative: base does not match HEAD"
WT=$(fresh_wt neg-base); printf 'someone landed first\n' > "$WT/README.md"; git -C "$WT" commit -qam "moved on"
refused "base mismatch" 2 "$WT" "$CTL/run" "$REQ"
step "5b. negative: corrupted patch (hash mismatch)"; corrupt run-flip flip; refused "corrupted patch" 3 "$(fresh_wt neg-hash)" "$CTL/run-flip" "$REQ"
step "5c. negative: patch made without --binary (honest manifest, hash matches)"
make_result "$CTL/run-nobin"; WT=$(fresh_wt neg-nobin)
if git -C "$WT" apply --check --index --binary "$CTL/run-nobin/changes.patch" 2> "$SCRATCH/nobin.err"; then
  die "5c: git applied a stub patch without the blob"; fi
gitsay < "$SCRATCH/nobin.err"; say "(git alone refuses it here: the controller lacks the new blob)"
refused "patch without --binary" 4 "$WT" "$CTL/run-nobin" "$REQ"
step "5c'. same patch where the controller already holds the new blobs (after step 4)"
git -C "$CTL/repo" worktree add -q "$CTL/nobin-shared" -b "wip/$DELIVERY/nobin-shared" "$BASE"
git -C "$CTL/nobin-shared" apply --check --index --binary "$CTL/run-nobin/changes.patch" || die "5c': expected git to apply the stub"
say "plain git apply --check passes here: git finds the full-index blob ids locally"
refused "stub patch with blobs present" 4 "$CTL/nobin-shared" "$CTL/run-nobin" "$REQ"
step "5d. negative: lossy patch that git apply accepts (mode lines and one binary stripped)"
corrupt run-lossy strip; WT=$(fresh_wt neg-lossy)
git -C "$WT" apply --check --index --binary "$CTL/run-lossy/changes.patch" || die "5d: git should accept it"; say "plain git apply --check accepts it"
refused "lossy patch" 5 "$WT" "$CTL/run-lossy" "$REQ"
step "5e. negative: requestId from another launch"; refused "stale requestId" 1 "$(fresh_wt neg-req)" "$CTL/run" "acme-demo/item-a/a1/20261216T160000Z"
step "5f. controller with apply.whitespace=fix, apply run without --whitespace=nowarn"
WT=$(fresh_wt neg-ws); git -C "$WT" config apply.whitespace fix
refused "whitespace-fixed apply" 5 "$WT" "$CTL/run" "$REQ" ""
WT=$(fresh_wt ws-nowarn); git -C "$WT" config apply.whitespace fix
land "$WT" "$CTL/run" "$REQ" >/dev/null || die "--whitespace=nowarn should land under apply.whitespace=fix"
ok "same config with --whitespace=nowarn: lands, tree = resultTree"

step "6. repeat safety"; before=$(git -C "$CTL/wt" rev-parse HEAD)
land "$CTL/wt" "$CTL/run" "$REQ" || die "repeat refused"
[ "$(git -C "$CTL/wt" rev-parse HEAD)" = "$before" ] || die "repeat made a commit"
ok "second run after commit: no apply, no new commit"
step "6b. repeat after a crash between apply and commit"
WT=$(fresh_wt crash); git -C "$WT" apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch"
land "$WT" "$CTL/run" "$REQ" && [ "$(git -C "$WT" rev-parse HEAD^)" = "$BASE" ] || die "resume after crash"
ok "resume with the patch already staged: skipped apply, committed once"
step "6c. crash resume with an unstaged edit on top of the staged result"
WT=$(fresh_wt crash-dirty); git -C "$WT" apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch"
echo stray >> "$WT/README.md"
if land "$WT" "$CTL/run" "$REQ"; then die "6c: landed with an unstaged edit"; fi
[ "$(git -C "$WT" rev-parse HEAD)" = "$BASE" ] && grep -q stray "$WT/README.md" && [ "$(git -C "$WT" write-tree)" = "$RESULT_TREE" ] || die "6c: state changed"
ok "refused; nothing committed, staged result and the edit both kept"
step "6d. HEAD with parent = base and tree = resultTree but no request trailer"
WT=$(fresh_wt no-trailer); git -C "$WT" apply --binary --index --whitespace=nowarn "$CTL/run/changes.patch"
git -C "$WT" -c commit.gpgsign=false commit -qm "same tree, someone else's commit"
refused "untagged commit with the same tree" 2 "$WT" "$CTL/run" "$REQ"

step "7. transfer cost for the checkout this script sits in"
REPO=$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel); cd "$REPO"; N=$(git rev-list --count HEAD)
if [ "$(git rev-parse --is-shallow-repository)" = true ] || [ "$N" -lt 2 ]; then
  say "skipped: shallow checkout or a single commit"
else
  D=$(( N > 10 ? 10 : N - 1 ))   # HEAD is a named ref, so no ref is added to this checkout
  git bundle create -q "$WORK/full.bundle" HEAD; git bundle create -q "$WORK/inc.bundle" "HEAD~$D..HEAD"
  git diff --binary --full-index -M HEAD~1 HEAD > "$WORK/last.patch"
  say "at $(git rev-parse --short HEAD): $N commits, $(git ls-files | wc -l | tr -d ' ') tracked files"
  say "full bundle $(fsize "$WORK/full.bundle") bytes; HEAD~$D..HEAD bundle $(fsize "$WORK/inc.bundle") bytes; last commit's patch $(fsize "$WORK/last.patch") bytes"
  git init -q "$WORK/inc-clone"
  ! git -C "$WORK/inc-clone" fetch -q "$WORK/inc.bundle" HEAD 2>/dev/null || die "incremental bundle fetched into an empty repo"
  ok "an incremental bundle needs its prerequisite commits; a fresh worker needs the full bundle"
fi
printf 'ALL CHECKS PASSED\n'
