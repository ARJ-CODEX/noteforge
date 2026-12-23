/* NoteForge round-3 MiniMax regression tests by A.R.J.
   B1: backup import picked while auto-lock "when hidden" locked the
   app during the system file picker must queue behind the lock and
   present after unlock, never as a live sheet over the lock screen.
   B2: build.py must assert staged and in-APK asset hashes vs source. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const app = read("app.js");

test("B1 importSheet queues while locked instead of opening over lock", () => {
  const at = app.indexOf("function importSheet(parsed)");
  const body = app.slice(at, app.indexOf("const sm = parsed.summary;", at));
  assert.match(body, /if \(lockEnvelope && !lockKey\) \{/);
  assert.match(body, /pendingImport = parsed;/);
  assert.match(body, /Unlock NoteForge to finish importing this backup\./);
  assert.match(body, /return;/);
});

test("B1 queued import is presented after successful unlock", () => {
  const at = app.indexOf("async function tryUnlock()");
  const body = app.slice(at, app.indexOf("} catch (e) {", at));
  assert.match(body, /lockKey = result\.key;/);
  assert.match(body, /if \(pendingImport\) importSheet\(pendingImport\);/);
  assert.ok(body.indexOf("hideLock();") <
    body.indexOf("importSheet(pendingImport)"));
});

test("B1 pendingImport cleared on unlocked->locked and on erase", () => {
  const at = app.indexOf("function lockNow()");
  const body = app.slice(at, app.indexOf("function onHidden()", at));
  assert.match(body, /if \(lockKey\) pendingImport = null;/);
  assert.match(app, /pendingImport = null;\s+state = Core\.defaultState\(\);\s+hideLock\(\); renderHome\(\); renderDrawer\(\);\s+toast\("Locked data erased"\);/);
});

test("B2 build.py asserts staged and shipped asset hashes", () => {
  const build = read("android/build.py");
  assert.match(build, /staged asset differs from source/);
  assert.match(build, /APK asset differs from source/);
  assert.match(build, /hashlib\.sha256\(z\.read\("assets\/" \+ name\)\)/);
});
