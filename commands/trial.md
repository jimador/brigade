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
    today's behaviour), and the stand-ins and the `models` list. Each name in `models` must be a model
    this session can dispatch a plain agent on.
3. Prove the stand-ins: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial check <standin dir>... --out .brigade/dishes/<slug>/trials/<name>/check.txt`.
    The output goes into `check.txt` beside `trial.md`. Any FAIL line stops the trial until the stand-in
    is fixed. `judge` refuses any run whose stand-in item has no passing line in that file.
4. Lay out and price: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial plan <trial.md>`. Show its output
    to the operator and **stop for a yes**. Record the yes in `trial.md` as `cost.approved_runs` and
    `cost.approved_at` (the board Activity timestamp of the answer). Never write an approval the
    operator did not give. A plan over 60 runs needs `cost.cap_reason` or a split into smaller trials.
5. Build: for each run in `plan.json` (pilot runs first), make a fresh folder outside the repo and run
    the stand-in's `build.sh` in it. Give one plain agent (not a brigade cook) one instruction file,
    written from the item's `task.md` and the run's setting, with that folder as its working folder.
    Dispatch that agent on the run's `model` from `plan.json`. When that model is not available to
    this session, stop and tell the operator; never build the run on another model.
    No hidden files, no retries, no hints. Keep what the agent reports in
    `trials/<name>/notes/<run id>.md` and its diff in `trials/<name>/diffs/<run id>.patch`. After the
    pilot, compare its measured tokens with the estimate; more than a quarter over means ask the
    operator again before running the rest.
6. Judge: for each run, run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial judge .brigade/dishes/<slug>/trials/<name> <run id> <build folder> [--tokens <n>]`.
7. Read: run `${CLAUDE_PLUGIN_ROOT}/scripts/brigade-trial read .brigade/dishes/<slug>/trials/<name>`.
8. Confirm, on an L4, L8 or L9 layout only: take the setting with the highest mean from read's setting
    lines as the predicted best, and set `confirm_setting: <n>` in `trial.md`. Run `plan` again; it
    lists the confirmation runs it had reserved. Build and judge only those confirm runs (same rules
    as steps 5 and 6), then run `read` again. Ask the operator again only when the new total exceeds
    `cost.approved_runs`. A full layout skips this step.
9. Record: fill the strain sections and the verdict (keep, revise, drop) in `trial.md`. Set
    `confirmation` from read's confirmation line: `held` when it says `holds`, `broke` when it says
    `does not hold`, and `not_needed` on a full layout. A `keep` needs `held` on an array layout; when
    it broke, the verdict is `revise` or `drop`. Add one decision line to `DESIGN.md` pointing at
    `trial.md`, and add one entry to `docs/experiments.md`. Run `brigade-validate` on the trial file.

Helpers live in the plugin's `scripts/` folder (`${CLAUDE_PLUGIN_ROOT}/scripts/`), not on PATH.
Release the lease before stopping.

When done, print: the verdict, the call for each factor, and the path to `trial.md`.
