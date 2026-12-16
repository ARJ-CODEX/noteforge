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
  const LIMITS = Object.freeze({
    notes: 5000, folders: 200, folderName: 60, title: 200, body: 200000,
    checklistItems: 500, checklistText: 500, tagsPerNote: 20, tag: 40,
    importBytes: 30000000, trashDays: 30
  });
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
  /* Pro/sponsor architecture only. No checkout, wallet, or license server is
     configured; nothing here may be filled in by an imported backup. */
  const SUPPORT_CONFIG = Object.freeze({ checkoutUrl: "", sponsorUrl: "",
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
      pinned: bool(raw.pinned) && !trashed,
      archived: bool(raw.archived) && !trashed,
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
  const isEmptyNote = (n) => !!n && !n.title.trim() && !n.body.trim() &&
    !n.checklist.some((i) => i.text.trim());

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
  function searchTokens(query) {
    return normalizeDigits(String(query || "").slice(0, 1000)).toLowerCase()
      .split(/\s+/).map((t) => t.replace(/^#/, "").slice(0, 200))
      .filter(Boolean).slice(0, 12);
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
    const tokens = searchTokens(query);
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
        if (title.includes(t)) score += title.startsWith(t) ? 12 : 8;
        else if (tags.includes(t)) score += 6;
        else if (checks.includes(t)) score += 3;
        else if (body.includes(t)) score += 2;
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
      raw.data.length <= LIMITS.importBytes && B64.test(raw.data) &&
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
    if (typeof text !== "string" || text.length > LIMITS.importBytes)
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
    return { ok: true, state,
      summary: { notes: state.notes.length, folders: state.folders.length,
        checklistItems: state.notes.reduce((n, x) => n + x.checklist.length, 0) } };
  }
  /* Merge imported notes/folders with fresh ids so nothing on this phone is
     overwritten or redirected by ids chosen in the backup file. */
  function mergeImport(current, imported) {
    const state = normalizeState(current);
    const folderMap = new Map();
    for (const f of imported.folders) {
      const existing = state.folders.find((x) =>
        x.name.toLowerCase() === f.name.toLowerCase());
      if (existing) { folderMap.set(f.id, existing.id); continue; }
      if (state.folders.length >= LIMITS.folders) { folderMap.set(f.id, ""); continue; }
      const copy = Object.assign({}, f, { id: uid("folder") });
      state.folders.push(copy); folderMap.set(f.id, copy.id);
    }
    let added = 0;
    for (const n of imported.notes) {
      if (state.notes.length >= LIMITS.notes) break;
      state.notes.push(Object.assign({}, n, { id: uid("note"),
        folderId: folderMap.get(n.folderId) || "",
        checklist: n.checklist.map((i) => Object.assign({}, i, { id: uid("item") })) }));
      added++;
    }
    return { state: normalizeState(state), added };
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

  return { VERSION, LIMITS, COLORS, COLOR_IDS, SORTS, VIEWS, SUPPORT_CONFIG, FEATURES,
    canUse, licenseKeyFormatOk, uid, normalizeDigits, formatDate, formatTime,
    normalizeTag, normalizeTags, normalizeChecklist, normalizeFolder, normalizeNote,
    normalizeSettings, normalizeState, defaultState, newNote, newFolder, isEmptyNote,
    visibleNotes, sortNotes, searchTokens, searchNotes, allTags, folderCounts,
    purgeTrash, checklistProgress, wordCount, previewText,
    escapeHtml, renderMarkdown, applyFormat,
    LOCK_ITERATIONS, validateLockSecret, createLockEnvelope, encryptWithKey,
    isLockEnvelope, normalizeLockEnvelope, unlockEnvelope,
    exportState, parseImport, mergeImport, noteToMarkdown, allNotesMarkdown };
});
