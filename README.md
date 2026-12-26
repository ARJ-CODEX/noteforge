# NoteForge

Fast, private notes for Android, by A.R.J.

NoteForge is a local-first notes app under the FORGE brand. There is no
account, no advertising, no tracking, and no network permission: your notes
never leave the phone unless you export a file yourself.

<!-- download-status:start -->
## Download

**Current version:** 1.0.3 (2026-12-26)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/noteforge/releases) (tag `v1.0.3`)

Version 1.0.3 is a native Android release by A.R.J. Download `NoteForge-1.0.3-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside NoteForge works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Features

- Notes with autosave, a Markdown formatting toolbar, and formatted preview
- Tickable checklists with progress on the note card
- Folders, tags, pinning, note colors, archive, and trash with 30-day recovery
- Instant ranked search across titles, text, tags, and checklist items
- Grid and list layouts; sorting by last edited, date created, or title
- Optional PIN or password app lock with AES-GCM encrypted on-device storage
  (PBKDF2-HMAC-SHA-256 key derivation) and auto-lock
- Backup export/import with merge or replace; an imported backup can never
  change the app lock, settings, or support options on the phone
- Markdown export for one note or all notes
- Complete user guide inside the app and in [GUIDE.md](GUIDE.md)
- Polished animated FORGE design (glossy black, gold, vivid red) with
  reduced-motion support and a clear hamburger-menu navigation drawer

Everything in this version is free. A Pro tier is planned for a future
release; no Pro checkout is configured yet, nothing is sold in this version,
and no payment details are collected. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev.

## Platform

Android only (APK). Minimum Android 7.0 (API 24), target Android 15 (API 35).

## Development

- `core.js` — pure note/search/lock/import logic, shared by the app and tests
- `app.js`, `index.html`, `style.css` — the WebView user interface
- `guide.js` — in-app user guide content (mirrored in `GUIDE.md`)
- `android/` — hardened Android shell and the signed-APK build pipeline
- `rust-search/` — Rust/WASM search prototype used for the benchmark in
  `docs/RUST_ASSESSMENT.md` (not shipped in the APK)
- `scripts/make_icons.py` — icon generator with framing assertions

Run the tests:

```sh
node --test "tests/*.test.mjs"   # unit + heavy tests (hostile import, stress)
node tests/browser-check.mjs     # headless Chromium smoke test + screenshots
node tests/heavy-browser-check.mjs # a11y/overflow/touch/focus/large-library check
node tests/journey-check.mjs     # offline realistic-usage simulation
python3 android/build.py         # signed release APK + checksums
```

## License

Copyright (c) A.R.J. All rights reserved. Licensed under the A.R.J
Proprietary License; see [LICENSE](LICENSE).
