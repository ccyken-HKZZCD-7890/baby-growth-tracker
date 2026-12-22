---
name: new-module
description: >-
  Project-specific standard operating procedure for adding a new tab, plugin,
  subpage, or feature module to baby-growth-tracker. Activate whenever creating
  a new module in modules/ or wiring a new feature UI into the app shell.
---

# New Module Standard Procedure (baby-growth-tracker)

> Follow global skills (`pwa`, `ui`, `audit`, `plan`) and `user-coding-guardrails.md` for general rules. This skill covers **only** `baby-growth-tracker`-specific wiring and file touchpoints.

## 1. Pre-Flight Check (Before Coding)
1. **Targeted Reads Only**: Check `.agent/rules/project-map.md` (Section 1) first; read only the directly affected files plus `core/utils.js` (barrel export). Do not scan unrelated `core/` or `modules/` files.
2. **Shared Logic Placement**: If calculation, formatting, or helper logic is shared by 2+ modules, place it in `core/utils-*.js` and re-export it through `core/utils.js`. Never duplicate logic across `modules/`.

## 2. Wiring SOP (4 Steps)
1. **Module & Dedicated CSS**:
   - Create `modules/mod-<feature>.js`.
   - Create an isolated `<feature>-plugin.css` (or feature `.css`) when adding feature-specific styles; skip creating an empty `.css` if a lightweight subpage reuses existing shell styles. Never bloat `base.css`.
2. **Lazy-Load Registration**:
   - Load the new module via dynamic `import()` inside `core/app-shell.js`. Never eager-load plugins on initial app boot.
3. **Entry Trigger & Subpage Navigation**:
   - Register the entry button/card in `modules/mod-more.js` (or the relevant parent tab).
   - For subpages, render a sticky top header with a clear `← 返回` button and manage/reset scroll containers via `core/shell-ui.js` to prevent stacked overlays or iOS scroll lock.
4. **Sync, Tests & Docs**:
   - Add the new `.css` `<link>` to `index.html` and register new `.js`/`.css` assets in `sw.js` pre-cache with aligned `?v=` query strings.
   - If `core/` or `utils-*.js` was added/modified, add or update unit tests in `tests/tests.js`, remind the user to open `tests.html` to verify all tests pass, and update the test count in `.agent/rules/project-map.md`.
   - Draft concise bullet points for `UPDATE.md`; verify the actual file tree before updating `README.md` and `.agent/rules/project-map.md` (Section 1).

## 3. Pre-Delivery Checklist
- [ ] `modules/mod-<feature>.js` created (+ dedicated `<feature>-plugin.css` if new styles added; no bloat in `base.css`)
- [ ] Dynamic `import()` wired in `core/app-shell.js` + entry trigger added in `modules/mod-more.js` (or parent tab)
- [ ] Subpage sticky `← 返回` header and scroll container managed via `core/shell-ui.js`
- [ ] `index.html`, `sw.js`, `tests/tests.js` (if `core/` touched), `UPDATE.md`, and `project-map.md` synced
