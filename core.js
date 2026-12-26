/* NoteForge core logic. Copyright (c) A.R.J. All rights reserved.
   Local-first notes: no account, no network, no tracking. Pure functions
   shared by the Android WebView UI and the Node test suite. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.NoteForgeCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const VERSION = 1;
  /* One shared backup cap for export AND import, byte-consistent: the
     cap is 16M characters on both sides (export saveTextFile, import
     parseImport, Android shell), and the import file-size precheck uses
     MAX_BACKUP_BYTES, the largest UTF-8 byte count 16M characters can
     produce (3 bytes per BMP character; a surrogate pair is 4 bytes per
     2 characters). Arabic/Persian text is 2 bytes per character, so a
     backup NoteForge exports can be up to ~32 MB on disk and must still
     import: comparing file.size (bytes) against the character cap made
     such backups unrestorable. An export NoteForge writes is therefore
     always a backup it can read back. The Android shell enforces the
     same character cap and writes in chunks, so a maximum-size export
     never needs a second whole-file byte copy. Anything larger is
     refused honestly, never truncated. */
  const MAX_BACKUP_CHARS = 16000000;
  const MAX_BACKUP_BYTES = MAX_BACKUP_CHARS * 3;
  /* UTF-8 byte length of a string (lone surrogates count as the 3-byte
     replacement character a UTF-8 encoder would emit). */
  function utf8ByteLength(text) {
    if (typeof text !== "string") return 0;
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff &&
               i + 1 < text.length &&
               text.charCodeAt(i + 1) >= 0xdc00 &&
               text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }
  /* Auto-lock decision for a return to the foreground: timers may be
     suspended while the app is hidden, so elapsed hidden time decides,
     not whether the timer fired. minutes 0 = lock when hidden (handled
     at hide time), -1 = only on launch. */
  function autoLockDue(hiddenAt, minutes, now) {
    if (!hiddenAt || !(minutes > 0)) return false;
    return (now == null ? Date.now() : now) - hiddenAt >= minutes * 60000;
  }
  /* Persisted-size ceiling checked before every save. WebView
     localStorage quotas vary (roughly 5-10 MB), so this guard only stops
     unbounded growth toward the 5000 x 200000-char theoretical maximum;
     the quota error itself is still caught and reported honestly, and
     import rolls back when a save fails. Moving the library to
     IndexedDB is the real fix for very large libraries (not done here). */
  const MAX_PERSISTED_CHARS = 9000000;
  const LIMITS = Object.freeze({
    notes: 5000, folders: 200, folderName: 60, title: 200, body: 200000,
    checklistItems: 500, checklistText: 500, tagsPerNote: 20, tag: 40,
    importBytes: MAX_BACKUP_BYTES, maxBackupChars: MAX_BACKUP_CHARS,
    maxBackupBytes: MAX_BACKUP_BYTES,
    persistedChars: MAX_PERSISTED_CHARS, trashDays: 30
  });
  /* True when a serialized payload is small enough to attempt storing. */
  function persistedSizeOk(text) {
    return typeof text === "string" && text.length <= MAX_PERSISTED_CHARS;
  }
  /* Classify a storage write failure so the UI can say "storage full"
     instead of a generic failure. Quota errors differ by engine. */
  function classifyStorageError(e) {
    const name = String((e && e.name) || "");
    const code = e && e.code;
    const msg = String((e && e.message) || e || "");
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" ||
        code === 22 || code === 1014 || /quota/i.test(msg)) return "quota";
    return "failed";
  }
  /* Note colors stay inside the FORGE family: glossy black, gold, vivid red
     and their deep shades. Ids are whitelisted; imports cannot inject CSS. */
  const COLORS = Object.freeze([
    { id: "onyx", label: "Onyx black" },
    { id: "gold", label: "Glossy gold" },
    { id: "crimson", label: "Vivid red" },
    { id: "bronze", label: "Bronze" },
    { id: "ruby", label: "Deep ruby" },
    { id: "ember", label: "Ember" }
  ]);
  const COLOR_IDS = COLORS.map((c) => c.id);
  const SORTS = Object.freeze(["updated", "created", "title"]);
  const VIEWS = Object.freeze(["all", "pinned", "archive", "trash"]);
  /* Pro architecture only; sponsorUrl is the official donate page. No checkout
     or license server is
     configured; nothing here may be filled in by an imported backup. */
  const SUPPORT_CONFIG = Object.freeze({ checkoutUrl: "", sponsorUrl: "https://arj-donate.pages.dev",
    crypto: Object.freeze({ enabled: false, provider: "", wallets: Object.freeze([]) }) });
  const FEATURES = Object.freeze([
    { id: "notes", tier: "free", label: "Notes, checklists, and Markdown formatting" },
    { id: "organize", tier: "free", label: "Folders, tags, pinning, colors, archive, and trash" },
    { id: "search", tier: "free", label: "Instant full-text search" },
    { id: "lock", tier: "free", label: "PIN or password app lock with encrypted on-device storage" },
    { id: "backup", tier: "free", label: "Backup export and import, Markdown export" },
    { id: "pro", tier: "pro", label: "NoteForge Pro (planned; not sold yet)" }
  ]);
  function canUse(featureId) {
    const f = FEATURES.find((x) => x.id === featureId);
    return !!f && f.tier === "free";
  }
  /* Format check only; activation needs a future A.R.J license service. */
  function licenseKeyFormatOk(key) {
    return typeof key === "string" &&
      /^NF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key.trim().toUpperCase());
  }

  /* Slice without leaving a lone high surrogate at the cut. */
  const str = (v, max) => {
    if (typeof v !== "string") return "";
    let out = v.slice(0, max);
    if (out.length && out.charCodeAt(out.length - 1) >= 0xd800 &&
        out.charCodeAt(out.length - 1) <= 0xdbff) out = out.slice(0, -1);
    return out;
  };
  /* Single-line fields (title, folder, checklist): no newlines, control
     characters, or bidi overrides from a hostile backup. Body text keeps
     its lines but loses bidi/control characters the same way. */
  const BIDI_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  const singleLine = (v, max) =>
    str(v, max).replace(/[\r\n]+/g, " ").replace(BIDI_CONTROLS, "");
  const bodyText = (v, max) => str(v, max).replace(BIDI_CONTROLS, "");
  const bool = (v) => v === true;
  let counter = 0;
  function uid(prefix) {
    counter = (counter + 1) % 1000000;
    return (prefix || "id") + "_" + Date.now().toString(36) + "_" + counter.toString(36) +
      Math.floor(Math.random() * 0xffffff).toString(36);
  }
  const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
  const safeId = (v, prefix) => (typeof v === "string" && SAFE_ID.test(v) ? v : uid(prefix));
  /* English numerals even on Persian/Arabic-locale devices. */
  function normalizeDigits(text) {
    return String(text == null ? "" : text)
      .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
      .replace(/٫/g, ".").replace(/٬/g, ",");
  }
  function formatDate(ts) {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(d);
  }
  function formatTime(ts) {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(d);
  }
  const clampTs = (v, fallback) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(n, Date.now() + 86400000);
  };

  /* ---------- Normalization (hostile-input safe) ----------
     Only known fields survive. Unknown fields — keys, addresses, URLs,
     data: URLs, support/wallet/license data, lock envelopes — are dropped. */
  function normalizeTag(raw) {
    return str(raw, LIMITS.tag).trim().replace(/^#+/, "").replace(/\s+/g, "-")
      .replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, LIMITS.tag);
  }
  function normalizeTags(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set(); const out = [];
    for (const t of raw.slice(0, 500)) { /* bounded scan of hostile arrays */
      const tag = normalizeTag(t);
      const key = tag.toLowerCase();
      if (tag && !seen.has(key)) { seen.add(key); out.push(tag); }
      if (out.length >= LIMITS.tagsPerNote) break;
    }
    return out;
  }
  function normalizeChecklist(raw, seenIds) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw.slice(0, LIMITS.checklistItems)) {
      if (!item || typeof item !== "object") continue;
      let id = safeId(item.id, "item");
      if (seenIds) { while (seenIds.has(id)) id = uid("item"); seenIds.add(id); }
      out.push({ id, text: singleLine(item.text, LIMITS.checklistText), done: bool(item.done) });
    }
    return out;
  }
  function normalizeFolder(raw) {
    if (!raw || typeof raw !== "object") return null;
    const name = singleLine(raw.name, LIMITS.folderName).trim();
    if (!name) return null;
    return { id: safeId(raw.id, "folder"), name,
      color: COLOR_IDS.includes(raw.color) ? raw.color : "gold",
      createdAt: clampTs(raw.createdAt, Date.now()) };
  }
  function normalizeNote(raw, folderIds, seenIds) {
    if (!raw || typeof raw !== "object") return null;
    let id = safeId(raw.id, "note");
    if (seenIds) { while (seenIds.has(id)) id = uid("note"); seenIds.add(id); }
    const now = Date.now();
    const createdAt = clampTs(raw.createdAt, now);
    const trashed = bool(raw.trashed);
    return {
      id,
      title: singleLine(raw.title, LIMITS.title),
      body: bodyText(raw.body, LIMITS.body),
      checklist: normalizeChecklist(raw.checklist, new Set()),
      color: COLOR_IDS.includes(raw.color) ? raw.color : "onyx",
      folderId: (typeof raw.folderId === "string" && folderIds && folderIds.has(raw.folderId))
        ? raw.folderId : "",
      tags: normalizeTags(raw.tags),
      /* Pinned/archived survive a trip through trash: restoring a note
         must bring back the state it had when it was deleted. Views
         already exclude trashed notes, so keeping the flags is safe. */
      pinned: bool(raw.pinned),
      archived: bool(raw.archived),
      trashed,
      trashedAt: trashed ? clampTs(raw.trashedAt, now) : 0,
      createdAt,
      updatedAt: Math.max(createdAt, clampTs(raw.updatedAt, createdAt))
    };
  }
  function normalizeSettings(raw) {
    const s = (raw && typeof raw === "object") ? raw : {};
    return {
      sort: SORTS.includes(s.sort) ? s.sort : "updated",
      layout: s.layout === "list" ? "list" : "grid",
      reduceMotion: bool(s.reduceMotion)
    };
  }
  function normalizeState(raw) {
    const src = (raw && typeof raw === "object") ? raw : {};
    const folders = []; const folderIds = new Set();
    if (Array.isArray(src.folders)) {
      for (const f of src.folders.slice(0, LIMITS.folders)) {
        const folder = normalizeFolder(f);
        if (!folder) continue;
        while (folderIds.has(folder.id)) folder.id = uid("folder");
        folderIds.add(folder.id); folders.push(folder);
      }
    }
    const notes = []; const noteIds = new Set();
    if (Array.isArray(src.notes)) {
      for (const n of src.notes.slice(0, LIMITS.notes)) {
        const note = normalizeNote(n, folderIds, noteIds);
        if (note) notes.push(note);
      }
    }
    return { version: VERSION, notes, folders, settings: normalizeSettings(src.settings) };
  }
  function defaultState() {
    return { version: VERSION, notes: [], folders: [], settings: normalizeSettings(null) };
  }
  function newNote(partial) {
    const now = Date.now();
    return normalizeNote(Object.assign({ id: uid("note"), title: "", body: "",
      checklist: [], color: "onyx", folderId: "", tags: [], pinned: false,
      archived: false, trashed: false, createdAt: now, updatedAt: now }, partial || {}),
      new Set(partial && partial.folderId ? [partial.folderId] : []), null);
  }
  function newFolder(name, color) {
    return normalizeFolder({ id: uid("folder"), name, color, createdAt: Date.now() });
  }
  /* A note the user tagged, coloured, or filed is not empty even with no
     text: closing the editor must not silently delete that intent. */
  const isEmptyNote = (n) => !!n && !n.title.trim() && !n.body.trim() &&
    !n.checklist.some((i) => i.text.trim()) &&
    !(n.tags && n.tags.length) && !n.folderId &&
    (!n.color || n.color === "onyx");

  /* ---------- Filtering, sorting, search ---------- */
  function visibleNotes(state, view, folderId, tag) {
    let list = state.notes.filter((n) => {
      if (view === "trash") return n.trashed;
      if (n.trashed) return false;
      if (view === "archive") return n.archived;
      if (n.archived) return false;
      if (view === "pinned") return n.pinned;
      return true;
    });
    if (folderId) list = list.filter((n) => n.folderId === folderId);
    if (tag) list = list.filter((n) =>
      n.tags.some((t) => t.toLowerCase() === String(tag).toLowerCase()));
    return sortNotes(list, state.settings.sort);
  }
  function sortNotes(list, sort) {
    const by = {
      updated: (a, b) => b.updatedAt - a.updatedAt,
      created: (a, b) => b.createdAt - a.createdAt,
      title: (a, b) => (a.title || "Untitled").localeCompare(b.title || "Untitled", "en-US")
    }[SORTS.includes(sort) ? sort : "updated"];
    return list.slice().sort((a, b) =>
      (Number(b.pinned) - Number(a.pinned)) || by(a, b));
  }
  const MAX_SEARCH_TOKENS = 12;
  /* A leading # scopes a token to tags only (guide promise); plain tokens
     search title, tags, checklist, and body. Tokens past the cap are
     reported via `truncated` so the UI can say so instead of silently
     ignoring part of the query. */
  function parseSearchQuery(query) {
    const raw = normalizeDigits(String(query || "").slice(0, 1000)).toLowerCase()
      .split(/\s+/).filter(Boolean);
    const tokens = [];
    for (const part of raw) {
      const tag = part.startsWith("#");
      const text = (tag ? part.slice(1) : part).slice(0, 200);
      if (text) tokens.push({ text, tag });
    }
    return { tokens: tokens.slice(0, MAX_SEARCH_TOKENS),
      total: tokens.length, truncated: tokens.length > MAX_SEARCH_TOKENS,
      maxTokens: MAX_SEARCH_TOKENS };
  }
  function searchTokens(query) {
    return parseSearchQuery(query).tokens.map((t) => t.text);
  }
  /* Lowercase title/body are the expensive part of search at 5000 notes;
     cache them per note object, validated by string identity, so repeated
     keystrokes do not re-lowercase the whole library. */
  const searchCache = new WeakMap();
  function haystack(n) {
    let hit = searchCache.get(n);
    if (!hit || hit.title !== n.title || hit.body !== n.body ||
        hit.tags.length !== n.tags.length ||
        hit.tags.some((t, i) => t !== n.tags[i]) ||
        hit.checkTexts.length !== n.checklist.length ||
        hit.checkTexts.some((t, i) => t !== n.checklist[i].text)) {
      const checkTexts = n.checklist.map((i) => i.text);
      hit = { title: n.title, body: n.body, tags: n.tags.slice(), checkTexts,
        titleLower: n.title.toLowerCase(), bodyLower: n.body.toLowerCase(),
        tagsLower: n.tags.join(" ").toLowerCase(),
        checksLower: checkTexts.join("\n").toLowerCase() };
      searchCache.set(n, hit);
    }
    return hit;
  }
  /* Ranked AND search over title, tags, body, and checklist text. */
  function searchNotes(notes, query) {
    const tokens = parseSearchQuery(query).tokens;
    if (!tokens.length) return notes.slice();
    const scored = [];
    for (const n of notes) {
      const cached = haystack(n);
      const title = cached.titleLower;
      const tags = cached.tagsLower;
      const body = cached.bodyLower;
      const checks = cached.checksLower;
      let score = 0; let ok = true;
      for (const t of tokens) {
        if (t.tag) {
          /* #tag matches tags only, never title/body/checklist text. */
          if (n.tags.some((x) => { const xl = x.toLowerCase();
            return xl === t.text || xl.startsWith(t.text); })) score += 6;
          else { ok = false; break; }
        }
        else if (title.includes(t.text)) score += title.startsWith(t.text) ? 12 : 8;
        else if (tags.includes(t.text)) score += 6;
        else if (checks.includes(t.text)) score += 3;
        else if (body.includes(t.text)) score += 2;
        else { ok = false; break; }
      }
      if (ok) scored.push({ n, score: score + (n.pinned ? 1 : 0) });
    }
    return scored.sort((a, b) => b.score - a.score || b.n.updatedAt - a.n.updatedAt)
      .map((x) => x.n);
  }
  function allTags(state) {
    const counts = new Map();
    for (const n of state.notes) {
      if (n.trashed) continue;
      for (const t of n.tags) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "en-US"));
  }
  function folderCounts(state) {
    /* Null-prototype map: a folder id like "constructor" or "__proto__"
       from a hostile backup must count, not corrupt the lookup. */
    const counts = Object.create(null);
    for (const n of state.notes) {
      if (n.trashed || n.archived) continue;
      counts[n.folderId || ""] = (counts[n.folderId || ""] || 0) + 1;
    }
    return counts;
  }
  /* Permanently drop trash older than the retention window. */
  function purgeTrash(state, now) {
    const cutoff = (now || Date.now()) - LIMITS.trashDays * 86400000;
    const before = state.notes.length;
    state.notes = state.notes.filter((n) => !(n.trashed && n.trashedAt < cutoff));
    return before - state.notes.length;
  }
  function checklistProgress(note) {
    const total = note.checklist.length;
    const done = note.checklist.filter((i) => i.done).length;
    return { done, total, ratio: total ? done / total : 0 };
  }
  function wordCount(note) {
    const text = (note.title + " " + note.body + " " +
      note.checklist.map((i) => i.text).join(" ")).trim();
    return text ? text.split(/\s+/).length : 0;
  }
  function previewText(note, max) {
    /* Only the head of a long body can appear in a card preview; scan a
       bounded prefix first and fall back only if it yields too little. */
    const head = note.body.length > 4000 ? note.body.slice(0, 4000) : note.body;
    let plain = head
      .replace(/^#{1,6}\s+/gm, "").replace(/[*_`>]/g, "")
      .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, "").replace(/^\s*[-*]\s+/gm, "")
      .replace(/\s+/g, " ").trim();
    if (plain.length < (max || 180) && head.length < note.body.length) {
      plain = note.body
        .replace(/^#{1,6}\s+/gm, "").replace(/[*_`>]/g, "")
        .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, "").replace(/^\s*[-*]\s+/gm, "")
        .replace(/\s+/g, " ").trim();
    }
    const checks = note.checklist.filter((i) => i.text.trim())
      .map((i) => (i.done ? "✓ " : "○ ") + i.text.trim()).join("  ");
    const text = [plain, checks].filter(Boolean).join("  ");
    const limit = max || 180;
    return text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
  }

  /* ---------- Safe Markdown rendering (escape first, then format) ---------- */
  const escapeHtml = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  function inlineMarkdown(escaped) {
    /* Code spans are literal: park them behind placeholders so emphasis
       rules cannot format inside them, then restore. */
    const codes = [];
    let marker = "\uE000";
    while (escaped.includes(marker)) marker += "\uE000";
    const parked = escaped.replace(/`([^`]+)`/g, (m, code) => {
      codes.push(code);
      return marker + (codes.length - 1) + "\uE001";
    });
    return parked
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>")
      .replace(new RegExp(marker + "(\\d+)\\uE001", "g"),
        (m, i) => "<code>" + codes[Number(i)] + "</code>");
  }
  function renderMarkdown(text) {
    const lines = String(text || "").split(/\r?\n/);
    const out = []; let list = null; let inCode = false; const code = [];
    const closeList = () => { if (list) { out.push(list === "ul" ? "</ul>" : "</ol>"); list = null; } };
    for (const raw of lines) {
      if (/^\s*```/.test(raw)) {
        if (inCode) { out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
          code.length = 0; inCode = false; }
        else { closeList(); inCode = true; }
        continue;
      }
      if (inCode) { code.push(raw); continue; }
      const line = raw.trimEnd();
      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      const check = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
      const bullet = line.match(/^\s*[-*]\s+(.*)$/);
      const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      const quote = line.match(/^>\s?(.*)$/);
      if (heading) { closeList(); const lvl = heading[1].length + 2;
        out.push("<h" + lvl + ">" + inlineMarkdown(escapeHtml(heading[2])) + "</h" + lvl + ">"); }
      else if (check) { closeList();
        out.push('<p class="md-check' + (check[1].toLowerCase() === "x" ? " done" : "") +
          '"><span aria-hidden="true">' + (check[1].toLowerCase() === "x" ? "✓" : "○") +
          "</span> " + inlineMarkdown(escapeHtml(check[2])) + "</p>"); }
      else if (bullet) { if (list !== "ul") { closeList(); list = "ul"; out.push("<ul>"); }
        out.push("<li>" + inlineMarkdown(escapeHtml(bullet[1])) + "</li>"); }
      else if (numbered) { if (list !== "ol") { closeList(); list = "ol"; out.push("<ol>"); }
        out.push("<li>" + inlineMarkdown(escapeHtml(numbered[1])) + "</li>"); }
      else if (quote) { closeList();
        out.push("<blockquote>" + inlineMarkdown(escapeHtml(quote[1])) + "</blockquote>"); }
      else if (!line.trim()) closeList();
      else { closeList(); out.push("<p>" + inlineMarkdown(escapeHtml(line)) + "</p>"); }
    }
    if (inCode) out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
    closeList();
    return out.join("");
  }
  /* Toolbar formatting applied to a textarea selection. Pure and testable. */
  function applyFormat(text, start, end, kind) {
    const value = String(text || "");
    const s = Math.max(0, Math.min(Number.isFinite(start) ? start : 0, value.length));
    const e = Math.max(s, Math.min(Number.isFinite(end) ? end : s, value.length));
    const selected = value.slice(s, e) || "text";
    const wrap = (a, b) => ({ text: value.slice(0, s) + a + selected + b + value.slice(e),
      start: s + a.length, end: s + a.length + selected.length });
    const linePrefix = (prefix) => {
      const lineStart = value.lastIndexOf("\n", s - 1) + 1;
      const block = value.slice(lineStart, e) || "text";
      const replaced = block.split("\n").map((l, i) =>
        (kind === "numbered" ? (i + 1) + ". " : prefix) + l.replace(/^(#{1,3}\s+|[-*]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?)/, "")).join("\n");
      return { text: value.slice(0, lineStart) + replaced + value.slice(e),
        start: lineStart, end: lineStart + replaced.length };
    };
    switch (kind) {
      case "bold": return wrap("**", "**");
      case "italic": return wrap("*", "*");
      case "strike": return wrap("~~", "~~");
      case "code": return wrap("`", "`");
      case "heading": return linePrefix("## ");
      case "bullet": return linePrefix("- ");
      case "check": return linePrefix("- [ ] ");
      case "numbered": return linePrefix("");
      case "quote": return linePrefix("> ");
      default: return { text: value, start: s, end: e };
    }
  }

  /* ---------- App lock + encrypted storage (WebCrypto) ----------
     PIN/password derives an AES-GCM key with PBKDF2-HMAC-SHA-256. Only a
     random salt, iteration count, and ciphertext are stored; the secret
     itself is never stored. Wrong secret => GCM authentication failure. */
  const LOCK_ITERATIONS = 600000; /* current OWASP PBKDF2-HMAC-SHA-256 guidance */
  const subtle = () => {
    const c = (typeof crypto !== "undefined" && crypto) ||
      (typeof globalThis !== "undefined" && globalThis.crypto);
    if (!c || !c.subtle) throw new Error("Secure storage is not available on this device.");
    return c;
  };
  const b64encode = (bytes) => {
    let bin = ""; const arr = new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i += 0x8000)
      bin += String.fromCharCode(...arr.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const b64decode = (text) => {
    const bin = atob(String(text || ""));
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  };
  function validateLockSecret(secret, kind) {
    const value = normalizeDigits(String(secret || ""));
    if (kind === "pin") {
      if (!/^\d{4,8}$/.test(value)) return { ok: false, error: "Use a PIN of 4 to 8 digits." };
      if (/^(\d)\1+$/.test(value) || value === "1234" || value === "123456")
        return { ok: false, error: "That PIN is too easy to guess. Choose another." };
      return { ok: true, value };
    }
    if (value.length < 8 || value.length > 128)
      return { ok: false, error: "Use a password of at least 8 characters." };
    return { ok: true, value };
  }
  async function deriveLockKey(secret, saltBytes, iterations) {
    const c = subtle();
    const material = await c.subtle.importKey("raw",
      new TextEncoder().encode(String(secret)), "PBKDF2", false, ["deriveKey"]);
    return c.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt: saltBytes,
        iterations: Math.min(1000000, Math.max(100000, iterations || LOCK_ITERATIONS)) },
      material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function encryptWithKey(key, plaintext) {
    const c = subtle();
    const iv = c.getRandomValues(new Uint8Array(12));
    const data = await c.subtle.encrypt({ name: "AES-GCM", iv }, key,
      new TextEncoder().encode(String(plaintext)));
    return { iv: b64encode(iv), data: b64encode(data) };
  }
  async function createLockEnvelope(secret, kind, plaintext, autoLockMinutes) {
    const c = subtle();
    const salt = c.getRandomValues(new Uint8Array(16));
    const key = await deriveLockKey(secret, salt, LOCK_ITERATIONS);
    const envelope = await encryptWithKey(key, plaintext);
    return { envelope: { app: "NoteForge", lockVersion: 1, kind: kind === "pin" ? "pin" : "password",
        kdf: "PBKDF2-HMAC-SHA-256", iterations: LOCK_ITERATIONS,
        salt: b64encode(salt), iv: envelope.iv, data: envelope.data,
        autoLockMinutes: [0, 1, 5, 15, -1].includes(autoLockMinutes) ? autoLockMinutes : 5 },
      key, salt };
  }
  const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
  function isLockEnvelope(raw) {
    return !!(raw && typeof raw === "object" && raw.app === "NoteForge" &&
      raw.lockVersion === 1 && ["pin", "password"].includes(raw.kind) &&
      typeof raw.salt === "string" && raw.salt.length >= 16 &&
      raw.salt.length <= 64 && B64.test(raw.salt) &&
      typeof raw.iv === "string" && raw.iv.length >= 12 &&
      raw.iv.length <= 32 && B64.test(raw.iv) &&
      typeof raw.data === "string" && raw.data.length >= 16 &&
      raw.data.length <= MAX_BACKUP_CHARS && B64.test(raw.data) &&
      (raw.iterations === undefined ||
        (Number.isFinite(raw.iterations) && raw.iterations >= 100000 &&
         raw.iterations <= 1000000)));
  }
  /* Stored envelope with a tampered auto-lock value falls back to 5 minutes
     instead of locking the user out or never locking. */
  function normalizeLockEnvelope(raw) {
    if (!isLockEnvelope(raw)) return null;
    return Object.assign({}, raw, {
      autoLockMinutes: [0, 1, 5, 15, -1].includes(raw.autoLockMinutes)
        ? raw.autoLockMinutes : 5,
      iterations: raw.iterations || LOCK_ITERATIONS
    });
  }
  async function unlockEnvelope(envelope, secret) {
    if (!isLockEnvelope(envelope)) throw new Error("Lock data is damaged.");
    const value = normalizeDigits(String(secret || "")).slice(0, 128);
    let key;
    try {
      key = await deriveLockKey(value, b64decode(envelope.salt), envelope.iterations);
      const plain = await subtle().subtle.decrypt(
        { name: "AES-GCM", iv: b64decode(envelope.iv) }, key, b64decode(envelope.data));
      return { key, plaintext: new TextDecoder().decode(plain) };
    } catch (e) {
      throw new Error("Incorrect " + (envelope.kind === "pin" ? "PIN" : "password") + ". Try again.");
    }
  }

  /* ---------- Export / import ----------
     Backups contain notes and folders only: never lock data, secrets,
     support/checkout/wallet data, or settings that could redirect anything.
     Import re-validates every field and drops everything unknown. */
  function exportState(state) {
    const s = normalizeState(state);
    return JSON.stringify({ app: "NoteForge", version: VERSION,
      exportedAt: new Date().toISOString(), folders: s.folders, notes: s.notes }, null, 2);
  }
  function parseImport(text) {
    if (typeof text !== "string" || text.length > MAX_BACKUP_CHARS)
      return { ok: false, error: "That backup file is too large." };
    let json;
    try { json = JSON.parse(text); } catch { return { ok: false, error: "That file is not a valid NoteForge backup." }; }
    if (!json || typeof json !== "object" || Array.isArray(json) ||
        json.app !== "NoteForge" || !Array.isArray(json.notes) ||
        (json.folders !== undefined && !Array.isArray(json.folders)))
      return { ok: false, error: "That file is not a NoteForge backup." };
    if (json.version !== undefined && json.version !== VERSION)
      return { ok: false,
        error: "That backup was made by a different NoteForge version." };
    /* Settings, lock, support, and any other top-level fields are ignored. */
    const state = normalizeState({ notes: json.notes, folders: json.folders });
    /* Imported trash gets a fresh retention clock: an old backup must
       not have its trashed notes purged the moment it is restored. */
    const now = Date.now();
    for (const n of state.notes) if (n.trashed) n.trashedAt = now;
    /* Count everything normalization dropped, truncated, or unfiled so
       the import UI can report it instead of silently losing data. */
    const rawFolders = Array.isArray(json.folders) ? json.folders : [];
    const keptFolderIds = new Set(rawFolders.slice(0, LIMITS.folders)
      .filter((f) => f && typeof f === "object" &&
        typeof f.name === "string" && f.name.trim() &&
        typeof f.id === "string" && SAFE_ID.test(f.id)).map((f) => f.id));
    let truncatedNotes = 0, unfiledNotes = 0;
    for (const raw of json.notes.slice(0, LIMITS.notes)) {
      if (!raw || typeof raw !== "object") continue;
      if ((typeof raw.title === "string" && raw.title.length > LIMITS.title) ||
          (typeof raw.body === "string" && raw.body.length > LIMITS.body) ||
          (Array.isArray(raw.checklist) &&
            raw.checklist.length > LIMITS.checklistItems) ||
          (Array.isArray(raw.tags) && raw.tags.length > LIMITS.tagsPerNote))
        truncatedNotes++;
      if (typeof raw.folderId === "string" && raw.folderId &&
          !keptFolderIds.has(raw.folderId)) unfiledNotes++;
    }
    return { ok: true, state,
      summary: { notes: state.notes.length, folders: state.folders.length,
        checklistItems: state.notes.reduce((n, x) => n + x.checklist.length, 0),
        droppedNotes: json.notes.length - state.notes.length,
        droppedFolders: rawFolders.length - state.folders.length,
        truncatedNotes, unfiledNotes } };
  }
  /* Merge imported notes/folders with fresh ids so nothing on this phone is
     overwritten or redirected by ids chosen in the backup file. */
  function mergeImport(current, imported) {
    const state = normalizeState(current);
    const folderMap = new Map();
    let droppedFolders = 0, reusedFolders = 0;
    for (const f of imported.folders) {
      const existing = state.folders.find((x) =>
        x.name.toLowerCase() === f.name.toLowerCase());
      if (existing) { folderMap.set(f.id, existing.id); reusedFolders++; continue; }
      if (state.folders.length >= LIMITS.folders) {
        folderMap.set(f.id, ""); droppedFolders++; continue;
      }
      const copy = Object.assign({}, f, { id: uid("folder") });
      state.folders.push(copy); folderMap.set(f.id, copy.id);
    }
    let added = 0, unfiledNotes = 0;
    const now = Date.now();
    for (const n of imported.notes) {
      if (state.notes.length >= LIMITS.notes) break;
      const folderId = folderMap.get(n.folderId) || "";
      if (n.folderId && !folderId) unfiledNotes++;
      state.notes.push(Object.assign({}, n, { id: uid("note"), folderId,
        /* Fresh trash clock on import, same as replace (see parseImport). */
        trashedAt: n.trashed ? now : 0,
        checklist: n.checklist.map((i) => Object.assign({}, i, { id: uid("item") })) }));
      added++;
    }
    return { state: normalizeState(state), added,
      droppedNotes: imported.notes.length - added,
      droppedFolders, reusedFolders, unfiledNotes };
  }
  function noteToMarkdown(note, folderName) {
    const lines = ["# " + (singleLine(note.title, LIMITS.title).trim() || "Untitled note"), "",
      "Exported from NoteForge by A.R.J · " + formatDate(note.updatedAt) +
      (folderName ? " · Folder: " + singleLine(folderName, LIMITS.folderName) : "") +
      (note.tags.length ? " · Tags: " + note.tags.map((t) => "#" + t).join(" ") : ""), ""];
    if (note.body.trim()) lines.push(note.body.trim(), "");
    if (note.checklist.length) {
      lines.push("## Checklist", "");
      for (const i of note.checklist)
        lines.push("- [" + (i.done ? "x" : " ") + "] " +
          singleLine(i.text, LIMITS.checklistText));
      lines.push("");
    }
    return lines.join("\n");
  }
  function allNotesMarkdown(state) {
    const names = new Map(state.folders.map((f) => [f.id, f.name]));
    const notes = sortNotes(state.notes.filter((n) => !n.trashed), "updated");
    return "# NoteForge notes\n\nExported from NoteForge by A.R.J · " +
      formatDate(Date.now()) + " · " + notes.length + " notes\n\n---\n\n" +
      notes.map((n) => noteToMarkdown(n, names.get(n.folderId) || "")).join("\n---\n\n");
  }


  /* Save a text file through the real platform path and report what
     actually happened. Android WebView has no blob-download handling, so
     a[download] there silently saves nothing: never use it when a native
     shell is present without a save bridge, and never toast success
     before the native save/share/download really completed.
     Result: {ok, cancelled, busy, unconfirmed, reason}. */
  let nativeSavePending = null;
  let nativeSaveSeq = 0;
  let capacitorSaveBusy = false;
  let capacitorExportSeq = 0;
  function saveTextFile(env, name, mime, text) {
    env = env || {};
    const win = env.window || {};
    if (typeof text !== "string") return Promise.resolve({ ok: false, reason: "failed" });
    /* Shared backup cap on every path (native, Capacitor, browser):
       never write a file NoteForge itself would refuse to import. */
    if (text.length > MAX_BACKUP_CHARS)
      return Promise.resolve({ ok: false, reason: "too-large" });
    let bridge = null, bridgeKind = null;
    if (win.ArjoNativeSave && typeof win.ArjoNativeSave.saveText === "function") { bridge = win.ArjoNativeSave; bridgeKind = "saveText"; }
    else if (win.NoteForgeNative && typeof win.NoteForgeNative.saveText === "function") { bridge = win.NoteForgeNative; bridgeKind = "saveText"; }

    if (bridge) {
      if (nativeSavePending || capacitorSaveBusy) return Promise.resolve({ ok: false, busy: true, reason: "busy" });
      return new Promise((resolve) => {
        /* Identity-checked settle: a late callback from an earlier save
           must never settle a later save as saved. A generous timeout
           keeps a lost native callback from wedging every later export
           as "busy" forever; the picker may legitimately stay open. */
        let timer = null;
        /* Per-save token echoed by the Android shell: after a timeout a
           late native callback carries the old token and must never
           settle a later save. Settling also nulls the global handler
           (when it is still this save's), so a late callback with no
           later save running is a no-op in the shell. */
        const token = "nf" + (++nativeSaveSeq).toString(36) + "-" +
          Date.now().toString(36);
        const settle = (result) => {
          if (nativeSavePending !== settle) return;
          nativeSavePending = null;
          if (win.__noteforgeSaved === handler) win.__noteforgeSaved = null;
          if (timer !== null) {
            try { (env.clearTimeout || clearTimeout)(timer); } catch (e) { /* noop */ }
            timer = null;
          }
          resolve(result);
        };
        nativeSavePending = settle;
        timer = (env.setTimeout || setTimeout)(
          () => settle({ ok: false, reason: "timeout" }), 300000);
        /* Native outcome is explicit: "ok" | "cancelled" | "failed" |
           "too-large". Booleans from older shells still map honestly:
           true = saved, false = cancelled (the old shell could not
           distinguish, and the new shell never sends booleans). */
        const handler = (outcome, outcomeToken) => {
          if (outcomeToken !== undefined && outcomeToken !== token) return;
          if (outcome === true || outcome === "ok")
            settle({ ok: true, reason: "native" });
          else if (outcome === "too-large")
            settle({ ok: false, reason: "too-large" });
          else if (outcome === "failed")
            settle({ ok: false, reason: "failed" });
          else settle({ ok: false, cancelled: true, reason: "cancelled" });
        };
        win.__noteforgeSaved = handler;
        try {
          const r = bridgeKind === "exportBackup"
            ? bridge.exportBackup(name, text, token)
            : bridge.saveText(name, mime, text, token);
          if (r && typeof r.then === "function") r.then((v) => {
            if (v && (v.canceled || v.cancelled)) settle({ ok: false, cancelled: true, reason: "cancelled" });
            else if (v && v.ok === false) settle({ ok: false, reason: "failed" });
            else settle({ ok: true, reason: "native" });
          }, () => settle({ ok: false, reason: "failed" }));
          else if (r === false) settle({ ok: false, reason: "failed" });
          else if (r && typeof r === "object" && (r.canceled || r.cancelled))
            settle({ ok: false, cancelled: true, reason: "cancelled" });
          else if (r && typeof r === "object" && r.ok === false)
            settle({ ok: false, reason: "failed" });
          else if (r && typeof r === "object" && r.ok === true)
            settle({ ok: true, reason: "native" });
          /* Otherwise callback-driven: wait, never guess the outcome. */
        } catch (e) { settle({ ok: false, reason: "failed" }); }
      });
    }
    const plugins = win.Capacitor && win.Capacitor.Plugins;
    if (plugins && plugins.Filesystem && plugins.Share) {
      if (capacitorSaveBusy || nativeSavePending) return Promise.resolve({ ok: false, busy: true, reason: "busy" });
      capacitorSaveBusy = true;
      const fs = plugins.Filesystem, share = plugins.Share;
      let uri = null, written = false;
      const unique = Date.now().toString(36) + "-" + (++capacitorExportSeq).toString(36) +
        "-" + Math.random().toString(36).slice(2, 8);
      const cacheName = /\.[^.]+$/.test(name)
        ? name.replace(/\.[^.]+$/, "-" + unique + "$&") : name + "-" + unique;
      const cleanupNow = () => (!written || !fs.deleteFile)
        ? Promise.resolve()
        : Promise.resolve(fs.deleteFile({ path: cacheName, directory: "CACHE" })).catch(() => {});
      /* Recipient may read the URI lazily and Android can report cancel
         after a target was picked: keep the CACHE copy for a grace
         period after success/cancel, delete at once only on failure. */
      const cleanupLater = () => { (env.setTimeout || setTimeout)(() => cleanupNow(), 60000); };
      const finish = (result) => { capacitorSaveBusy = false; return result; };
      return Promise.resolve()
        .then(() => fs.writeFile({ path: cacheName, data: text, directory: "CACHE", encoding: "utf8" }))
        .then((w) => {
          written = true; uri = w && w.uri;
          if (!uri) throw new Error("no uri");
          return share.share({ title: name, dialogTitle: "Save " + name, files: [uri] });
        })
        .then(() => { cleanupLater(); return finish({ ok: true, reason: "share" }); })
        .catch((e) => {
          const cancelled = /cancel|abort/i.test(String((e && (e.message || e.code)) || e || ""));
          if (cancelled) { cleanupLater(); return finish({ ok: false, cancelled: true, unconfirmed: true, reason: "cancelled" }); }
          return cleanupNow().then(() => finish({ ok: false, reason: "failed" }));
        });
    }
    if (win.NoteForgeNative || win.ArjNative || win.ArjoNativeSave || win.Capacitor) {
      /* Native shell without a working save path: a blob download would
         save nothing, so fail honestly instead of faking success. */
      return Promise.resolve({ ok: false, reason: "no-native-save" });
    }
    try {
      const blob = new env.Blob([text], { type: mime + ";charset=utf-8" });
      const url = env.URL.createObjectURL(blob);
      const a = env.document.createElement("a");
      a.href = url; a.download = name;
      env.document.body.appendChild(a); a.click(); a.remove();
      (env.setTimeout || setTimeout)(() => env.URL.revokeObjectURL(url), 4000);
      return Promise.resolve({ ok: true, reason: "download" });
    } catch (e) { return Promise.resolve({ ok: false, reason: "failed" }); }
  }

  return { VERSION, LIMITS, MAX_BACKUP_CHARS, MAX_BACKUP_BYTES,
    utf8ByteLength, autoLockDue, MAX_PERSISTED_CHARS,
    MAX_SEARCH_TOKENS, persistedSizeOk, classifyStorageError,
    COLORS, COLOR_IDS, SORTS, VIEWS, SUPPORT_CONFIG, FEATURES,
    canUse, licenseKeyFormatOk, uid, normalizeDigits, formatDate, formatTime,
    normalizeTag, normalizeTags, normalizeChecklist, normalizeFolder, normalizeNote,
    normalizeSettings, normalizeState, defaultState, newNote, newFolder, isEmptyNote,
    visibleNotes, sortNotes, searchTokens, parseSearchQuery, searchNotes,
    allTags, folderCounts,
    purgeTrash, checklistProgress, wordCount, previewText,
    escapeHtml, renderMarkdown, applyFormat,
    LOCK_ITERATIONS, validateLockSecret, createLockEnvelope, encryptWithKey,
    isLockEnvelope, normalizeLockEnvelope, unlockEnvelope,
    exportState, parseImport, mergeImport, noteToMarkdown, allNotesMarkdown, saveTextFile };
});
