# Changelog

Official downloads: https://github.com/ARJ-CODEX/noteforge/releases

## 1.0.4 - 2026-12-27

- Removed the standalone credit text from the app interface; the © A.R.J line under the A.R.J link icons remains.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.3 - 2026-12-26

- A.R.J link icons update: the three circular icons (GitHub, apps home, and coffee donate) now use the updated padded apps-home artwork so the whole A/J mark stays inside the circle, with © A.R.J and no year.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.

## 1.0.2 - 2026-12-24

- Back law: pressing Back on the main screen now asks Stay/Exit before closing; unsaved form edits ask Discard/Keep editing instead of being lost silently. Ordinary internal Back stays immediate.
- Backup export and import share byte-consistent size limits, so an exported backup can always be imported again, and anything dropped by a limit during import or merge is reported with counts.
- Saves are quota-aware with rollback: a storage-full failure is reported honestly and never overwrites existing notes with a partial or empty library.
- A backup chosen while the app is locked is queued and offered after unlocking instead of failing against the lock screen.
- Android export reports its real outcome (saved, cancelled, failed, or too large), lock fields use proper password inputs, and the Android build verifies that shipped assets match the current source.

## 1.0.1

- Back law: pressing Back on the main screen now asks Stay/Exit before closing; unsaved form edits (and running work where applicable) ask Discard/Keep editing instead of being lost silently. Ordinary internal Back stays immediate.

## 1.0.0 — 2026-12-16

First release of NoteForge for Android by A.R.J.

- Notes with autosave, Markdown formatting toolbar and preview, checklists
  with progress, folders, tags, pinning, colors, archive, and 30-day trash.
- Ranked full-text search, grid/list layouts, and sorting.
- Optional PIN/password app lock with AES-GCM encrypted storage and
  auto-lock.
- Backup export/import (merge or replace, hostile-import safe) and Markdown
  export.
- Animated FORGE design with hamburger drawer navigation and reduced-motion
  support; complete in-app user guide.
- Hardened Android shell: predictive back, WebView lifecycle teardown,
  runtime-only assets, no network permission.
