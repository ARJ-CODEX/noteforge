/* NoteForge heavy tests by A.R.J: hostile import, security, stress,
   performance budgets. Run with the unit suite: node --test "tests/*.test.mjs" */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");

test("hostile ids cannot corrupt folder counts (prototype keys)", () => {
  const s = Core.normalizeState({
    folders: [{ id: "constructor", name: "A" }, { id: "__proto__", name: "B" },
              { id: "toString", name: "C" }],
    notes: [{ id: "n1", title: "x", folderId: "constructor" },
            { id: "n2", title: "y", folderId: "__proto__" },
            { id: "n3", title: "z", folderId: "toString" },
            { id: "n4", title: "w" }]
  });
  const counts = Core.folderCounts(s);
  assert.equal(counts["constructor"], 1);
  assert.equal(counts["__proto__"], 1);
  assert.equal(counts["toString"], 1);
  assert.equal(counts[""], 1);
  assert.equal({}.polluted, undefined);
});

test("single-line fields strip newlines, controls, and bidi overrides", () => {
  const s = Core.normalizeState({
    folders: [{ id: "f", name: "Work\n## Injected\u202Eevil" }],
    notes: [{ id: "n", title: "Title\n# Injected\u202E", folderId: "f",
      body: "keep\nlines\tand\u202Edrop bidi",
      checklist: [{ id: "i", text: "task\n- [x] fake done" }] }]
  });
  assert.doesNotMatch(s.folders[0].name, /[\n\u202E]/);
  assert.doesNotMatch(s.notes[0].title, /[\n\u202E]/);
  assert.doesNotMatch(s.notes[0].checklist[0].text, /\n/);
  assert.match(s.notes[0].body, /keep\nlines/);
  assert.doesNotMatch(s.notes[0].body, /\u202E/);
  const md = Core.noteToMarkdown(
    { title: "A\n# B", body: "", checklist: [{ text: "x\n- [x] y", done: false }],
      tags: [], updatedAt: Date.now() }, "F\n## G");
  assert.doesNotMatch(md, /^# B$/m);
  assert.doesNotMatch(md, /^## G$/m);
  assert.doesNotMatch(md, /^- \[x\] y$/m);
});

test("hostile import variants: proto keys, future version, wrong shapes", () => {
  const proto = '{"app":"NoteForge","version":1,"__proto__":{"polluted":1},' +
    '"notes":[{"id":"n","title":"t","__proto__":{"polluted":1}}],"folders":[]}';
  const parsed = Core.parseImport(proto);
  assert.equal(parsed.ok, true);
  assert.equal({}.polluted, undefined);
  assert.doesNotMatch(JSON.stringify(parsed.state), /polluted/);
  assert.equal(Core.parseImport(JSON.stringify(
    { app: "NoteForge", version: 999, notes: [] })).ok, false);
  assert.equal(Core.parseImport(JSON.stringify(
    { app: "NoteForge", version: 1, notes: {}, folders: [] })).ok, false);
  assert.equal(Core.parseImport("[]").ok, false);
  assert.equal(Core.parseImport("null").ok, false);
  assert.equal(Core.parseImport("[".repeat(100000)).ok, false);
  /* Millions of invalid tags must not be scanned one by one. */
  const manyInvalid = Array(2000000).fill("!!!");
  const started = Date.now();
  assert.deepEqual(Core.normalizeTags(manyInvalid), []);
  assert.ok(Date.now() - started < 1000, "tag scan is bounded");
});

test("markdown: code spans are literal, no link/image/script injection", () => {
  const html = Core.renderMarkdown(
    "`**not bold**` and **bold**\n[x](javascript:alert(1))\n" +
    "![x](data:text/html;base64,AA)\n<svg onload=alert(1)>\n" +
    "**<img src=x onerror=alert(1)>**");
  assert.match(html, /<code>\*\*not bold\*\*<\/code>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.doesNotMatch(html, /<a |<img|<svg|href=/);
  assert.match(html, /&lt;svg/);
});

test("applyFormat and search tolerate hostile arguments", () => {
  const r = Core.applyFormat("hello", NaN, undefined, "bold");
  assert.ok(Number.isFinite(r.start) && Number.isFinite(r.end));
  assert.ok(Core.searchTokens("x".repeat(1000000))[0].length <= 200);
  assert.ok(Core.searchTokens(Array(100).fill("word").join(" ")).length <= 12);
});

test("truncation never leaves a lone surrogate", () => {
  const n = Core.normalizeNote(
    { title: "a".repeat(199) + "😀😀", body: "b".repeat(199999) + "😀" },
    new Set(), null);
  assert.doesNotMatch(n.title, /[\uD800-\uDBFF]$/);
  assert.doesNotMatch(n.body, /[\uD800-\uDBFF]$/);
});

test("lock envelope validation rejects tampered shapes, unlock errors are friendly", async () => {
  const bad = [
    { app: "NoteForge", lockVersion: 1, kind: "pin", salt: "!!!", iv: "AAAA", data: "AAAA" },
    { app: "NoteForge", lockVersion: 1, kind: "pin", salt: "AAAA", iv: "!!!", data: "AAAA" },
    { app: "NoteForge", lockVersion: 1, kind: "pin", salt: "A".repeat(10000),
      iv: "AAAA", data: "AAAA" },
    { app: "NoteForge", lockVersion: 1, kind: "admin", salt: "AAAA", iv: "AAAA", data: "AAAA" }
  ];
  for (const env of bad) {
    assert.equal(Core.isLockEnvelope(env), false);
    await assert.rejects(() => Core.unlockEnvelope(env, "2468"), /damaged|Incorrect/);
  }
  assert.ok(Core.LOCK_ITERATIONS >= 600000, "PBKDF2 work factor meets current guidance");
  const created = await Core.createLockEnvelope("2468", "pin", "secret payload", 99999);
  assert.equal(created.envelope.autoLockMinutes, 5);
  const opened = await Core.unlockEnvelope(created.envelope, "2468");
  assert.equal(opened.plaintext, "secret payload");
  await assert.rejects(
    () => Core.unlockEnvelope(created.envelope, "x".repeat(100000)), /Incorrect PIN/);
});

test("stress: 5000 notes search/preview/export stay within budget", () => {
  const notes = [];
  for (let i = 0; i < 5000; i++) {
    notes.push(Core.normalizeNote({
      id: "n" + i, title: "Note " + i + " gold",
      body: "lorem ipsum gold plan ".repeat(90),
      tags: ["work"], checklist: [{ id: "i" + i, text: "task gold", done: false }],
      createdAt: 1000 + i, updatedAt: 2000 + i
    }, new Set(), null));
  }
  Core.searchNotes(notes, "gold plan"); /* warm the lowercase cache */
  let started = Date.now();
  let result;
  for (let k = 0; k < 20; k++) result = Core.searchNotes(notes, "gold plan");
  const perQuery = (Date.now() - started) / 20;
  assert.equal(result.length, 5000);
  assert.ok(perQuery < 250, "search " + perQuery.toFixed(1) + "ms/query at 5000 notes");
  started = Date.now();
  for (const n of notes.slice(0, 500)) Core.previewText(n);
  assert.ok(Date.now() - started < 3000, "previewText for 500 notes is bounded");
  const state = Core.normalizeState({ notes });
  started = Date.now();
  const exported = Core.exportState(state);
  assert.ok(Date.now() - started < 8000, "export of 5000 notes");
  assert.equal(Core.parseImport(exported).summary.notes, 5000);
  /* One maximum-size note: word count and markdown stay bounded. */
  const big = Core.normalizeNote({ title: "big", body: "word ".repeat(40000) },
    new Set(), null);
  assert.equal(Core.wordCount(big), 40001);
  started = Date.now();
  const html = Core.renderMarkdown(
    Array.from({ length: 5000 }, (_, i) => "- item " + i + " **bold**").join("\n"));
  assert.ok(html.length > 100000);
  assert.ok(Date.now() - started < 5000, "markdown render of 5000 lines");
});

test("merge/replace limits: caps hold at maximum library size", () => {
  const current = Core.normalizeState({ notes: Array.from(
    { length: Core.LIMITS.notes }, (_, i) => ({ id: "n" + i, title: "t" + i })) });
  const imported = Core.normalizeState({ notes: [{ id: "x", title: "new" }] });
  const merged = Core.mergeImport(current, imported);
  assert.equal(merged.added, 0);
  assert.equal(merged.state.notes.length, Core.LIMITS.notes);
});
