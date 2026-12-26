/* NoteForge in-app guide. Copyright (c) A.R.J. All rights reserved. */
(function (root) {
  "use strict";
  root.NoteForgeGuide = [
    { title: "Download", body: ["Current version: 1.0.3 (2026-12-26)", "Official downloads: GitHub Releases: https://github.com/ARJ-CODEX/noteforge/releases (tag v1.0.3)", "Version 1.0.3 is a native Android release by A.R.J. Download NoteForge-1.0.3-android.apk from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.", "Verify before installing", "Download only from the official GitHub Releases page above. Verify the SHA-256 checksum of every downloaded asset against SHA256SUMS published with this release before installing; checksum verification does not replace code signing. No Pro checkout is configured in this release, and no payment is taken in the app. To support A.R.J, use the coffee icon in the app, which opens the official donate page: https://arj-donate.pages.dev. The free version is complete. See CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."] },
    { title: "Start in one minute", body: [
      "Tap + New note, write a title and your text. NoteForge saves automatically on this phone; there is no account and no sign-up.",
      "Tap the checklist button in the editor to add tickable items, or use the formatting bar for headings, bold, lists, and quotes.",
      "Close the editor with the back arrow. An empty note is removed for you, so the home screen stays clean." ] },
    { title: "Write and format", body: [
      "The formatting bar inserts Markdown: H for a heading, B for bold, I for italic, S for strikethrough, lists, numbered lists, quotes, inline code, and checklist lines.",
      "Tap Preview in the editor to see the formatted note exactly as it will read, then tap Edit to keep writing.",
      "Checklist items have their own section under the text: add an item, tap its circle to tick it, and tap × to remove it. Progress shows on the note card.",
      "The word count and last-edited time stay visible at the bottom of the editor." ] },
    { title: "Organize with folders, tags, and colors", body: [
      "Open the menu (☰) to switch between All notes, Pinned, Archive, and Trash, or to open a folder or tag.",
      "Create folders from the menu with + Folder. In the editor, choose the note's folder from the Folder menu; deleting a folder keeps its notes in Unfiled.",
      "Add tags in the editor, separated by commas, for example: work, ideas. Tags appear on cards and in the menu, and search finds them too.",
      "Give a note a color with the color dots in the editor: onyx, gold, vivid red, bronze, ruby, or ember. Pin important notes so they stay on top." ] },
    { title: "Search, sort, and layout", body: [
      "Search matches titles, text, tags, and checklist items. Type several words to narrow the results; every word must match. A leading # searches tags only, and search uses the first 12 words.",
      "Sort by last edited, date created, or title from the Sort menu on the home screen. Pinned notes always come first. Very large libraries show the first notes with a Show more notes button, so the home screen stays fast.",
      "Switch between grid and list layout with the layout button. Your choice is remembered on this phone." ] },
    { title: "Archive and trash", body: [
      "Archive sets a note aside without deleting it. Archived notes live under Archive in the menu and can be restored any time.",
      "Trash holds deleted notes for 30 days, then removes them permanently. Restore a note from Trash, delete it forever, or empty the whole trash from Settings.",
      "Open a note's ⋮ menu on its card for pin, archive, restore, export, and delete actions." ] },
    { title: "Backup, export, and import", body: [
      "Settings → Export backup saves every note and folder as one JSON file you choose. Export all as Markdown saves a readable document instead.",
      "Settings → Import backup reads a NoteForge backup. You choose Merge (adds copies beside your current notes) or Replace (swaps in the backup). Imported files can never change your app lock, settings, or support options. If part of a backup is over the limits, NoteForge tells you what will be skipped, shortened, or left Unfiled first, and an import that cannot be saved changes nothing. Backup files are limited to 16 million characters; Arabic and similar text takes more bytes on disk, and NoteForge still reads its own backups back.",
      "Export a single note as Markdown from its ⋮ menu. Backups never contain your PIN or password.",
      "Deleting the app deletes its notes. Export a backup first if you want to keep them." ] },
    { title: "App lock", body: [
      "Settings → App lock protects NoteForge with a PIN (4-8 digits) or a password (8+ characters).",
      "When app lock is on, stored notes are encrypted on the phone with AES-GCM; the key comes from your PIN or password and is never stored. NoteForge asks on launch and can auto-lock when hidden or after 1, 5, or 15 minutes. Use Lock now in the menu any time.",
      "A password is stronger than a short PIN if someone gets hold of the phone's stored data; choose a password for sensitive notes.",
      "There is no recovery if you forget the PIN or password; the only option is erasing the locked data. Export a backup first if you want a separate copy." ] },
    { title: "Your data stays here", body: [
      "NoteForge has no account, no ads, no tracking, and no network permission. Your notes never leave this phone unless you export a file yourself.",
      "NoteForge is by A.R.J. A Pro tier is planned; no Pro checkout is configured yet, nothing is sold inside this version, and no payment details are collected. To support A.R.J, tap the coffee icon — it opens the official donate page." ] },
    { title: "Troubleshooting", body: [
      "A note is missing: check Archive and Trash in the menu, and clear the search box. Notes in Trash older than 30 days are removed permanently.",
      "Import failed: the file must be a NoteForge backup exported from Settings. Very large files over the backup size limit are refused.",
      "The editor looks plain: tap Preview to see formatting, and make sure Markdown marks like **bold** are paired.",
      "Forgot the PIN or password: locked notes cannot be recovered without it. Erase the locked data from the lock screen only if you accept losing those notes, then restore from a backup if you have one.",
      "Animations feel busy: turn on Reduce motion in Settings, or enable your phone's reduced-motion accessibility setting." ] },
    { title: "Back button", body: [
      "Pressing Android Back on the main screen asks Stay or Exit before NoteForge closes.",
      "Inside the app, Back closes the open panel or returns to the previous screen immediately. Notes autosave, so leaving the editor is immediate; folder, PIN/password and license sheets ask before discarding unsaved edits." ] }
  ];
})(typeof self !== "undefined" ? self : this);
