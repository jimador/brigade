---
description: "Design trial for a ticket: build one design several times on small stand-in problems, price the runs, judge them and record a verdict; never claim or cook"
argument-hint: [ticket-id] [trial-name]
---

# /brigade:trial

Run one **design trial** (not a cook). A trial tests a design by building it on small stand-in
problems, so the operator can see where it holds and where it strains before the real work starts.

1. Resolve the ticket id and the trial name (from the arguments, or ask). Derive the dish slug
   (`brigade-coord key`), acquire it as `claude`, and create `.brigade/dishes/<slug>/trials/<name>/`
   if missing.
2. Declare the trial: write `trial.md` (doc `trial`, `verdict: pending`). It holds the design, what
   would count as it failing, 2 to 5 properties of the real work, the factors (level 1 is always
   today's behaviour), and the stand-ins and models.
3. Prove the stand-ins: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial check <standin dir>... --out .brigade/dishes/<slug>/trials/<name>/check.txt`.
   Any FAIL line stops the trial until the stand-in is fixed.
4. Lay out and price: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial plan <trial.md>`. Show its output
   to the operator and **stop for a yes**. Record the yes in `trial.md` as `cost.approved_runs` and
   `cost.approved_at` (the board Activity timestamp of the answer). Never write an approval the
   operator did not give. A plan over 60 runs needs `cost.cap_reason` or a split into smaller trials.
5. Build: for each run in `plan.json` (pilot runs first), make a fresh folder outside the repo and run
   the stand-in's `build.sh` in it. Give one plain agent (not a brigade cook) one instruction file,
   written from the item's `task.md` and the run's setting, with that folder as its working folder.
   No hidden files, no retries, no hints. Keep what the agent reports in
   `trials/<name>/notes/<run id>.md` and its diff in `trials/<name>/diffs/<run id>.patch`. After the
   pilot, compare its measured tokens with the estimate; more than a quarter over means ask the
   operator again before running the rest.
6. Judge: for each run, run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial judge .brigade/dishes/<slug>/trials/<name> <run id> <build folder> [--tokens <n>]`.
7. Read: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial read .brigade/dishes/<slug>/trials/<name>`.
8. Record: fill the strain sections and the verdict (keep, revise, drop) in `trial.md`. Add one
   decision line to `DESIGN.md` pointing at `trial.md`, and add one entry to `docs/experiments.md`.
   Run `brigade-validate` on the trial file.

Helpers live in the plugin's `scripts/` folder (`${CLAUDE_PLUGIN_ROOT}/scripts/`), not on PATH.
Release the lease before stopping.

When done, print: the verdict, the call for each factor, and the path to `trial.md`.
