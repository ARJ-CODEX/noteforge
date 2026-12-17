# Lessons — NoteForge

Recorded so later A.R.J apps reuse them instead of repeating mistakes.

1. **History-backed overlays race.** Closing a drawer programmatically with
   `history.back()` and immediately `pushState`-ing the next sheet lets the
   traversal land after the push, corrupting the stack and potentially
   navigating the page away. Fix: sync history depth to the layer stack
   through a queue — pushes wait for the pending `popstate`, and a
   multi-layer close uses one `history.go(-n)`. Android back then closes
   editor/drawer/sheet in order, and predictive back works through the same
   path.
2. **Strict CSP forbids inline `style=` attributes** in `innerHTML`, even
   for harmless values like animation delay or progress width. The browser
   smoke test caught dozens of violations that functional tests missed.
   Fix: data attributes plus CSSOM assignment after render, and classes for
   static accents. Never weaken the CSP to `unsafe-inline` for convenience.
3. **A sheet over the drawer must close the drawer too** when its action
   navigates (creating a folder). Otherwise the drawer keeps intercepting
   taps on the home screen. The smoke test found this by timing out on the
   hamburger button.
4. **Dex completeness is not implied by signing.** Manual `d8` builds must
   glob every compiled class recursively (including `$1`/`$2` inner and
   synthetic classes) and assert the dex class set matches, per the
   2026-12-16 Android crash lesson. Static checks (aapt2, apksigner,
   zipalign) do not prove the app launches.
5. **Hostile backups are a real attack surface.** Import must allowlist
   fields, drop unknown data (keys, addresses, URLs, data URLs, support or
   wallet data, lock envelopes), regenerate colliding ids on merge, and
   never touch the app lock or settings. Covered by unit tests with a
   deliberately malicious backup.
6. **Measure before adding Rust/WASM.** A like-for-like Rust search
   prototype was slower than the shipped JS once boundary-copy and
   lowercasing costs were included, and JS was already sub-frame at maximum
   library size. Deferring Rust kept the CSP strict and the APK small.
7. **Icon framing can be asserted, not eyeballed.** A strongly rounded
   frame inset ~9% fits entirely inside a circle launcher mask; the icon
   generator asserts transparency, safe-zone inset, zero near-white pixels,
   and zero mask cropping, and emits a contact sheet (circle/squircle/
   rounded masks, 192–24 px sizes, gold/red backgrounds) as evidence.
8. **No network permission is a feature.** A local notes app that cannot
   reach the network, combined with `connect-src 'none'`, is both a privacy
   guarantee and a smaller security surface than any in-app promise.

- Icon framing lesson (2026-12-16): legacy launcher icons that fill 84-95% of the canvas get their frame cropped by circle/squircle launcher masks, and a missing roundIcon leaves round launchers to guess. Fix: inset launcher artwork to 75% of the 192px canvas with transparent padding, ship ic_launcher_round, declare android:roundIcon, and verify with a mask/size contact sheet (circle/squircle/rounded, 96/64/48/32) before release. Maskable icons must also be inset, not identical to the unmasked icon.
9. **Render pages, not libraries.** Building 2000 note cards at once took
   ~17s in headless Chromium (24k DOM nodes) even though search itself was
   fast. Cap rendered cards (120, +240 per "Show more"), cache lowercase
   search haystacks per note, bound preview scans to the body head, and
   cap drawer tag lists. Search speed is meaningless if rendering freezes.
10. **A closed drawer is still in the tab order** unless it is `inert`:
    `aria-hidden` + off-screen transform leaves every menu button focusable
    behind the home screen. Modal layers (drawer/editor/sheet/lock) need
    inert backgrounds, a Tab trap, Escape handling, and focus restore —
    and re-rendering a control (checklist toggle, color dot) must refocus
    its replacement or keyboard focus drops to `<body>`.
11. **Prototype keys are hostile ids.** A folder id of `constructor` or
    `__proto__` in an imported backup corrupted a plain-object count map
    (the drawer printed the `Object` constructor). Use null-prototype maps
    or `Map` for anything keyed by imported ids. Related: single-line
    fields must strip newlines/bidi controls or a backup title injects
    headings into Markdown exports, and code spans must be parked behind
    placeholders or emphasis rules format inside them.
12. **Unconditional save-on-hide clobbers storage.** Saving on
    `visibilitychange` with a not-yet-loaded or damaged-boot empty state
    overwrote the stored library on reload. Flush only pending work
    (debounce timer or an actual editor change), preserve a damaged
    payload under a `.damaged` key instead of overwriting it, and make
    import/lock changes report failure when the save does not land
    (quota) instead of claiming success.
13. **Touch-target and contrast claims must be measured.** The guide
    claimed 44px targets while card menus, checklist toggles, color dots,
    filter chips, and the switch were 30–40px, faint text was 4.17:1 on
    panels, and danger-button text was 4.07:1. The heavy browser check now
    scans every visible control and computes contrast with translucent
    backgrounds composited. Reduced-motion CSS must also zero
    `animation-delay`, or staggered cards stay invisible, and JS close
    timers must honour the OS setting, not only the in-app toggle.
14. **Opening a note is not editing it.** Flushing the editor on close
    re-dated (and re-sorted) every note the user merely read. Compare
    fields and only touch `updatedAt` on a real change. Likewise enforce
    note/folder caps at creation time, not only on reload-normalize, or
    the newest note silently vanishes at the limit.
15. **Lock work factor ages.** PBKDF2-HMAC-SHA-256 at 210k iterations was
    below current OWASP guidance (600k); envelopes store their iteration
    count, so raising the default keeps old locks unlockable. Validate
    envelope shape (base64, lengths, iterations) before deriving, and
    normalize a tampered auto-lock value instead of locking the user out.

- **Back law (2026-12-17).** Root Back must ask Stay/Exit; internal Back is immediate unless unsaved data or a running operation would be lost, then Discard/Keep editing. The Android shell asks the page (`window.__arjBack()`) before any WebView history step, because history-first Back silently discarded dirty sheets in NoteForge. The page tracks form edits against their focus-time values (autosave/search/composer surfaces excluded per app) and exits only through the native `exitApp` bridge after the user chooses Exit; if the page cannot answer, the shell shows a native Stay/Exit dialog instead of finishing silently.
