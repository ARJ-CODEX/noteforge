/* MiniMax round-1 regression tests by A.R.J.
   Behavioral where the logic is pure (core.js); source assertions only
   for the Android shell / manifest / HTML, which Node cannot execute.
   Real-device behavior is NOT TESTED here. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const Core = require(path.join(root, "core.js"));
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");

function browserEnv(win, extra) {
  let clicked = null;
  const env = Object.assign({ window: win, Blob, URL, setTimeout: () => 0,
    document: { createElement: () => (clicked = { click() { this.clicked = true; }, remove() {} }),
      body: { appendChild() {} } } }, extra || {});
  return { env, get clicked() { return clicked; } };
}

test("C1/H1: one shared backup cap, import >= export, enforced on every save path", async () => {
  assert.equal(Core.LIMITS.importBytes, Core.MAX_BACKUP_BYTES);
  assert.equal(Core.MAX_BACKUP_BYTES, Core.MAX_BACKUP_CHARS * 3);
  assert.ok(Core.MAX_BACKUP_CHARS <= 16000000, "cap lowered from 40M");
  const over = "x".repeat(Core.MAX_BACKUP_CHARS + 1);
  assert.equal(Core.parseImport(over).ok, false);
  for (const win of [{ NoteForgeNative: { saveText: () => {} } }, {}]) {
    const r = await Core.saveTextFile(browserEnv(win).env, "x.json", "application/json", over);
    assert.equal(r.reason, "too-large");
  }
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.ok(java.includes("MAX_BACKUP_CHARS = " + Core.MAX_BACKUP_CHARS),
    "Java cap matches core cap");
  assert.ok(!java.includes("40000000"), "old 40M cap gone");
});

test("C1: Android export writes in chunks and catches Throwable", () => {
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.ok(!java.includes("text.getBytes(StandardCharsets.UTF_8)"),
    "no whole-file byte copy");
  assert.ok(java.includes("i + 65536"), "chunked write");
  assert.ok(java.includes("isHighSurrogate"), "surrogate-safe chunk ends");
  assert.ok((java.match(/catch \(Throwable/g) || []).length >= 2,
    "write path catches Throwable (OOM cannot crash the shell)");
});

test("H2: native outcome ok/cancelled/failed/too-large reaches the page distinctly", async () => {
  const win = { NoteForgeNative: { saveText: () => {} } };
  const b = browserEnv(win);
  const run = async (outcome) => {
    const p = Core.saveTextFile(b.env, "x.json", "application/json", "{}");
    win.__noteforgeSaved(outcome);
    return p;
  };
  assert.deepEqual(await run("ok"), { ok: true, reason: "native" });
  assert.deepEqual(await run("cancelled"),
    { ok: false, cancelled: true, reason: "cancelled" });
  assert.deepEqual(await run("failed"), { ok: false, reason: "failed" });
  assert.deepEqual(await run("too-large"), { ok: false, reason: "too-large" });
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  for (const o of ['"ok"', '"cancelled"', '"failed"', '"too-large"'])
    assert.ok(java.includes("notifySaved(" + o + ", token)") ||
      java.includes('outcome = ' + o), "shell sends " + o);
  assert.ok(java.includes("deletePartial"), "partial export deleted on failure");
  const app = read("app.js");
  assert.ok(app.includes("Save cancelled. Nothing was saved."),
    "cancel no longer reported as failure");
});

test("M5: native save times out instead of wedging exports as busy forever", async () => {
  const win = { NoteForgeNative: { saveText: () => {} } };
  let timerFn = null, timerMs = null;
  const b = browserEnv(win, {
    setTimeout: (fn, ms) => { timerFn = fn; timerMs = ms; return 7; },
    clearTimeout: () => {}
  });
  const p = Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  assert.ok(timerMs >= 60000, "picker gets generous time");
  timerFn();
  assert.deepEqual(await p, { ok: false, reason: "timeout" });
  /* Busy guard released: a later save can proceed and succeed. */
  const p2 = Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  win.__noteforgeSaved("ok");
  assert.equal((await p2).ok, true);
});

test("C2: persisted-size ceiling guard and quota classification", () => {
  assert.equal(Core.persistedSizeOk("x".repeat(Core.MAX_PERSISTED_CHARS)), true);
  assert.equal(Core.persistedSizeOk("x".repeat(Core.MAX_PERSISTED_CHARS + 1)), false);
  assert.equal(Core.persistedSizeOk(null), false);
  const quota = new Error("exceeded"); quota.name = "QuotaExceededError";
  assert.equal(Core.classifyStorageError(quota), "quota");
  assert.equal(Core.classifyStorageError({ code: 22 }), "quota");
  assert.equal(Core.classifyStorageError(new Error("nope")), "failed");
  const app = read("app.js");
  assert.ok(app.includes("Core.persistedSizeOk(payload)"), "guard before setItem");
  assert.ok(app.includes("Storage is full"), "honest quota message");
  assert.ok(app.includes("state = previous"), "import/replace rollback present");
});

test("H5: parseImport reports dropped, truncated, and unfiled counts", () => {
  const backup = JSON.stringify({ app: "NoteForge", version: 1,
    folders: [{ id: "folder_ok", name: "Work" }, { id: "bad id!", name: "" }, null],
    notes: [
      { id: "n1", title: "Kept", folderId: "folder_ok" },
      { id: "n2", title: "x".repeat(500), body: "y".repeat(200001),
        folderId: "folder_missing" },
      null, "junk"
    ] });
  const parsed = Core.parseImport(backup);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.summary.notes, 2);
  assert.equal(parsed.summary.droppedNotes, 2);
  assert.equal(parsed.summary.droppedFolders, 2);
  assert.equal(parsed.summary.truncatedNotes, 1);
  assert.equal(parsed.summary.unfiledNotes, 1);
  const app = read("app.js");
  assert.ok(app.includes("sm.droppedNotes") && app.includes("sm.unfiledNotes"),
    "counts surfaced in import UI");
});

test("H6: mergeImport reports dropped notes/folders and unfiled notes", () => {
  const current = Core.normalizeState({
    folders: Array.from({ length: Core.LIMITS.folders },
      (_, i) => ({ id: "f" + i, name: "Folder " + i })),
    notes: Array.from({ length: Core.LIMITS.notes - 1 },
      (_, i) => ({ id: "n" + i, title: "t" })) });
  const imported = Core.normalizeState({
    folders: [{ id: "imp_f", name: "Brand new folder" }],
    notes: [{ id: "a", title: "one", folderId: "imp_f" },
            { id: "b", title: "two" }, { id: "c", title: "three" }] });
  const r = Core.mergeImport(current, imported);
  assert.equal(r.added, 1);
  assert.equal(r.droppedNotes, 2);
  assert.equal(r.droppedFolders, 1);
  assert.equal(r.unfiledNotes, 1);
  const app = read("app.js");
  assert.ok(app.includes("result.droppedNotes") && app.includes("result.unfiledNotes"),
    "merge counts surfaced in UI");
});

test("M1: pinned/archived survive trash and restore", () => {
  const s = Core.normalizeState({ notes: [
    { id: "n1", title: "Pinned", pinned: true, archived: true,
      trashed: true, trashedAt: Date.now() }] });
  assert.equal(s.notes[0].pinned, true);
  assert.equal(s.notes[0].archived, true);
  /* Still excluded from pinned/archive views while trashed. */
  assert.equal(Core.visibleNotes(s, "pinned", "", "").length, 0);
  assert.equal(Core.visibleNotes(s, "trash", "", "").length, 1);
  s.notes[0].trashed = false;
  assert.equal(Core.visibleNotes(s, "archive", "", "").length, 1);
  const app = read("app.js");
  assert.ok(!app.includes("n.pinned = false;\n      n.archived = false"),
    "trash action no longer strips flags");
});

test("M2: imported trashed notes get a fresh retention clock", () => {
  const old = Date.now() - 90 * 86400000;
  const backup = JSON.stringify({ app: "NoteForge", version: 1, folders: [],
    notes: [{ id: "n1", title: "Old trash", trashed: true, trashedAt: old }] });
  const parsed = Core.parseImport(backup);
  assert.ok(parsed.state.notes[0].trashedAt > Date.now() - 60000);
  assert.equal(Core.purgeTrash(parsed.state), 0, "not purged on restore");
  const merged = Core.mergeImport(Core.defaultState(),
    Core.normalizeState({ notes: [{ id: "x", title: "t", trashed: true, trashedAt: old }] }));
  assert.ok(merged.state.notes[0].trashedAt > Date.now() - 60000);
  /* Local (non-import) old trash still purges. */
  const local = Core.normalizeState({ notes: [
    { id: "n2", title: "t", trashed: true, trashedAt: old }] });
  assert.equal(Core.purgeTrash(local), 1);
});

test("M3/M4: #tag is tag-scoped and token truncation is reported", () => {
  const notes = Core.normalizeState({ notes: [
    { id: "a", title: "Body mention", body: "all about #work stuff", tags: [] },
    { id: "b", title: "Tagged", body: "nothing", tags: ["work"] },
    { id: "c", title: "Checklist", checklist: [{ id: "i", text: "work item" }] }
  ] }).notes;
  assert.deepEqual(Core.searchNotes(notes, "#work").map((n) => n.id), ["b"]);
  assert.equal(Core.searchNotes(notes, "work").length, 3);
  const info = Core.parseSearchQuery(Array(20).fill("word").join(" "));
  assert.equal(info.truncated, true);
  assert.equal(info.tokens.length, Core.MAX_SEARCH_TOKENS);
  assert.equal(info.total, 20);
  const app = read("app.js");
  assert.ok(app.includes("Search uses the first"), "truncation notice in UI");
});

test("H3/H4/M6/M7: lock input, FLAG_SECURE, hidden signal, file access, manifest", () => {
  const html = read("index.html");
  assert.ok(/<input id="lockSecret" type="password"[^>]*autocomplete="off"/.test(html));
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.ok(java.includes("FLAG_SECURE"));
  assert.ok(java.includes("window.__arjHidden"), "onPause lock signal");
  assert.ok(java.includes("setAllowFileAccess(false)"));
  assert.ok(java.includes("setAllowContentAccess(false)"));
  assert.ok(java.includes("file:///android_asset/index.html"),
    "assets still load via android_asset");
  const manifest = read("android/AndroidManifest.xml");
  assert.ok(manifest.includes('android:launchMode="singleTask"'));
  for (const flag of ["smallestScreenSize", "screenLayout", "keyboard",
                      "density", "fontScale", "uiMode"])
    assert.ok(manifest.includes(flag), "configChanges has " + flag);
  const app = read("app.js");
  assert.ok(app.includes("window.__arjHidden = onHidden"));
  assert.ok(app.includes('addEventListener("storage"'), "multi-tab storage listener");
});

test("M10: irreversible actions state their consequences", () => {
  const app = read("app.js");
  for (const phrase of ["cannot be recovered afterwards",
                        "Export a backup of the current library first",
                        "including any kept damaged copy",
                        "permanently deleted from this phone"])
    assert.ok(app.includes(phrase), phrase);
});

test("damaged lock envelope is not treated as an empty plain library", () => {
  const app = read("app.js");
  assert.ok(app.includes("json.lockVersion !== undefined"),
    "loadPlain rejects lock-shaped payloads");
  assert.ok(app.includes("!Array.isArray(json.notes)"),
    "loadPlain requires a notes array");
  assert.ok(app.includes('STORE_KEY + ".damaged"'),
    "damaged payload preserved");
});
