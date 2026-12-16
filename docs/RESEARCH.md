# Research summary — NoteForge

Generic findings from current platform guidance and the established feature
set of mature local-first notes applications. No external text, code, or
design was copied; NoteForge is an original implementation by A.R.J.

## What users expect from a notes app

- Instant capture: one obvious new-note action, autosave, no account wall,
  and empty notes cleaned up automatically.
- Organization that scales: folders or categories, tags/labels, pinning,
  colors, archive, and a trash/bin with a recovery window (commonly about
  30 days) plus restore and permanent delete.
- Checklists as a first-class citizen, with visible progress, alongside
  plain text and lightweight Markdown formatting with a toolbar and preview.
- Fast full-text search across title, body, tags, and checklist items, with
  sorting (edited/created/title) and grid/list layouts.
- Privacy as a feature: local-only storage, no network permission where
  possible, optional app lock, and export/import for user-owned backups.
- Clear navigation: a drawer or equivalent for views/folders/tags, obvious
  back/close behavior, helpful empty states, and no hidden essential
  controls.

## Standards and platform guidance applied

- **Android:** target API 35 with predictive back
  (`enableOnBackInvokedCallback` plus an `OnBackInvokedCallback`), legacy
  back handling below API 33, WebView lifecycle forwarding
  (pause/resume/destroy), file-chooser callback closed exactly once, and a
  state-restore fallback so a failed restore never leaves a blank screen.
- **Security:** strict Content Security Policy (`script-src 'self'`,
  `connect-src 'none'`, no inline styles or scripts), escape-first Markdown
  rendering, allowlist-based normalization of all stored/imported data,
  AES-GCM encryption with PBKDF2-HMAC-SHA-256 (600,000 iterations, current OWASP guidance; older envelopes keep their stored count) for the
  optional app lock, and `allowBackup="false"`.
- **Hostile import safety:** backups carry notes and folders only. Import
  re-validates every field against allowlists (ids, colors, tags, limits),
  drops unknown fields entirely (keys, addresses, URLs, data URLs, support
  or wallet data, lock envelopes), and merge mode mints fresh ids so a
  backup can never overwrite or redirect data already on the phone.
- **Accessibility:** minimum 44 px touch targets, readable type (16 px body),
  visible focus, ARIA labels/roles for icon buttons, switches, checkboxes,
  and dialogs, `prefers-reduced-motion` plus an in-app reduce-motion toggle,
  and layout tested at 390 px and 320 px widths with no horizontal overflow
  or text escaping its frame.
- **Locale:** English UI with forced `lang=en dir=ltr`, `en-US` date/number
  formatting, and normalization of Persian/Arabic digits on numeric input,
  so numerals never depend on device locale.
- **Performance:** debounced search and autosave, staggered card entrance
  capped at 14 cards, transform/opacity-only animations, no background
  workers or timers left running after close/lock, and a runtime-only asset
  whitelist in the APK.

## Decisions taken from the research

1. Local-only with **no INTERNET permission** — the strongest privacy signal
   a notes app can give, and it removes a whole class of data-leak risk.
2. Trash retention of 30 days with restore, permanent delete, and
   empty-trash, matching the recovery window users already understand.
3. Ranked multi-token AND search instead of a heavyweight index; measured
   fast enough at the maximum library size (see `RUST_ASSESSMENT.md`).
4. Pro/sponsor architecture present but honest: entitlement checks and a
   license-key format exist in code, while checkout, sponsor links, and any
   payment gateway stay unconfigured until A.R.J publishes them. Nothing is
   sold and no payment details are collected in this version.
