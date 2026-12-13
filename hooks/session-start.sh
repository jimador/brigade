#!/usr/bin/env bash
# SessionStart hook: when the repo has a .brigade/ setup, inject a compact
# state snapshot, optional live heuristics from the configured KB CLI, and the
# tier-aware cost rules — so the session resumes mechanically.
# Silent in non-brigade repos.
set -euo pipefail

ROOT="${CLAUDE_PROJECT_DIR:-$(pwd)}"
[ -d "$ROOT/.brigade" ] || exit 0

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ROOT="$(cd "$SELF_DIR/.." && pwd)"
HOME_BRIGADE="${HOME}/.brigade"

# The hook input (JSON on stdin) names this session's transcript. Hand it to brigade-status so the
# context line reads the right file; with no path, skip the line rather than guess at the newest file.
HOOK_INPUT=""
if [ ! -t 0 ]; then HOOK_INPUT="$(cat 2>/dev/null || true)"; fi
TRANSCRIPT_PATH="$(printf '%s' "$HOOK_INPUT" | node -e '
  let s = "";
  process.stdin.on("data", (d) => { s += d; });
  process.stdin.on("end", () => {
    try { const p = JSON.parse(s).transcript_path; if (typeof p === "string") process.stdout.write(p); } catch (e) {}
  });' 2>/dev/null || true)"
if [ -n "$TRANSCRIPT_PATH" ]; then export BRIGADE_TRANSCRIPT_PATH="$TRANSCRIPT_PATH"; else unset BRIGADE_TRANSCRIPT_PATH; export BRIGADE_SKIP_CONTEXT=1; fi
CFG_GLOBAL="${HOME_BRIGADE}/config.json"
CFG_LOCAL="${ROOT}/.brigade/config.local.json"

# The upgrade check runs first, before anything else this hook prints, so a newly installed
# version's notice is the first thing the session reads. It auto-applies pending mechanical
# steps and points at /brigade:upgrade for open work. Its notice sits outside the
# <brigade-state> block on purpose, and the state printed below already reflects the apply.
# With nothing to upgrade it prints nothing, so the output is the same as before.
ONBOARD_BOARD_PENDING=0
if command -v node >/dev/null 2>&1 && [ -x "$SELF_DIR/../scripts/brigade-onboard" ]; then
  ONBOARD_STATUS="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-onboard" status --json 2>/dev/null || true)"
  ONBOARD_DRIFT=0
  ONBOARD_WORK_PENDING="-"
  if [ -n "$ONBOARD_STATUS" ]; then
    ONBOARD_PARSED="$(node -e '
      let s = "";
      process.stdin.on("data", (d) => { s += d; });
      process.stdin.on("end", () => {
        try {
          const doc = JSON.parse(s);
          const steps = Array.isArray(doc.steps) ? doc.steps : [];
          const boardPending = steps.some((st) => st.id === "board-config" && st.state === "pending");
          const workPending = Array.isArray(doc.work_upgrades_pending) ? doc.work_upgrades_pending.join(",") : "";
          console.log((doc.drift ? "1" : "0") + " " + (boardPending ? "1" : "0") + " " + (doc.work_drift ? workPending : "-"));
        } catch {
          console.log("0 0 -");
        }
      });
    ' <<<"$ONBOARD_STATUS" 2>/dev/null || true)"
    ONBOARD_DRIFT="$(printf '%s' "$ONBOARD_PARSED" | cut -d' ' -f1)"
    ONBOARD_BOARD_PENDING="$(printf '%s' "$ONBOARD_PARSED" | cut -d' ' -f2)"
    ONBOARD_WORK_PENDING="$(printf '%s' "$ONBOARD_PARSED" | cut -d' ' -f3)"
  fi

  ONBOARD_NOTICE=""
  if [ "$ONBOARD_DRIFT" = "1" ]; then
    ONBOARD_APPLY_OUT="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-onboard" apply 2>&1 || true)"
    if printf '%s' "$ONBOARD_APPLY_OUT" | grep -q '^applied '; then
      ONBOARD_NOTICE="## onboarding upgrade applied
$(printf '%s\n' "$ONBOARD_APPLY_OUT" | sed 's/^/  /')"
    fi
  fi

  if [ -n "$ONBOARD_WORK_PENDING" ] && [ "$ONBOARD_WORK_PENDING" != "-" ]; then
    WORK_LINE="Open work predates brigade $ONBOARD_WORK_PENDING: run /brigade:upgrade (or say \"upgrade my open work\") to bring open tickets and dishes up to the new rules."
    if [ -n "$ONBOARD_NOTICE" ]; then
      ONBOARD_NOTICE="$ONBOARD_NOTICE

$WORK_LINE"
    else
      ONBOARD_NOTICE="$WORK_LINE"
    fi
  fi

  if [ -n "$ONBOARD_NOTICE" ]; then
    printf '%s\n\n' "$ONBOARD_NOTICE"
  fi
fi

echo "<brigade-state>"
echo "This repo has an active brigade setup. Current mechanical state:"
echo
echo "CLAUDE_PLUGIN_ROOT: $PLUGIN_ROOT"
echo "  Workflows are invoked BY NAME — Workflow tool with name: brigade:brigade-research, brigade:brigade-execute, brigade:brigade-review."
echo "  Never pass scriptPath into the plugin cache: the Workflow tool rejects paths outside the session's readable directories."
echo "  helpers:  $PLUGIN_ROOT/scripts/ — whenever brigade docs say run brigade-status/-config/-validate/-coord, use this directory (they are not on PATH)"
echo
"$SELF_DIR/../scripts/brigade-status" || true

# Which config layers are in play, plus anything wrong with them. Both are cheap and
# save the session from reading config files to find out.
if command -v node >/dev/null 2>&1 && [ -x "$SELF_DIR/../scripts/brigade-config" ]; then
  echo
  CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-config" layers || true
  if ! CONFIG_PROBLEMS="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-config" doctor 2>&1)"; then
    echo
    echo "## config problems (fix before dispatching)"
    printf '%s\n' "$CONFIG_PROBLEMS" | sed 's/^/  /'
  fi
  OVERRIDES="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-config" prompts 2>/dev/null || true)"
  case "$OVERRIDES" in
    *"(none)"*) ;;
    "") ;;
    *) echo; printf '%s\n' "$OVERRIDES" ;;
  esac
  # Every other role gets its override stack appended at dispatch. Nothing dispatches the
  # Planner, so its stack has to reach the session here or it never applies at all.
  PLANNER_OVERRIDES="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-config" prompt planner 2>/dev/null || true)"
  if [ -n "$PLANNER_OVERRIDES" ]; then
    echo
    echo "## planner prompt overrides (these apply to YOU, the Planner, for this whole session)"
    printf '%s\n' "$PLANNER_OVERRIDES"
  fi
  # The Planner writes plans, packets, the ticket comment and the PR body itself, so their
  # writing rules have to reach the session here too. Says nothing when the repo sets no
  # preset and no rule for those four, or when the config can't be read.
  WRITING_JSON="$(CLAUDE_PROJECT_DIR="$ROOT" "$SELF_DIR/../scripts/brigade-config" writing --json 2>/dev/null || true)"
  WRITING_RULES=""
  if [ -n "$WRITING_JSON" ]; then
    WRITING_RULES="$(node -e '
      let s = "";
      process.stdin.on("data", (d) => { s += d; });
      process.stdin.on("end", () => {
        try {
          const w = JSON.parse(s);
          const rules = w && typeof w.rules === "object" && w.rules ? w.rules : {};
          const preset = typeof w.preset === "string" ? w.preset : "none";
          const mine = ["plan", "packet", "ticket_comment", "pr_body"]
            .filter((a) => Array.isArray(rules[a]) && rules[a].length);
          if (preset === "none" && !mine.length) return;
          const out = ["preset: " + preset + (w.presetFile ? " (rule text: " + w.presetFile + ")" : "")];
          for (const a of mine) {
            out.push(a + ":");
            for (const r of rules[a]) out.push("  - " + String(r).replace(/\s*\n\s*/g, " "));
          }
          console.log(out.join("\n"));
        } catch {}
      });
    ' <<<"$WRITING_JSON" 2>/dev/null || true)"
  fi
  if [ -n "$WRITING_RULES" ]; then
    echo
    echo "## writing rules (for the artifacts YOU write: plans, packets, ticket comments, pull request bodies)"
    printf '%s\n' "$WRITING_RULES" | sed 's/^/  /'
  fi
fi

if [ "$ONBOARD_BOARD_PENDING" = "1" ]; then
  echo
  echo "Setup incomplete — run /brigade:onboard to finish board wiring."
fi

# Optional KB heuristics from ~/.brigade/config.json (or repo overlay).
if command -v jq >/dev/null 2>&1; then
  CFG=""
  if [ -f "$CFG_LOCAL" ]; then CFG="$CFG_LOCAL"
  elif [ -f "$CFG_GLOBAL" ]; then CFG="$CFG_GLOBAL"
  fi
  if [ -n "$CFG" ]; then
    ENABLED="$(jq -r '.kb.enabled // false' "$CFG" 2>/dev/null || echo false)"
    CLI="$(jq -r '.kb.cli // empty' "$CFG" 2>/dev/null || true)"
      if [ "$ENABLED" = "true" ] && [ -n "$CLI" ] && command -v "$CLI" >/dev/null 2>&1; then
        # Portable argv build (Bash 3 + Bash 4)
        ARGS=()
        while IFS= read -r arg; do
          [ -n "$arg" ] && ARGS+=("$arg")
        done < <(jq -r '.kb.search_args[]?' "$CFG" 2>/dev/null || true)
        if [ "${#ARGS[@]}" -gt 0 ]; then
          HEUR="$("$CLI" "${ARGS[@]}" 2>/dev/null | jq -r '.[] | "  - \(.title)  [\(.path)]"' 2>/dev/null || true)"
          if [ -n "$HEUR" ]; then
            echo
            echo "## live brigade heuristics (operator KB via $CLI)"
            echo "$HEUR"
            echo "  Apply while decomposing/dispatching; soft-fail if a note cannot be read."
          fi
        fi
      fi
  fi
fi

TIER="$(grep -E '^- tier:' "$ROOT/.brigade/config.md" 2>/dev/null | head -1 | sed -E 's/^- tier: *([a-z-]+).*/\1/')" || true
[ -n "$TIER" ] || TIER="two-star (default)"

echo
echo "Service tier: $TIER — model choice, scout caps, plan-check policy, and retro cadence come from the tier (skills/brigade/TIERS.md)."
echo "Say \"brigade heavy\" (three-star) or \"brigade light\" (one-star) to override for one dish."
echo "Whatever the tier: the planner never implements; scouts take research that spans files, the planner reads a small named file itself when that is cheaper; brigade-status is free, so prefer it over re-reading artifacts."

if [ -x "$SELF_DIR/../scripts/brigade-coord" ]; then
  echo "Shared Claude/Codex leases:"
  "$SELF_DIR/../scripts/brigade-coord" list 2>/dev/null || true
fi
echo "Design swag (/brigade:design) never claims tickets — leave status in design."
echo "</brigade-state>"
