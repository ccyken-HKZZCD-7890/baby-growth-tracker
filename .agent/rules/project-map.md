---
name: baby-growth-tracker-project-map
description: >-
  Project architecture map, security and UI guardrails, new-module/subpage
  wiring rules, cache-sync rules, test verification, and changelog workflow
  for baby-growth-tracker.
---

# baby-growth-tracker Project Map & Guardrails

## 1. Verified File Tree (Read Target Files Only)
- **Root (PWA Shell & Docs)**: `index.html`, `base.css`, `charts-growth.css`, `diaper-plugin.css`, `sw.js`, `.gitignore`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `tests.html`, `README.md`, `UPDATE.md`, `BUGFIX.md`, `LICENSE`
- **`core/` (Shared Brain)**:
  - Shell & UI: `app-shell.js` (`動態 import()`), `shell-ui.js`, `shell-modals.js`, `shell-modal-edit.js`
  - Storage & Cloud: `db.js` (`baby-tracker-unified.v1`), `sync.js`, `photo.js`
  - Feature Engines: `whitenoise-engine.js`, `diaper-ocr.js`
  - Utils Barrel & Pure Modules: `utils.js` (barrel export), `utils-constants.js`, `utils-domain.js`, `utils-diaper.js`, `utils-views.js`
- **`modules/` (Lazy-Loaded Tabs & Plugins)**:
  - Core Tabs: `mod-record.js`, `mod-record-panels.js`, `mod-timeline.js`, `mod-history.js`, `mod-charts.js`, `mod-more.js`
  - Growth & Plugins: `mod-growth.js`, `mod-growth-vaccine.js`, `mod-growth-chart.js`, `mod-doctor.js`, `mod-newborn-todo.js`, `mod-quick-settings.js`, `mod-whitenoise.js`, `mod-bag.js`, `mod-diaper.js`, `mod-diaper-ocr-ui.js`, `mod-diaper-stock.js` (`mod-lullaby.js.停用` archived/disabled)
- **`tests/` & `server/`**: `tests/tests.js` (83 unit tests), `server/Code.gs` (GAS v1.5.7 template)

## 2. Architecture, Security & UI Guardrails
- **Two-Layer Module Isolation & CSS Splitting**: Native ES Modules without heavy frameworks/bundlers; keep shared logic in `core/` and lazy-loaded views/plugins in `modules/`. Keep core layout in `base.css` and split new feature/plugin styles into dedicated `.css` files from day one instead of bloating `base.css`.
- **New Plugin / Feature Wiring SOP**:
  1. Create `modules/mod-<feature>.js` and a dedicated `<feature>-plugin.css` (or feature `.css`).
  2. Load the module lazily via dynamic `import()` in `core/app-shell.js` (never eager-load plugins on initial boot) and register its entry trigger in `modules/mod-more.js` (or the parent tab).
  3. Extract any calculation, schema, or state logic shared by 2+ modules into `core/utils-*.js` (re-exported via `core/utils.js`) or `core/db.js`—never duplicate logic across `modules/`.
- **Tab-to-Subpage Navigation SOP**:
  1. Render subpages with a sticky top header containing a clear back button (`← 返回`) to the parent view and reset/manage scroll containers cleanly via `core/shell-ui.js` to avoid stacked overlays or iOS scroll lock.
  2. Persist all mutations through `core/db.js` as the single source of truth so returning to the parent tab immediately reflects updated data.
- **Zero `innerHTML` & Input Hardening**: NEVER use `innerHTML` to render user data or dynamic content; build DOM via `el()` with whitelisted attributes/events and block `javascript:` URLs. Sanitize CSV exports against formula injection and control characters; enforce length limits and trimmed/case-tolerant parsing on family invite codes.
- **Mobile & Contrast Standards**: Keep form inputs `>= 16px` to prevent iOS Safari zoom and use `--on-accent` tokens for WCAG AA contrast.

## 3. Token-Saving, Sync & Test Rules
- **Targeted File Reads**: Consult Section 1 first; open only the directly affected module plus `core/utils.js` (barrel) instead of scanning all `core/` or `modules/` files.
- **Cache & Version Sync**: Whenever adding or modifying `.css`, `core/*.js`, or `modules/*.js`, update `?v=<version>` query strings and `sw.js` pre-cache entries together.
- **Test Verification**: Whenever modifying `core/` logic or `utils-*.js`, add/update cases in `tests/tests.js`, remind the user to open `tests.html` to verify all unit tests pass (`83 組自動化單元測試`), and update the test count here if new tests are added.
- **State Key & Runtime Smoke Check**: Before changing `loadInitialState` or sync state hydration, verify exact `STORES.state` keys in `core/db.js` (`baby_profile_v1`, `mama_bag_checklist_v1`, `diaper_tracker_v1`). After editing `core/`, DB/sync, or deleting dead code, always run a Node cross-reference check (covering `tests/` too) and a runtime smoke test—`node --check` alone does not catch `ReferenceError`.
- **Backend Security (`Code.gs`)**: NEVER commit real passwords or secrets in `server/Code.gs` (respect `.gitignore`). If `server/Code.gs` changes, remind the user at the top of the delivery report to deploy a `新版本` in Apps Script without breaking existing OAuth scopes.

## 4. Changelog & Documentation Sync
- **Feature Changes**: Draft concise bullet points ready to paste into `UPDATE.md`.
- **Bug Fixes**: Draft concise root-cause and fix notes ready to paste into `BUGFIX.md`.
- **File Additions/Renames**: Verify the actual file tree before updating `README.md` or this `project-map.md`.