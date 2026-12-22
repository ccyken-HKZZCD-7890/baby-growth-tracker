---
name: project-skill-authoring-map
description: >-
  Deduplication reference and project-specific anchor map for authoring new
  skills in baby-growth-tracker. Use when writing or drafting a new skill so it
  only captures project-specific logic and avoids repeating global rules or
  existing skills (audit, auto, bat, plan, pwa, ui).
---

# New Skill Authoring Map (baby-growth-tracker)

## 1. Skip When Writing a New Skill (Already Covered Globally)
Do NOT repeat these in a new project skill unless a strict project override is required:
- **HK Cantonese & tone**: `資料夾`/`檔案`/`相片`/`設定`/`重新整理`, zero code omission placeholders, `未實測` markers, plain-language plan/walkthrough layout (`plan` + global rules).
- **General PWA & UI**: `?v=` cache busting, Lie-Fi timeout, `SpreadsheetApp` dirty/digest sync, zero `innerHTML`, iOS `393 × 852` viewport, top-visible metrics/auto-compare (`pwa`, `ui`).
- **General engineering**: Root-cause-first debugging, minimal diff, ASCII `.bat` / `pythonw`, Bookmarklet/Tampermonkey two-stage flow (`audit`, `bat`, `auto`).

## 2. Project Anchors & Modules (Single Source of Truth)
- Consult `.agent/rules/project-map.md` (Section 1) for the verified, up-to-date file tree, module list, unit test count, and backend version. Do **not** duplicate the file tree here.

## 3. What Belongs in a New Project Skill
Only put **domain/feature logic unique to this project** into the new skill, such as:
- Specific business rules, data fields, state transitions, or edge cases for that feature in `baby-growth-tracker`.
- Exact file/module touchpoints from `.agent/rules/project-map.md` that the new feature interacts with.
- Project-specific verification steps (e.g., which test cases in `tests/tests.js` or `Code.gs` behavior apply).