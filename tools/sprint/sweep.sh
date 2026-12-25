#!/usr/bin/env bash
# Audit every git repository under a workspace root so sprint close/open never
# forgets a codebase (dirty worktrees, unpushed/unpulled commits, stashes).
#
#   tools/sprint/sweep.sh                     # scan $HOME/repos
#   tools/sprint/sweep.sh --root ~/repos      # explicit workspace root
#   tools/sprint/sweep.sh --strict            # exit 1 if any repo needs attention
#   tools/sprint/sweep.sh --prs               # also query open GitHub PRs (slow)
set -uo pipefail

ROOT="${SPRINT_REPO_ROOT:-$HOME/repos}"
STRICT=0
SHOW_PRS=0

while [ $# -gt 0 ]; do
  case "$1" in
    --root) ROOT="${2:?--root needs a path}"; shift 2 ;;
    --strict) STRICT=1; shift ;;
    --prs) SHOW_PRS=1; shift ;;
    -h|--help)
      sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

[ -d "$ROOT" ] || { echo "FAIL: workspace root not found: $ROOT" >&2; exit 2; }
ROOT="$(cd "$ROOT" && pwd)"

if [ "$SHOW_PRS" -eq 1 ]; then
  printf '%-6s %-34s %-28s %5s %5s %5s %5s %4s\n' STATUS REPO BRANCH DIRTY AHEAD BEHIND STASH PRS
else
  printf '%-6s %-34s %-28s %5s %5s %5s %5s\n' STATUS REPO BRANCH DIRTY AHEAD BEHIND STASH
fi

total=0
warned=0

while IFS= read -r gitpath; do
  [ -n "$gitpath" ] || continue
  dir="$(dirname "$gitpath")"
  name="${dir#"$ROOT"/}"
  [ "$name" = "." ] && name="$(basename "$dir")"

  branch="$(git -C "$dir" branch --show-current 2>/dev/null || true)"
  if [ -z "$branch" ]; then
    branch="(detached $(git -C "$dir" rev-parse --short HEAD 2>/dev/null || echo '?'))"
  fi

  dirty="$(git -C "$dir" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
  stash="$(git -C "$dir" stash list 2>/dev/null | wc -l | tr -d ' ')"

  ahead="-"
  behind="-"
  no_upstream=0
  if git -C "$dir" rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
    counts="$(git -C "$dir" rev-list --left-right --count '@{u}...HEAD' 2>/dev/null || echo '0 0')"
    behind="$(printf '%s' "$counts" | awk '{print $1}')"
    ahead="$(printf '%s' "$counts" | awk '{print $2}')"
  else
    no_upstream=1
    ahead="?"
    behind="?"
  fi

  status="OK"
  if [ "$dirty" -gt 0 ] || [ "$no_upstream" -eq 1 ] || [ "$stash" -gt 0 ] \
     || { [ "$ahead" != "?" ] && [ "$ahead" -gt 0 ]; } \
     || { [ "$behind" != "?" ] && [ "$behind" -gt 0 ]; }; then
    status="WARN"
    warned=$((warned + 1))
  fi
  total=$((total + 1))

  if [ "$SHOW_PRS" -eq 1 ]; then
    prs="-"
    origin="$(git -C "$dir" remote get-url origin 2>/dev/null || true)"
    slug="$(printf '%s' "$origin" | sed -nE 's#.*github\.com[:/]([^/]+/[^/]+)(\.git)?$#\1#p')"
    if [ -n "$slug" ] && command -v gh >/dev/null 2>&1; then
      prs="$(gh pr list -R "$slug" --state open --json number --jq length 2>/dev/null || echo '?')"
    fi
    printf '%-6s %-34s %-28s %5s %5s %5s %5s %4s\n' "$status" "$name" "$branch" "$dirty" "$ahead" "$behind" "$stash" "$prs"
  else
    printf '%-6s %-34s %-28s %5s %5s %5s %5s\n' "$status" "$name" "$branch" "$dirty" "$ahead" "$behind" "$stash"
  fi
done < <(find "$ROOT" -maxdepth 2 -name .git -print 2>/dev/null | sort)

printf '\nScanned %s repo(s), %s need attention.\n' "$total" "$warned"
if [ "$warned" -gt 0 ]; then
  echo "Legend: DIRTY = uncommitted changes, AHEAD/BEHIND = vs upstream, STASH = stashed work, ? = no upstream."
  echo "Resolve or explicitly park these before closing/opening a sprint so no codebase is forgotten."
fi

if [ "$STRICT" -eq 1 ] && [ "$warned" -gt 0 ]; then
  exit 1
fi
exit 0
