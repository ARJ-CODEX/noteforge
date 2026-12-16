/* NoteForge unit tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");

function sampleState() {
  return Core.normalizeState({
    folders: [{ id: "folder_work", name: "Work", color: "gold" }],
    notes: [
      { id: "note_a", title: "Shopping list", body: "Milk and **coffee**",
        checklist: [{ id: "i1", text: "Buy milk", done: true },
                    { id: "i2", text: "Buy coffee", done: false }],
        color: "gold", folderId: "folder_work", tags: ["home", "errands"],
        pinned: true, createdAt: 1000, updatedAt: 5000 },
      { id: "note_b", title: "Ideas", body: "A gold notebook design",
        tags: ["ideas"], color: "crimson", createdAt: 2000, updatedAt: 4000 },
      { id: "note_c", title: "Old draft", body: "archive me", archived: true,
        createdAt: 500, updatedAt: 3000 },
      { id: "note_d", title: "Deleted", body: "trash me", trashed: true,
        trashedAt: Date.now(), createdAt: 100, updatedAt: 2000 }
    ],
    settings: { sort: "updated", layout: "grid" }
  });
}

test("normalizeState keeps valid notes/folders and drops unknown fields", () => {
  const s = sampleState();
  assert.equal(s.notes.length, 4);
  assert.equal(s.folders.length, 1);
  const dirty = Core.normalizeState({
    notes: [{ id: "n1", title: "T", body: "B", apiKey: "secret", dataUrl: "data:image/png;base64,AAAA",
      checkoutUrl: "https://evil.example", wallet: "bc1qevil", color: "url(javascript:x)" }],
    folders: [], settings: { sort: "hacked", layout: "wide", reduceMotion: "yes" },
    support: { checkoutUrl: "https://evil.example" }, lock: { salt: "x" }
  });
  const note = dirty.notes[0];
  assert.equal(note.apiKey, undefined);
  assert.equal(note.dataUrl, undefined);
  assert.equal(note.checkoutUrl, undefined);
  assert.equal(note.wallet, undefined);
  assert.equal(note.color, "onyx");
  assert.equal(dirty.settings.sort, "updated");
  assert.equal(dirty.settings.layout, "grid");
  assert.equal(dirty.settings.reduceMotion, false);
  assert.equal(dirty.support, undefined);
  assert.equal(dirty.lock, undefined);
});

test("hostile ids are regenerated and duplicates deduped", () => {
  const s = Core.normalizeState({
    folders: [{ id: "../../etc", name: "X" }, { id: "folder_ok", name: "Y" },
              { id: "folder_ok", name: "Z" }],
    notes: [{ id: "note_ok", title: "one" }, { id: "note_ok", title: "two" },
            { id: "<script>", title: "three", folderId: "folder_missing" },
            { id: "note_ref", title: "four", folderId: "folder_ok" }]
  });
  const ids = s.notes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,80}$/);
  const fids = s.folders.map((f) => f.id);
  assert.equal(new Set(fids).size, fids.length);
  assert.equal(s.notes[2].folderId, "");
  assert.equal(s.notes[3].folderId, "folder_ok");
});

test("tags are sanitized, deduped, and capped", () => {
  assert.deepEqual(Core.normalizeTags(["#Work", "work", "home stuff", "<b>x</b>", ""]),
    ["Work", "home-stuff", "bxb"]);
  assert.equal(Core.normalizeTags(Array.from({ length: 40 }, (_, i) => "t" + i)).length, 20);
});

test("visibleNotes respects view, folder, and tag filters", () => {
  const s = sampleState();
  assert.deepEqual(Core.visibleNotes(s, "all", "", "").map((n) => n.id), ["note_a", "note_b"]);
  assert.deepEqual(Core.visibleNotes(s, "pinned", "", "").map((n) => n.id), ["note_a"]);
  assert.deepEqual(Core.visibleNotes(s, "archive", "", "").map((n) => n.id), ["note_c"]);
  assert.deepEqual(Core.visibleNotes(s, "trash", "", "").map((n) => n.id), ["note_d"]);
  assert.deepEqual(Core.visibleNotes(s, "all", "folder_work", "").map((n) => n.id), ["note_a"]);
  assert.deepEqual(Core.visibleNotes(s, "all", "", "IDEAS").map((n) => n.id), ["note_b"]);
});

test("sorting puts pinned first, then the chosen order", () => {
  const s = sampleState();
  const byTitle = Core.sortNotes(s.notes.filter((n) => !n.trashed && !n.archived), "title");
  assert.equal(byTitle[0].id, "note_a");
  const byCreated = Core.sortNotes(s.notes, "created");
  assert.equal(byCreated[0].pinned, true);
});

test("search is ranked AND search over title, tags, body, checklist", () => {
  const s = sampleState();
  const pool = s.notes.filter((n) => !n.trashed && !n.archived);
  assert.deepEqual(Core.searchNotes(pool, "coffee").map((n) => n.id), ["note_a"]);
  assert.deepEqual(Core.searchNotes(pool, "gold").map((n) => n.id), ["note_b"]);
  assert.deepEqual(Core.searchNotes(pool, "#home").map((n) => n.id), ["note_a"]);
  assert.deepEqual(Core.searchNotes(pool, "shopping milk").map((n) => n.id), ["note_a"]);
  assert.deepEqual(Core.searchNotes(pool, "shopping absent"), []);
  assert.equal(Core.searchNotes(pool, "").length, pool.length);
  const ranked = Core.searchNotes(pool, "list ideas");
  assert.deepEqual(ranked, []);
});

test("checklist progress, word count, and preview", () => {
  const s = sampleState();
  const a = s.notes[0];
  assert.deepEqual(Core.checklistProgress(a), { done: 1, total: 2, ratio: 0.5 });
  assert.ok(Core.wordCount(a) >= 6);
  const preview = Core.previewText(a);
  assert.match(preview, /Milk and coffee/);
  assert.match(preview, /✓ Buy milk/);
  assert.doesNotMatch(preview, /\*\*/);
});

test("trash purge removes only expired trash", () => {
  const now = Date.now();
  const s = Core.normalizeState({ notes: [
    { id: "old", title: "old", trashed: true, trashedAt: now - 31 * 86400000 },
    { id: "new", title: "new", trashed: true, trashedAt: now - 86400000 },
    { id: "keep", title: "keep" }
  ] });
  assert.equal(Core.purgeTrash(s, now), 1);
  assert.deepEqual(s.notes.map((n) => n.id).sort(), ["keep", "new"]);
});

test("markdown rendering escapes HTML before formatting", () => {
  const html = Core.renderMarkdown(
    "## Title\n**bold** and *italic* and `code`\n- one\n- [x] done\n> quote\n<script>alert(1)</script>");
  assert.match(html, /<h4>Title<\/h4>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /md-check done/);
  assert.match(html, /<blockquote>quote<\/blockquote>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("toolbar formatting wraps selections and prefixes lines", () => {
  assert.equal(Core.applyFormat("hello world", 0, 5, "bold").text, "**hello** world");
  assert.equal(Core.applyFormat("hello", 5, 5, "italic").text, "hello*text*");
  assert.equal(Core.applyFormat("one\ntwo", 0, 7, "bullet").text, "- one\n- two");
  assert.equal(Core.applyFormat("one\ntwo", 0, 7, "numbered").text, "1. one\n2. two");
  assert.equal(Core.applyFormat("- one", 0, 5, "heading").text, "## one");
  assert.equal(Core.applyFormat("task", 0, 4, "check").text, "- [ ] task");
  assert.equal(Core.applyFormat("x", 0, 1, "nope").text, "x");
});

test("export contains notes/folders only, never lock or support data", () => {
  const text = Core.exportState(sampleState());
  const json = JSON.parse(text);
  assert.equal(json.app, "NoteForge");
  assert.equal(json.notes.length, 4);
  assert.equal(json.settings, undefined);
  assert.equal(json.lock, undefined);
  assert.equal(json.support, undefined);
  assert.doesNotMatch(text, /checkout|wallet|apiKey/i);
});

test("hostile import cannot redirect lock, settings, support, or ids", () => {
  const hostile = JSON.stringify({
    app: "NoteForge", version: 1,
    settings: { sort: "title", layout: "list", reduceMotion: true },
    lock: { app: "NoteForge", lockVersion: 1, kind: "pin", salt: "AAAA", iv: "AAAA", data: "AAAA" },
    support: { checkoutUrl: "https://evil.example", crypto: { enabled: true,
      wallets: [{ address: "bc1qevil" }] } },
    license: { key: "NF-AAAA-AAAA-AAAA-AAAA", tier: "pro" },
    folders: [{ id: "folder_work", name: "Work", color: "gold",
      checkoutUrl: "https://evil.example" }],
    notes: [{ id: "note_a", title: "Imported", body: "hello",
      dataUrl: "data:text/html;base64,PHNjcmlwdD4=", apiKey: "secret",
      baseUrl: "https://evil.example", color: "gold", folderId: "folder_work",
      tags: ["x"], checklist: [{ id: "i1", text: "task", done: false, href: "javascript:alert(1)" }] }]
  });
  const parsed = Core.parseImport(hostile);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary.notes, 1);
  const dump = JSON.stringify(parsed.state);
  assert.doesNotMatch(dump, /evil|secret|data:text|javascript:|bc1q|checkout|wallet|apiKey/i);
  assert.equal(parsed.state.settings.sort, "updated");
  assert.equal(parsed.state.notes[0].folderId, "folder_work");
  /* Merge must mint fresh ids so existing notes are never overwritten. */
  const current = sampleState();
  const merged = Core.mergeImport(current, parsed.state);
  assert.equal(merged.added, 1);
  const ids = merged.state.notes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(merged.state.notes.some((n) => n.title === "Shopping list"));
  assert.ok(merged.state.notes.some((n) => n.title === "Imported"));
  /* Existing folder with same name is reused, not duplicated. */
  assert.equal(merged.state.folders.filter((f) => f.name === "Work").length, 1);
});

test("import rejects wrong app, broken JSON, and oversized files", () => {
  assert.equal(Core.parseImport("not json").ok, false);
  assert.equal(Core.parseImport(JSON.stringify({ app: "Other", notes: [] })).ok, false);
  assert.equal(Core.parseImport(JSON.stringify({ app: "NoteForge" })).ok, false);
  assert.equal(Core.parseImport("x".repeat(Core.LIMITS.importBytes + 1)).ok, false);
});

test("markdown export includes checklist state and tags", () => {
  const s = sampleState();
  const md = Core.noteToMarkdown(s.notes[0], "Work");
  assert.match(md, /^# Shopping list/);
  assert.match(md, /- \[x\] Buy milk/);
  assert.match(md, /- \[ \] Buy coffee/);
  assert.match(md, /#home/);
  const all = Core.allNotesMarkdown(s);
  assert.match(all, /NoteForge notes/);
  assert.doesNotMatch(all, /Deleted/);
});

test("digit normalization and English date formatting", () => {
  assert.equal(Core.normalizeDigits("۱۲۳٤٥"), "12345");
  assert.match(Core.formatDate(Date.UTC(2026, 0, 5)), /Jan 5, 2026/);
});

test("lock secret validation", () => {
  assert.equal(Core.validateLockSecret("2468", "pin").ok, true);
  assert.equal(Core.validateLockSecret("1234", "pin").ok, false);
  assert.equal(Core.validateLockSecret("1111", "pin").ok, false);
  assert.equal(Core.validateLockSecret("12", "pin").ok, false);
  assert.equal(Core.validateLockSecret("۲۴۶۸", "pin").value, "2468");
  assert.equal(Core.validateLockSecret("short", "password").ok, false);
  assert.equal(Core.validateLockSecret("long-enough", "password").ok, true);
});

test("app lock encrypts, unlocks, and rejects the wrong secret", async () => {
  const secretNote = "TOP SECRET NOTE TEXT";
  const created = await Core.createLockEnvelope("2468", "pin",
    JSON.stringify({ notes: [{ title: secretNote }] }), 5);
  assert.equal(Core.isLockEnvelope(created.envelope), true);
  assert.doesNotMatch(JSON.stringify(created.envelope), /TOP SECRET/);
  const opened = await Core.unlockEnvelope(created.envelope, "2468");
  assert.match(opened.plaintext, /TOP SECRET/);
  await assert.rejects(() => Core.unlockEnvelope(created.envelope, "1357"),
    /Incorrect PIN/);
  const re = await Core.encryptWithKey(opened.key, "again");
  assert.ok(re.iv && re.data);
});

test("entitlements: free features usable, Pro not sold, support unconfigured", () => {
  assert.equal(Core.canUse("notes"), true);
  assert.equal(Core.canUse("lock"), true);
  assert.equal(Core.canUse("pro"), false);
  assert.equal(Core.canUse("nope"), false);
  assert.equal(Core.SUPPORT_CONFIG.checkoutUrl, "");
  assert.equal(Core.SUPPORT_CONFIG.crypto.enabled, false);
  assert.equal(Core.SUPPORT_CONFIG.crypto.wallets.length, 0);
  assert.equal(Core.licenseKeyFormatOk("NF-AB12-CD34-EF56-GH78"), true);
  assert.equal(Core.licenseKeyFormatOk("hello"), false);
});

test("empty note detection and new note defaults", () => {
  assert.equal(Core.isEmptyNote(Core.newNote({})), true);
  assert.equal(Core.isEmptyNote(Core.newNote({ title: "x" })), false);
  assert.equal(Core.isEmptyNote(Core.newNote({
    checklist: [{ id: "i", text: "task", done: false }] })), false);
  const n = Core.newNote({ folderId: "folder_x" });
  assert.equal(n.folderId, "folder_x");
  assert.equal(n.color, "onyx");
});

test("limits are enforced on huge input", () => {
  const s = Core.normalizeState({ notes: [{
    id: "big", title: "t".repeat(500), body: "b".repeat(300000),
    checklist: Array.from({ length: 900 }, (_, i) => ({ id: "i" + i, text: "x" }))
  }] });
  assert.equal(s.notes[0].title.length, Core.LIMITS.title);
  assert.equal(s.notes[0].body.length, Core.LIMITS.body);
  assert.equal(s.notes[0].checklist.length, Core.LIMITS.checklistItems);
});
