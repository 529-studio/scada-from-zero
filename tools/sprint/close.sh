#!/usr/bin/env bash
# Close the current sprint: validate docs/HANDOFF-s<N>.md, sweep every repo in
# the workspace, print the bootstrap prompt for Sprint N+1, and optionally
# launch a fresh OpenCode conversation.
#
#   tools/sprint/close.sh                         validate latest handoff + print prompt
#   tools/sprint/close.sh --sprint 6              validate docs/HANDOFF-s6.md
#   tools/sprint/close.sh --init                  create the handoff skeleton
#   tools/sprint/close.sh --print-command         print launch command, execute nothing
#   tools/sprint/close.sh --launch                open a new OpenCode run (omni/auto)
#   tools/sprint/close.sh --launch opencode-tui   open the full interactive TUI
#   tools/sprint/close.sh --root ~/repos          workspace root for the repo sweep
#   tools/sprint/close.sh --strict-sweep          fail if any other repo needs attention
#
# Model: SPRINT_OPENCODE_MODEL, default omni/auto (maps to gateway 529-auto).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
TEMPLATE="$SCRIPT_DIR/handoff-template.md"
ROOT="${SPRINT_REPO_ROOT:-$HOME/repos}"
SPRINT=""
INIT=0
PRINT_COMMAND=0
LAUNCH=""
LAUNCH_REQUESTED=0
STRICT_SWEEP=0

fail() { echo "FAIL: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --sprint) SPRINT="${2:?--sprint needs a number}"; shift 2 ;;
    --init) INIT=1; shift ;;
    --print-command) PRINT_COMMAND=1; shift ;;
    --launch)
      LAUNCH_REQUESTED=1
      if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then LAUNCH="$2"; shift 2; else LAUNCH="auto"; shift; fi
      ;;
    --root) ROOT="${2:?--root needs a path}"; shift 2 ;;
    --strict-sweep) STRICT_SWEEP=1; shift ;;
    -h|--help)
      sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

latest_sprint() {
  local max=0 n f
  for f in "$REPO_ROOT"/docs/HANDOFF-s*.md; do
    [ -e "$f" ] || continue
    n="$(basename "$f" | sed -nE 's/^HANDOFF-s([0-9]+)\.md$/\1/p')"
    [ -n "$n" ] && [ "$n" -gt "$max" ] && max="$n"
  done
  printf '%s' "$max"
}

if [ -z "$SPRINT" ]; then
  if [ "$INIT" -eq 1 ]; then
    SPRINT=$(( $(latest_sprint) + 1 ))
  else
    SPRINT="$(latest_sprint)"
    [ "$SPRINT" -gt 0 ] || fail "no docs/HANDOFF-s<N>.md found - pass --sprint N or run --init"
  fi
fi
case "$SPRINT" in
  ''|*[!0-9]*) fail "--sprint must be a positive integer" ;;
esac
NEXT_SPRINT=$((SPRINT + 1))
HANDOFF="$REPO_ROOT/docs/HANDOFF-s${SPRINT}.md"
HANDOFF_REL="docs/HANDOFF-s${SPRINT}.md"

if [ "$INIT" -eq 1 ]; then
  [ -f "$TEMPLATE" ] || fail "template missing: $TEMPLATE"
  [ ! -e "$HANDOFF" ] || fail "$HANDOFF_REL already exists - edit it instead of --init"
  mkdir -p "$REPO_ROOT/docs"
  sed -e "s/<N>/$SPRINT/g" -e "s/<N+1>/$NEXT_SPRINT/g" -e "s/<YYYY-MM-DD>/$(date +%F)/g" "$TEMPLATE" > "$HANDOFF"
  echo "Created $HANDOFF_REL - fill every section, commit it, then run tools/sprint/close.sh --sprint $SPRINT"
  exit 0
fi

# ── Validate the handoff ────────────────────────────────────────────────────
[ -f "$HANDOFF" ] || fail "$HANDOFF_REL is missing - write it from the sprint-close template first"
size="$(wc -c < "$HANDOFF" | tr -d ' ')"
[ "$size" -ge 700 ] || fail "$HANDOFF_REL is only ${size} B - a handoff that short cannot carry the sprint"
[ "$size" -le 12288 ] || fail "$HANDOFF_REL is ${size} B, over the 12 KB handoff ceiling"
if grep -qE '<(YYYY-MM-DD|branch|sha|subject|area|task|issue|decision|file|what|one line|question)' "$HANDOFF"; then
  fail "$HANDOFF_REL is still the template skeleton - fill every section"
fi
sections="$(grep -cE '^## [0-9]+\.' "$HANDOFF" || true)"
[ "$sections" -ge 4 ] || fail "$HANDOFF_REL has ${sections} sections - expected the numbered handoff structure"
grep -qE "^## [0-9]+\. Sprint ${NEXT_SPRINT} Horizon" "$HANDOFF" \
  || fail "$HANDOFF_REL has no '## <n>. Sprint ${NEXT_SPRINT} Horizon' section - the next conversation has nowhere to start"

git -C "$REPO_ROOT" ls-files --error-unmatch "$HANDOFF_REL" >/dev/null 2>&1 \
  || fail "$HANDOFF_REL is untracked - commit it with the sprint close"
git -C "$REPO_ROOT" diff --quiet -- "$HANDOFF_REL" \
  || fail "$HANDOFF_REL has uncommitted changes - commit it first"
git -C "$REPO_ROOT" diff --cached --quiet -- "$HANDOFF_REL" \
  || fail "$HANDOFF_REL has staged but uncommitted changes - commit it first"

if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
  echo "FAIL: worktree has uncommitted changes - commit or stash before closing the sprint:" >&2
  git -C "$REPO_ROOT" status --short >&2
  exit 1
fi

branch="$(git -C "$REPO_ROOT" branch --show-current || true)"
if [ "$branch" != "dev" ]; then
  echo "WARN: current branch is '$branch' (canonical integration branch is dev)" >&2
fi

echo "OK: $HANDOFF_REL ($size B, $sections sections) is committed and the worktree is clean."

# ── Sweep every repo in the workspace so no codebase is missed ──────────────
if [ -x "$SCRIPT_DIR/sweep.sh" ]; then
  echo
  echo "Workspace sweep ($ROOT):"
  sweep_args=(--root "$ROOT")
  if [ "$STRICT_SWEEP" -eq 1 ]; then sweep_args+=(--strict); fi
  "$SCRIPT_DIR/sweep.sh" "${sweep_args[@]}" || fail "workspace sweep found repos needing attention"
fi

# ── Bootstrap prompt + launch ───────────────────────────────────────────────
PROMPT="Read ${HANDOFF_REL} end to end before doing anything. You are starting Sprint ${NEXT_SPRINT} of 529-studio/scada-from-zero at ${REPO_ROOT}. Follow the repository rules and the Sprint ${NEXT_SPRINT} Horizon in that handoff. Do not resume the closed conversation for new work. First report your plan and estimates before editing."
MODEL="${SPRINT_OPENCODE_MODEL:-omni/auto}"

cat <<EOF

── Sprint ${SPRINT} closed → Sprint ${NEXT_SPRINT} bootstrap ──
Prompt:
${PROMPT}

Open next sprint (fresh conversation, model ${MODEL}):
  cd "$REPO_ROOT" && opencode run --model ${MODEL} "${PROMPT}"

Or interactively:
  cd "$REPO_ROOT" && tools/sprint/close.sh --launch opencode-tui
EOF

if [ "$PRINT_COMMAND" -eq 1 ]; then
  printf 'Command: cd %q && opencode run --model %s %q\n' "$REPO_ROOT" "$MODEL" "$PROMPT"
  exit 0
fi

if [ "$LAUNCH_REQUESTED" -eq 1 ]; then
  case "${LAUNCH:-auto}" in
    auto|opencode|opencode-run)
      command -v opencode >/dev/null 2>&1 || fail "opencode is not on PATH"
      cd "$REPO_ROOT"
      exec opencode run --model "$MODEL" "$PROMPT"
      ;;
    opencode-tui)
      command -v opencode >/dev/null 2>&1 || fail "opencode is not on PATH"
      cd "$REPO_ROOT"
      exec opencode --prompt "$PROMPT"
      ;;
    agy)
      command -v agy >/dev/null 2>&1 || fail "agy is not on PATH"
      cd "$REPO_ROOT"
      exec agy "$PROMPT"
      ;;
    *) fail "unknown --launch target '$LAUNCH' (use auto, opencode, opencode-tui, or agy)" ;;
  esac
fi
