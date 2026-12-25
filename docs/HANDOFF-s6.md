# S6 Handoff & Sprint 7 Horizon

**Document**: `docs/HANDOFF-s6.md`
**Date**: 2026-12-25
**Repository**: `529-studio/scada-from-zero`
**Charter**: Transition ledger for a fresh conversation: branch state, merged
deliverables, open work, settled decisions, pitfalls, and the next sprint's tasks.

---

## 1. Branch & Commit Status

- **Canonical branch**: `dev` (never touch `main`)
- **Head commit at authoring**: `835a874` (`Merge branch 'feat/hero-redesign' into dev`)
- **Worktree**: clean after the sprint-close merge; `tools/sprint/*`, `docs/HANDOFF-s6.md`, and README update land in the sprint-close branch merged `--no-ff` into `dev`.
- **Merged in this sprint** (all via `--no-ff` into `dev`):
  - `a87c232` audit hardening (strict CSP + meta/header parity, a11y drawer, contrast tokens, sandbox relay semantics)
  - `de807b6` QA round 2 fixes (drawer viewport/inert, sandbox persistence on language switch, actual valve metric, focus/progress)
  - `04a13ce` full English overlay translation of all 28 lessons + course chrome
  - `5af6b61` dev-only CSP relaxation plugin for Vite (`vite.config.js`), production CSP untouched
  - `8a93435` hero pump rotor spins around its hub (`transform-origin: 135px 366px`)
  - `835a874` hero illustration redesigned as a single isometric slab (`HERO_ART`, `.hero-art` CSS)
- **Open PRs targeting `dev`**: none.
- **Live production**: `https://scada-course.vercel.app`; build at `835a874` emits `assets/index-DHxY0Zzr.js` and `assets/index-DR7v7X0A.css` (deploy with `vercel --prod --yes` after CI green).
- **Local branches**: `main` (protected, untouched) plus several already-merged `feature/*` local branches; safe to prune later.

## 2. Merged Deliverables

| Commit / PR | Task | Subsystem | Delivered capability |
| :- | :--- | :-------- | :------------------- |
| `a87c232` | S6-T1 | security / a11y | strict CSP `style-src 'self'`, parity test, drawer inert/focus, contrast tokens |
| `de807b6` | S6-T2 | UI / sim | QA round 2: off-canvas sidebar, sandbox world persists across language switch, actual valve-opening metric |
| `04a13ce` | S6-T3 | i18n / course | EN overlay for 9 modules + 28 lessons; `localizeLesson()` keeps world/scene/metrics intact |
| `5af6b61` | S6-T4 | dev tooling | Vite `dev-csp-relax` plugin (`apply: 'serve'`) + test; production CSP stays strict |
| `8a93435` | S6-T5 | landing | hero pump rotor rotates around hub `(135,366)` via `view-box` origin + `test/hero-rotor.test.js` |
| `835a874` | S6-T6 | landing | new `HERO_ART` SVG: unified isometric water-plant slab (pump → tank → valve → filler/conveyor, PLC/HMI, clean signal wires) |
| sprint-close | S6-T7 | process | `tools/sprint/close.sh`, `tools/sprint/sweep.sh`, `tools/sprint/handoff-template.md`, this handoff, backlog issues #3–#6 |

## 3. Open Issues & Backlog

All four issues are on the org Kanban board **SCADA From Zero**:
https://github.com/orgs/529-studio/projects/8 (Status `Todo`).

- #3 — **[P0] Scene auto-fit**: fixed `viewBox` (`src/engine/scene.js:46-47`) shrinks content to 27% of stage width; labels render ~7.5px desktop / ~3.7px mobile. Root fix: fit viewBox to union content bbox + world-unit scale clamp.
- #4 — **[P1] Bottling line layout + filler glyph**: F101 is registered as `type: 'valve'` (`src/course/lessons/bottling-line.js:36`), `DRAW.filler` exists (`scene.js:350-356`) but `type: 'filler'` is unused; fixed `y: 68` label placement crowds Filler/Conveyor labels. Fix across `bottling-line`, `design-bottling`, `tags-scanrate`.
- #5 — **[P1] Scene contrast + isometric depth + state encoding**: fills and idle links are 1.0–1.9:1 on light bg; wires are the thinnest strokes; `is-running` only lights pump LED, `is-open` has no CSS rule, no `is-pouring`/`is-active` focus state. Needs 3-face shading + stronger tokens + state classes.
- #6 — **[P1] Lesson stage shell**: add step title/legend/status caption, move metric chips out of the scene, add rail `.term` ↔ entity cross-highlight, replace `aria-hidden` scene with live description, fix mobile layout.

Dependency order: #3 first (foundation), then #4, then #5, then #6; #4 visual clearance must be re-measured after #3 merges.

## 4. Settled Architectural Decisions

- **Strict CSP is non-negotiable**: `index.html` meta and `vercel.json` header must stay identical (except `frame-ancestors`), `style-src 'self'` with no `unsafe-inline`. Dev-only relaxation lives in `vite.config.js` `dev-csp-relax` (`apply: 'serve'`); never relax production. Enforced by `test/csp.test.js` and the Build guard workflow.
- **Hero art** uses one isometric slab and CSS-variable-driven `color-mix` faces; rotor origin is explicit view-box coordinates matching the hub circle (`test/hero-rotor.test.js`).
- **Lesson i18n** keeps VI as source and EN as per-lesson `en` overlays merged by `localizeLesson()`; never duplicate world/scene/metrics.
- **Scene engine** is still fixed-viewBox (the root cause tracked by #3); do not patch readability by bumping SVG `font-size` in user units (scaled by viewBox) or by adding inline styles.
- **Sprint process**: one conversation = one sprint; handoff is `docs/HANDOFF-s<N>.md`; close with `tools/sprint/close.sh`, sweep workspace repos with `tools/sprint/sweep.sh` so no codebase is missed.

## 5. Pitfalls Encountered

- Vite dev injects CSS through inline `<style>` tags; strict CSP blocks it and the page looks unstyled. Only `vite dev` needed relaxation; production CSS is an external file.
- `transform-box: fill-box; transform-origin: center` on an asymmetric SVG rotor rotates around the bbox centre, not the hub. Always use explicit hub coordinates with `transform-box: view-box`.
- SVG `font-size` is in user units; with `viewBox 1060×690` on a ~750×470 stage, 11 units renders ~7.5px (mobile ~3.7px). This is why #3 must be fixed before styling #5.
- Clearing `localStorage` alone does not reset progress within a live SPA session; do a full page reload for clean Playwright traces.
- The old hero art looked like a collage because devices were front-view rects with arbitrary pipes/wires; keep one consistent isometric projection and connect every pipe/wire endpoint.
- `omni-coder` subagent returned empty twice during redeploy; `omni-fast` and direct `vercel --prod --yes` worked. Always verify live asset hashes independently.
- `gh project item-add` requires explicit Status field edit if you want the card in `Todo`; new project defaults to a table view, so the `Kanban` board view was added explicitly.
- Other repos under `~/repos` may be dirty/branchy (e.g. `projectKV` has untracked `.lore.bak/` and feature branch work); run `tools/sprint/sweep.sh` before closing a sprint so nothing is silently forgotten.

## 6. Sprint 7 Horizon: next tasks

1. Implement scene auto-fit viewBox + world-unit scale clamp — `src/engine/scene.js`, `src/style.css` (#3)
2. Re-layout `bottling-line` horizontally, switch F101 to `type: 'filler'`, fix label placement — `src/course/lessons/bottling-line.js`, `src/engine/scene.js` (#4)
3. Add 3-face isometric shading, stronger contrast tokens, thicker links/wires, label hierarchy — `src/style.css`, `src/engine/scene.js` (#5)
4. Add state encoding classes (`is-running`, `is-open`, `is-pouring`, `is-active`) + tests — `src/engine/scene.js`, `src/style.css` (#5)
5. Upgrade lesson stage shell: step title, legend, caption, metrics placement, cross-highlight, a11y description — `src/main.js`, `src/style.css` (#6)
6. Run Playwright MCP verification matrix (1440×900 + 390×844, light/dark, vi/en) and deploy each merged fix via `vercel --prod --yes`
7. Update `README.md` roadmap + add regression tests for scene viewBox/labels/contrast guards

## 7. Open Questions For The Human

- Should the stale local `feature/*` branches (all merged into `dev`) be deleted now, or kept for history?
- Sprint numbering for this repo: this handoff uses S6 (S1–S5 were pre-existing roadmap waves); confirm if you prefer a different numbering scheme.
- Should the Kanban board `SCADA From Zero` (#8) be the permanent tracker for this repo, or should scada items live on the shared `ProjectKV` board (#2)?
- The `projectKV` repo is currently on `feat/658-vision-prescreen` with untracked `.lore.bak/`; is that work intentionally parked, or should the next workspace sweep resolve it?
