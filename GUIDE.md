# NoteForge User Guide

**Current version:** 1.0.3 (2026-12-26) · **Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/noteforge/releases) (tag `v1.0.3`)

NoteForge is a fast, private notes app for Android by A.R.J. There is no
account and no sign-up: your notes are stored only on your phone.

## Start in one minute

1. Tap **+ Note** (or **+ New note** in the menu), write a title and your text.
   NoteForge saves automatically.
2. Tap **Add** in the Checklist section to add tickable items, or use the
   formatting bar for headings, bold, lists, and quotes.
3. Close the editor with the back arrow. An empty note is removed for you, so
   the home screen stays clean.

## Write and format

- The formatting bar inserts Markdown: **H** heading, **B** bold, **I**
  italic, **S** strikethrough, bulleted list, numbered list, checklist line,
  quote, and inline code.
- Tap **Preview** in the editor to see the formatted note; tap **Edit** to
  keep writing.
- Checklist items live under the text: add an item, tap its circle to tick
  it, tap **×** to remove it. Progress (for example "1/2") shows on the card.
- The word count and last-edited time stay visible in the editor.

## Organize with folders, tags, and colors

- Open the hamburger menu (☰) to switch between **All notes**, **Pinned**,
  **Archive**, and **Trash**, or to open a folder or tag. The drawer slides
  in smoothly; close it with **×**, by tapping outside it, or with the
  Android back button.
- Create folders with **+ Folder** in the menu. In the editor, choose the
  note's folder from the Folder menu. Deleting a folder keeps its notes in
  **Unfiled**. Manage folders later from Settings → Manage folders.
- Add tags in the editor, separated by commas (for example `work, ideas`).
  Tags appear on cards and in the menu, and search finds them.
- Give a note a color with the color dots in the editor: onyx, gold, vivid
  red, bronze, ruby, or ember. Pin important notes so they stay on top.

## Search, sort, and layout

- Search matches titles, text, tags, and checklist items. Type several words
  to narrow results; every word must match. A leading `#` searches tags
  only. Search uses the first 12 words and says so if you type more.
- Sort by last edited, date created, or title from the Sort menu. Pinned
  notes always come first. Very large libraries show the first notes with a
  **Show more notes** button, so the home screen stays fast.
- Switch between grid and list layout with the layout button (top right) or
  in Settings. Your choice is remembered.

## Archive and trash

- **Archive** sets a note aside without deleting it; restore it any time
  from Archive in the menu.
- **Trash** holds deleted notes for 30 days, then removes them permanently.
  Restore a note, delete it forever, or empty the whole trash from Settings.
- A note's **⋮** menu (on its card or in the editor) holds pin, duplicate,
  export, archive, restore, and delete actions.

## Backup, export, and import

- Settings → **Export backup (JSON)** saves every note and folder as one
  file you choose in the system save dialog.
- Settings → **Export all notes (Markdown)** saves a readable document.
  A single note can be exported as Markdown from its ⋮ menu.
- Settings → **Import backup** reads a NoteForge backup. Choose **Merge**
  (adds copies beside your current notes; recommended) or **Replace**
  (swaps in the backup). An imported file can never change your app lock,
  settings, or support options, and backups never contain your PIN or
  password. If part of a backup is over the limits, NoteForge tells you
  what will be skipped, shortened, or left Unfiled before you import,
  and an import that cannot be saved changes nothing. Trashed notes in
  a backup get a fresh 30 days in Trash after import. Backup files are
  limited to 16 million characters, for export and import alike (text in
  scripts such as Arabic takes more bytes on disk; NoteForge still reads
  its own backups back).
- Deleting the app deletes its notes. Export a backup first if you want to
  keep them.

## App lock

- Settings → **App lock** protects NoteForge with a PIN (4–8 digits) or a
  password (8+ characters).
- When app lock is on, stored notes are encrypted on the phone with AES-GCM;
  the key is derived from your PIN or password with PBKDF2-HMAC-SHA-256 and
  is never stored. NoteForge asks on launch and can auto-lock when hidden or
  after 1, 5, or 15 minutes. Use **Lock now** in the menu any time.
- A password is stronger than a short PIN if someone gets hold of the
  phone's stored data; choose a password for sensitive notes.
- There is no recovery if you forget the PIN or password; the only option is
  erasing the locked data from the lock screen. Export a backup first if you
  want a separate copy.
- Turning the lock off asks for the current PIN or password.

## Your data stays here

NoteForge has no account, no ads, no tracking, and no network permission.
Your notes never leave this phone unless you export a file yourself.
NoteForge is by A.R.J. A Pro tier is planned; no Pro checkout is configured
yet, nothing is sold in this version, and no payment details are collected.
To support A.R.J, tap the coffee icon — it opens the official donate page.

## Accessibility and comfort

- Turn on **Reduce motion** in Settings, or use your phone's reduced-motion
  accessibility setting, to calm animations.
- Text sizes stay readable, touch targets are at least 44 px, and the layout
  is tested at narrow widths so text never overflows its frame.
- English numerals and dates are forced even on devices set to other
  locales, so counts and dates always read the same way.

## Troubleshooting

- **A note is missing:** check Archive and Trash in the menu and clear the
  search box. Trash older than 30 days is removed permanently.
- **Import failed:** the file must be a NoteForge backup exported from
  Settings. Files over the backup size limit are refused.
- **The editor looks plain:** tap Preview to see formatting, and make sure
  Markdown marks like `**bold**` are paired.
- **Forgot the PIN or password:** locked notes cannot be recovered without
  it. Erase the locked data only if you accept losing those notes, then
  restore from a backup if you have one.
- **Animations feel busy:** enable Reduce motion in Settings.

## Platform notes

Android only. Minimum Android 7.0 (API 24); target Android 15 (API 35),
including predictive-back support: the back button closes the editor, drawer,
or dialog before it leaves the app.

## Back button

Pressing Android Back on the main screen asks **Stay** or **Exit** before NoteForge closes. Inside the app, Back closes the open panel or returns to the previous screen immediately. Notes autosave, so leaving the editor is immediate; folder, PIN/password and license sheets ask before discarding unsaved edits.
