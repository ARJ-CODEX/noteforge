/* Pre-dump hardening behavioral tests by A.R.J.
   Android export false-success matrix: native bridge outcome, honest
   cancel/failure, busy guard, Capacitor Filesystem+Share files:[uri]
   (never url), no-native-save honesty, browser fallback, lockfile and
   .gitignore presence, export/import cap round-trip. */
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

function browserEnv(win) {
  let clicked = null;
  const env = { window: win, Blob, URL, setTimeout: () => 0,
    document: { createElement: () => (clicked = { click() { this.clicked = true; }, remove() {} }),
      body: { appendChild() {} } } };
  return { env, get clicked() { return clicked; } };
}

test("native bridge: success only after callback, cancel honest, busy guarded", async () => {
  const win = {};
  let calls = 0;
  win.NoteForgeNative = { saveText: () => { calls++; } };
  const b = browserEnv(win);
  const p1 = Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  const busy = await Core.saveTextFile(b.env, "y.json", "application/json", "{}");
  assert.equal(busy.busy, true);
  win.__noteforgeSaved(false);
  assert.deepEqual(await p1, { ok: false, cancelled: true, reason: "cancelled" });
  const p2 = Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  win.__noteforgeSaved(true);
  assert.equal((await p2).ok, true);
  assert.equal(calls, 2);
  assert.equal(b.clicked, null, "blob download never used with native bridge");
});

test("native bridge throwing is failure, never blob fallthrough success", async () => {
  const win = { NoteForgeNative: { saveText: () => { throw new Error("boom"); } } };
  const b = browserEnv(win);
  const r = await Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  assert.equal(r.ok, false); assert.equal(r.reason, "failed");
  assert.equal(b.clicked, null);
});

test("native shell without save bridge fails honestly (no-native-save)", async () => {
  const b = browserEnv({ NoteForgeNative: { exitApp() {} } });
  const r = await Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  assert.deepEqual(r, { ok: false, reason: "no-native-save" });
  assert.equal(b.clicked, null);
});

test("Capacitor: Filesystem CACHE write + Share files:[uri], cancel unconfirmed", async () => {
  let shared = null, written = null;
  const win = { Capacitor: { Plugins: {
    Filesystem: { writeFile: async (o) => { written = o; return { uri: "content://cache/x" }; },
      deleteFile: async () => {} },
    Share: { share: async (o) => { shared = o; } } } } };
  const r = await Core.saveTextFile(browserEnv(win).env, "x.json", "application/json", "{}");
  assert.equal(r.ok, true);
  assert.equal(written.directory, "CACHE"); assert.equal(written.encoding, "utf8");
  assert.deepEqual(shared.files, ["content://cache/x"]);
  assert.equal(shared.url, undefined, "never Share url for a file");
  win.Capacitor.Plugins.Share.share = async () => { throw new Error("Share canceled"); };
  const c = await Core.saveTextFile(browserEnv(win).env, "x.json", "application/json", "{}");
  assert.equal(c.ok, false); assert.equal(c.cancelled, true); assert.equal(c.unconfirmed, true);
});

test("browser fallback downloads; oversize refused before any path", async () => {
  const b = browserEnv({});
  const r = await Core.saveTextFile(b.env, "x.json", "application/json", "{}");
  assert.equal(r.ok, true); assert.equal(b.clicked.clicked, true);
  const big = await Core.saveTextFile(browserEnv({ NoteForgeNative: { saveText: () => {} } }).env,
    "x.json", "application/json", "x".repeat(40 * 1024 * 1024 + 1));
  assert.equal(big.reason, "too-large");
});

test("lockfile + .gitignore: npm ci inputs present, secrets/build ignored", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const pkg = JSON.parse(read("package.json"));
  assert.equal(lock.name, pkg.name); assert.equal(lock.version, pkg.version);
  const gi = read(".gitignore");
  for (const pat of ["node_modules/", ".env", "*.keystore", "*.key", "android/build/"])
    assert.ok(gi.includes(pat), pat);
});

test("app wiring uses saveTextFile and never toasts export success inline", () => {
  const app = read("app.js");
  assert.ok(app.includes("Core.saveTextFile"));
  assert.ok(!/catch[^\n]*fall through/.test(app), "no native-failure blob fallthrough");
});

test("export/import round-trip under cap; over-cap import refused", () => {
  const text = Core.exportState(Core.defaultState());
  assert.ok(text.length <= Core.MAX_BACKUP_CHARS);
  assert.equal(Core.parseImport(text).ok, true);
  assert.equal(Core.parseImport("x".repeat(Core.MAX_BACKUP_CHARS + 1)).ok, false);
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.ok(!/text\.substring\(0, 40000000\)/.test(java), "never silently truncate export");
});

