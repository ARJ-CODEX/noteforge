/* MiniMax round-2 regression tests by A.R.J.
   Behavioral where the logic is pure (core.js); source assertions only
   for app.js DOM/history wiring and the Android shell, which Node
   cannot execute. Real-device behavior is NOT TESTED here. */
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
const zIndex = (css, selector) => {
  const m = css.match(new RegExp(selector.replace(/[.#]/g, "\\$&") +
    "\\{[^}]*z-index:(\\d+)"));
  assert.ok(m, selector + " has a z-index");
  return Number(m[1]);
};

test("B1: sheet (85) above lock overlay (80), toast (90) above sheet; erase flow inert logic", () => {
  const css = read("style.css");
  assert.equal(zIndex(css, ".sheet-scrim"), 85);
  assert.equal(zIndex(css, "#lockOverlay"), 80);
  assert.equal(zIndex(css, "#toast"), 90);
  assert.ok(zIndex(css, ".sheet-scrim") > zIndex(css, "#lockOverlay"),
    "forgot-PIN erase sheet is visible over the lock screen");
  assert.ok(zIndex(css, "#toast") > zIndex(css, ".sheet-scrim"));
  const app = read("app.js");
  /* While the erase sheet is open the lock overlay is inert and the
     sheet is the interactive layer; background stays inert too. */
  assert.ok(app.includes('$("lockOverlay").inert = sheetOpen;'));
  assert.ok(app.includes('$("main").inert = drawerOpen || editorOpen || sheetOpen || lockOpen;'));
  assert.ok(app.includes('$("editor").inert = sheetOpen || lockOpen;'));
  assert.ok(app.includes('$("lockForgotBtn").addEventListener("click"'),
    "forgot flow opens the erase confirmation");
  assert.ok(app.includes('confirmSheet("Erase locked data?"'));
  /* Escape closes the sheet first, never the lock screen under it. */
  const esc = app.indexOf('if (sheet) { closeSheet(); return; }');
  const lockEsc = app.indexOf('if (!$("lockOverlay").hidden) return;');
  assert.ok(esc >= 0 && lockEsc > esc, "Escape order sheet before lock");
  /* Focus trap scopes to the sheet before the lock overlay. */
  assert.ok(app.indexOf("const scope = sheet ||") >= 0);
});

test("B2: byte-consistent caps; Arabic backup over old byte cap round-trips", () => {
  assert.equal(Core.MAX_BACKUP_BYTES, Core.MAX_BACKUP_CHARS * 3);
  assert.equal(Core.LIMITS.importBytes, Core.MAX_BACKUP_BYTES);
  assert.equal(Core.LIMITS.maxBackupBytes, Core.MAX_BACKUP_BYTES);
  assert.equal(Core.utf8ByteLength("abc"), 3);
  assert.equal(Core.utf8ByteLength("سلام"), 8); /* 2 bytes per char */
  assert.equal(Core.utf8ByteLength("😀"), 4);
  assert.equal(Core.utf8ByteLength("aس😀"), 7);
  assert.equal(Core.utf8ByteLength(null), 0);
  /* 45 notes x 200k Arabic chars: export ~9M chars (under the char
     cap) but ~18M UTF-8 bytes (over the old file.size precheck). */
  const body = "س".repeat(Core.LIMITS.body);
  const state = Core.normalizeState({ notes: Array.from({ length: 45 },
    (_, i) => ({ id: "n" + i, title: "یادداشت " + i, body })) });
  const text = Core.exportState(state);
  const bytes = Core.utf8ByteLength(text);
  assert.ok(text.length <= Core.MAX_BACKUP_CHARS, "export under char cap");
  assert.ok(bytes > Core.MAX_BACKUP_CHARS,
    "bytes exceed the old byte precheck: " + bytes);
  assert.ok(bytes <= Core.MAX_BACKUP_BYTES, "bytes under byte ceiling");
  assert.equal(bytes, Buffer.byteLength(text, "utf8"),
    "utf8ByteLength matches the real encoder");
  const parsed = Core.parseImport(text);
  assert.equal(parsed.ok, true, "own Arabic backup imports back");
  assert.equal(parsed.state.notes.length, 45);
  assert.equal(parsed.state.notes[0].body.length, Core.LIMITS.body);
  assert.equal(parsed.state.notes[0].body, body);
  /* Over the char cap is still refused on import. */
  assert.equal(Core.parseImport("x".repeat(Core.MAX_BACKUP_CHARS + 1)).ok, false);
  const app = read("app.js");
  assert.ok(app.includes("file.size > Core.MAX_BACKUP_BYTES"),
    "import precheck compares bytes to the byte ceiling");
  assert.ok(!app.includes("file.size > Core.MAX_BACKUP_CHARS"));
  assert.ok(!read("guide.js").includes("16 MB") &&
            !read("GUIDE.md").includes("16 MB"),
    "guide no longer promises a 16 MB byte cap");
});

test("H1: auto-lock decides by elapsed hidden time, not a suspended timer", () => {
  const t0 = 1000000;
  assert.equal(Core.autoLockDue(t0, 5, t0 + 5 * 60000 - 1), false);
  assert.equal(Core.autoLockDue(t0, 5, t0 + 5 * 60000), true);
  assert.equal(Core.autoLockDue(t0, 1, t0 + 3600000), true,
    "returning an hour later locks even if the timer never fired");
  assert.equal(Core.autoLockDue(t0, -1, t0 + 86400000), false,
    "only-on-launch never auto-locks");
  assert.equal(Core.autoLockDue(t0, 0, t0 + 86400000), false,
    "lock-when-hidden is handled at hide time, not here");
  assert.equal(Core.autoLockDue(null, 5, t0 + 86400000), false);
  const app = read("app.js");
  assert.ok(app.includes("if (hiddenAt === null) hiddenAt = Date.now();"),
    "earliest hide time kept across duplicate hide signals");
  assert.ok(app.includes("Core.autoLockDue(hiddenAt, lockEnvelope.autoLockMinutes, Date.now())"),
    "onVisible checks elapsed hidden time");
  const visible = app.slice(app.indexOf("function onVisible() {"),
    app.indexOf('document.addEventListener("visibilitychange"'));
  assert.ok(visible.includes("if (due) lockNow();"));
});

test("M1: histDepth increments only after a successful pushState", () => {
  const app = read("app.js");
  const seg = app.slice(app.indexOf("if (histDepth < target) {"),
    app.indexOf("} else {", app.indexOf("if (histDepth < target) {")));
  const push = seg.indexOf("history.pushState");
  const inc = seg.indexOf("histDepth++");
  const caught = seg.indexOf("catch");
  assert.ok(push >= 0 && inc > push && caught > inc,
    "increment inside try, after pushState: " + seg);
  assert.ok(seg.includes("catch (e) { return;"),
    "failed push leaves depth truthful and does not recurse");
});

test("M2: native save token + nulled handler; late callback cannot settle a later save", async () => {
  const tokens = [];
  const win = { NoteForgeNative: { saveText: (n, m, t, token) => tokens.push(token) } };
  let timerFn = null;
  const env = { window: win, Blob, URL,
    setTimeout: (fn) => { timerFn = fn; return 7; }, clearTimeout: () => {},
    document: { createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild() {} } } };
  const p1 = Core.saveTextFile(env, "x.json", "application/json", "{}");
  const handler1 = win.__noteforgeSaved;
  assert.equal(typeof handler1, "function");
  assert.ok(tokens[0], "first save carries a token");
  timerFn(); /* timeout */
  assert.deepEqual(await p1, { ok: false, reason: "timeout" });
  assert.equal(win.__noteforgeSaved, null,
    "handler nulled on timeout settle: late shell callback is a no-op");
  const p2 = Core.saveTextFile(env, "y.json", "application/json", "{}");
  assert.ok(tokens[1] && tokens[1] !== tokens[0], "fresh token per save");
  let settled2 = false;
  p2.then(() => { settled2 = true; });
  handler1("ok", tokens[0]); /* captured old handler */
  win.__noteforgeSaved("ok", tokens[0]); /* late native callback, old token */
  await new Promise((r) => setImmediate(r));
  assert.equal(settled2, false, "late callback did not settle the later save");
  win.__noteforgeSaved("ok", tokens[1]);
  assert.deepEqual(await p2, { ok: true, reason: "native" });
  assert.equal(win.__noteforgeSaved, null, "handler nulled after success too");
  /* Legacy shells/mocks that send no token still settle. */
  const p3 = Core.saveTextFile(env, "z.json", "application/json", "{}");
  win.__noteforgeSaved("cancelled");
  assert.deepEqual(await p3,
    { ok: false, cancelled: true, reason: "cancelled" });
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.ok(java.includes("pendingSaveToken"), "shell stores the save token");
  assert.ok(java.includes('notifySaved("cancelled", token)'));
  assert.ok(java.includes("notifySaved(result, token)"));
  assert.ok(java.includes('token.matches("[A-Za-z0-9-]{1,64}")'),
    "token validated before JS interpolation");
});

test("M3: lockTransition guard holds ordinary saves during enable/disable", () => {
  const app = read("app.js");
  assert.ok(app.includes("let lockTransition = false;"));
  assert.ok(app.includes("function save(fromTransition) {"));
  assert.ok(app.includes("if (lockTransition && !fromTransition) {\n      saveDeferred = true;"),
    "call-time guard defers the save");
  assert.ok(app.includes("saveChain = saveChain.then(async () => {\n      if (lockTransition && !fromTransition) {"),
    "execution-time guard covers saves queued before the transition");
  assert.ok(app.includes("function endLockTransition() {"));
  assert.ok(app.includes("if (saveDeferred) { saveDeferred = false; save(); }"),
    "deferred save replayed after the transition, edits not lost");
  const enable = app.slice(app.indexOf('on("enableLock"'),
    app.indexOf('on("disableLock"'));
  assert.ok(enable.includes("lockTransition = true;"));
  assert.ok(enable.includes("await save(true)"), "transition save bypasses guard");
  assert.ok(enable.includes("finally { endLockTransition(); }"));
  const disable = app.slice(app.indexOf('on("disableLock"'),
    app.indexOf("function guideSheet()"));
  assert.ok(disable.includes("lockTransition = true;"));
  assert.ok(disable.includes("await save(true)"));
  assert.ok(disable.includes("finally { endLockTransition(); }"));
  assert.ok(!disable.includes("await save()"),
    "no unguarded save inside disable (plaintext window)");
  assert.ok(!enable.includes("await save()"),
    "no unguarded save inside enable");
});

test("L1: lockNow clears editor DOM and drawer before showing the lock", () => {
  const app = read("app.js");
  const clear = app.slice(app.indexOf("function clearEditorDom() {"),
    app.indexOf("function lockNow() {"));
  for (const id of ["noteTitle", "noteBody", "noteTags", "checkAddInput"])
    assert.ok(clear.includes('$("' + id + '").value = "";'), id + " value cleared");
  for (const id of ["notePreview", "checkItems", "colorRow", "noteFolder"])
    assert.ok(clear.includes('$("' + id + '").innerHTML = "";'), id + " emptied");
  for (const id of ["editorMeta", "editorFoot", "checkProgress"])
    assert.ok(clear.includes('$("' + id + '").textContent = "";'), id + " cleared");
  assert.ok(clear.includes("editingId = null;"));
  assert.ok(clear.includes("ed.hidden = true;"), "editor hidden at once");
  const lock = app.slice(app.indexOf("function lockNow() {"),
    app.indexOf("function onHidden() {"));
  const order = ["clearEditorDom();", "renderHome();", "renderDrawer();", "showLock();"]
    .map((s) => lock.indexOf(s));
  assert.ok(order.every((v) => v >= 0) &&
    order[0] < order[1] && order[1] < order[3] && order[2] < order[3],
    "DOM cleared and lists re-rendered before the lock shows");
});

test("L4: isEmptyNote respects tags, color, and folder", () => {
  assert.equal(Core.isEmptyNote(Core.newNote({})), true);
  assert.equal(Core.isEmptyNote(Core.newNote({ tags: ["work"] })), false,
    "tagged blank note is kept");
  assert.equal(Core.isEmptyNote(Core.newNote({ color: "gold" })), false,
    "coloured blank note is kept");
  assert.equal(Core.isEmptyNote(Core.newNote({ color: "onyx" })), true,
    "default color alone is still empty");
  const folder = Core.newFolder("Work", "gold");
  assert.equal(Core.isEmptyNote(
    Core.newNote({ folderId: folder.id })), false, "filed blank note is kept");
  assert.equal(Core.isEmptyNote(Core.newNote({ title: "x" })), false);
  assert.equal(Core.isEmptyNote(Core.newNote({
    checklist: [{ id: "i1", text: "  ", done: false }] })), true,
    "blank checklist items alone are still empty");
  assert.equal(Core.isEmptyNote(null), false);
});
