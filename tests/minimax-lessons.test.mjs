/* MiniMax-lesson regression tests for NoteForge by A.R.J.
   Locks the lessons that string-only checks missed elsewhere:
   dex completeness including anonymous $ classes (parsed from the
   release APK's class_defs, not from dex string references),
   relative manifest component expansion (.MainActivity),
   predictive-back registration, icon pixels (no white, mask-safe
   launcher frame), strict CSP with CSSOM-only dynamic styles,
   back-dialog re-entry, and onDestroy worker/WebView cleanup.
   Pixel/dex assertions use measured values, never eyeballing. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const manifest = read("android/AndroidManifest.xml");
const pkg = manifest.match(/package="([^"]+)"/)[1];
const version = manifest.match(/android:versionName="([^"]+)"/)[1];

/* ---- minimal ZIP reader (stored + deflate), enough for an APK ---- */
function zipEntries(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  assert.ok(eocd >= 0, "APK has an end-of-central-directory record");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(off), 0x02014b50, "central directory entry");
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);
    const dataOff = localOff + 30 + buf.readUInt16LE(localOff + 26) +
      buf.readUInt16LE(localOff + 28);
    const comp = buf.subarray(dataOff, dataOff + compSize);
    out.set(name, method === 0 ? Buffer.from(comp)
      : zlib.inflateRawSync(comp));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* ---- dex class_defs: classes actually defined, not merely named ---- */
function dexDefinedClasses(dex) {
  assert.equal(dex.toString("latin1", 0, 4), "dex\n", "dex magic");
  const u32 = (o) => dex.readUInt32LE(o);
  const uleb = (o) => {
    let r = 0, shift = 0;
    for (;;) { const b = dex[o++]; r |= (b & 0x7f) << shift;
      if (!(b & 0x80)) return [r, o]; shift += 7; }
  };
  const strings = [];
  for (let i = 0; i < u32(56); i++) {
    let o = u32(u32(60) + 4 * i);
    o = uleb(o)[1]; /* skip utf16 length prefix */
    const end = dex.indexOf(0, o);
    strings.push(dex.toString("utf8", o, end));
  }
  const types = [];
  for (let i = 0; i < u32(64); i++) types.push(strings[u32(u32(68) + 4 * i)]);
  const defs = new Set();
  for (let i = 0; i < u32(96); i++) defs.add(types[u32(u32(100) + 32 * i)]);
  return defs;
}

function releaseApk(t) {
  const dir = path.join(root, "release");
  if (!fs.existsSync(dir)) {
    t.skip("release/ absent in a source checkout; APK dex checks run when a release APK is present");
    return null;
  }
  const name = fs.readdirSync(dir)
    .find((n) => n.endsWith(".apk") && n.includes("-" + version + "-"));
  if (!name) {
    t.skip("release APK for manifest version " + version + " not present in this checkout");
    return null;
  }
  return path.join(dir, name);
}

function apkDefinedClasses(t) {
  const apk = releaseApk(t);
  if (!apk) return null;
  const entries = zipEntries(apk);
  const defs = new Set();
  for (const [name, data] of entries)
    if (/^classes\d*\.dex$/.test(name))
      for (const c of dexDefinedClasses(data)) defs.add(c);
  assert.ok(defs.size > 0, "release APK defines classes");
  return defs;
}

/* ---- minimal PNG decoder: 8-bit RGBA, non-interlaced (our icons) ---- */
function pngPixels(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.toString("latin1", 1, 4), "PNG", file + " is a PNG");
  let off = 8, width = 0, height = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      assert.equal(data[8], 8, file + " bit depth 8");
      assert.equal(data[9], 6, file + " RGBA");
      assert.equal(data[12], 0, file + " non-interlaced");
    } else if (type === "IDAT") idat.push(data);
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4, px = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b),
      pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b
        : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      px[y * stride + x] = (row[x] + pred) & 0xff;
    }
  }
  return { width, height, px };
}

function iconStats(rel) {
  const { width, height, px } = pngPixels(path.join(root, rel));
  // Maskable icons are fully opaque on the brand #0b0b0f background, so the
  // artwork frame is measured as pixels that differ from that corner fill.
  const opaqueBg = px[3] > 10;
  const bg = [px[0], px[1], px[2]];
  let nearWhite = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (px[i + 3] <= 10) continue;
    if (px[i] >= 230 && px[i + 1] >= 230 && px[i + 2] >= 230) nearWhite++;
    if (opaqueBg &&
      Math.abs(px[i] - bg[0]) <= 24 &&
      Math.abs(px[i + 1] - bg[1]) <= 24 &&
      Math.abs(px[i + 2] - bg[2]) <= 24) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const cornerAlpha = [0, width - 1, (height - 1) * width,
    height * width - 1].map((p) => px[p * 4 + 3]);
  return { width, nearWhite, cornerAlpha,
    frame: (maxX - minX + 1) / width };
}

test("dex completeness: every compiled class incl. anonymous $ is defined", (t) => {
  const defs = apkDefinedClasses(t);
  if (!defs) return;
  const anon = [...defs].filter((c) => /\$\d/.test(c));
  assert.ok(anon.length >= 4,
    "anonymous inner classes defined in dex, got " + anon.join(","));
  const classesDir = path.join(root, "android/build/classes");
  if (!fs.existsSync(classesDir)) {
    t.skip("android/build/classes absent (fresh checkout): compiled-vs-dex " +
      "set equality not verified here; build.py asserts it at build time");
    return;
  }
  const compiled = new Set();
  for (const rel of fs.readdirSync(classesDir, { recursive: true }))
    if (String(rel).endsWith(".class"))
      compiled.add("L" + String(rel).slice(0, -6).split(path.sep).join("/") + ";");
  assert.ok(compiled.size >= 4, "compiled classes present");
  assert.deepEqual([...compiled].filter((c) => !defs.has(c)), [],
    "compiled classes missing from dex (real-device NoClassDefFoundError)");
  assert.deepEqual([...defs].filter((c) => !compiled.has(c) && !c.includes("$$")),
    [], "dex extras must be d8 synthetic $$ classes only");
  const build = read("android/build.py");
  assert.match(build, /rglob\("\*\.class"\)/,
    "build dexes a recursive *.class glob, not a hand-listed set");
});

test("relative manifest components expand into dex-defined classes", (t) => {
  const defs = apkDefinedClasses(t);
  if (!defs) return;
  const names = [...manifest.matchAll(
    /<(?:activity|activity-alias|service|receiver|provider)\b[^>]*android:name="([^"]+)"/g)]
    .map((m) => m[1]);
  assert.ok(names.length >= 1, "manifest declares components");
  for (const name of names) {
    const expanded = name.startsWith(".") ? pkg + name
      : name.includes(".") ? name : pkg + "." + name;
    assert.ok(defs.has("L" + expanded.replaceAll(".", "/") + ";"),
      name + " expands to " + expanded + " and is defined in dex");
  }
  assert.match(manifest, /android:enableOnBackInvokedCallback="true"/,
    "predictive back enabled in manifest");
});

test("launcher icon pixels: no white, transparent corners, mask-safe frame", () => {
  const launcher = iconStats("android/res/mipmap-xxxhdpi/ic_launcher.png");
  assert.equal(launcher.nearWhite, 0, "launcher has no white/off-white");
  assert.deepEqual(launcher.cornerAlpha, [0, 0, 0, 0],
    "launcher corners transparent (no white box behind the frame)");
  assert.ok(launcher.frame >= 0.55 && launcher.frame <= 0.80,
    "launcher frame " + launcher.frame.toFixed(3) +
    " of canvas stays inside circle/squircle masks (~75% law)");
  for (const rel of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"])
    assert.equal(iconStats(rel).nearWhite, 0, rel + " has no white/off-white");
});

/* Measured 2026-12-17: icon frame 0.832, maskable frame 0.730. */
test("maskable icon is inset further than the plain icon", () => {
  const icon = iconStats("icon-512.png");
  const maskable = iconStats("icon-maskable-512.png");
  assert.ok(maskable.frame < icon.frame && maskable.frame <= 0.80,
    "maskable frame " + maskable.frame.toFixed(3) +
    " must be < icon frame " + icon.frame.toFixed(3) + " and <= 0.80");
});

test("round launcher icon declared, shipped, and mask-safe", () => {
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_launcher_round"/);
  const round = iconStats("android/res/mipmap-xxxhdpi/ic_launcher_round.png");
  assert.equal(round.nearWhite, 0, "round icon has no white/off-white");
  assert.deepEqual(round.cornerAlpha, [0, 0, 0, 0],
    "round icon corners transparent");
  assert.ok(round.frame >= 0.55 && round.frame <= 0.80,
    "round frame " + round.frame.toFixed(3) + " inside launcher masks");
});

test("strict CSP: dynamic styles go through CSSOM, never inline attributes", () => {
  const html = read("index.html"), app = read("app.js");
  assert.match(html, /style-src 'self'/, "CSP pins style-src to self");
  assert.ok(!html.includes("unsafe-inline"), "CSP never weakened");
  assert.ok(!/\sstyle\s*=/.test(html), "no inline style= in index.html");
  assert.ok(!/setAttribute\(\s*["']style["']/.test(app),
    "no setAttribute('style', ...) which CSP style-src-attr blocks");
  assert.ok(!/style\s*=\s*\\?["']/.test(app),
    "no style= attributes built into innerHTML strings");
  /* The back dialog is styled only via CSSOM (style.cssText), which CSP
     does not block; a computed-style browser check must still prove it
     renders (see browser-check gap in the audit report). */
  assert.match(app, /arj-back-dialog[\s\S]{0,400}style\.cssText/,
    "back dialog styled via CSSOM under strict CSP");
  /* Checklist progress bars: width via CSSOM from data-w, never an
     inline style attribute (the CSP computed-style lesson). A browser
     check must still assert the computed width is not stuck at 100%. */
  assert.match(app, /el\.style\.width = el\.dataset\.w \+ "%"/,
    "progress width set via CSSOM, not a blocked inline attribute");
});

test("back dialog re-entry, focus, timer flush, traversal, zombie cleanup", () => {
  const app = read("app.js");
  const java = read("android/src/com/arj/noteforge/MainActivity.java");
  assert.match(app, /if \(dialog\) \{ closeDialog\(\); return "handled"; \}/,
    "second Back closes the dialog instead of stacking or exiting");
  assert.match(app, /function showDialog[\s\S]{0,120}closeDialog\(\);/,
    "showDialog replaces any previous dialog (double-tap safe)");
  assert.match(app, /stay\.focus\(\)/, "Stay receives focus (safe default)");
  assert.match(app, /window\.addEventListener\("pagehide"[\s\S]{0,400}clearTimeout\(saveTimer\); saveTimer = null; save\(\);/,
    "pagehide flushes the pending save and clears timers (no lost edit)");
  assert.match(app, /sheetReturnFocus\.focus\(\)/,
    "sheet close restores focus to its opener");
  assert.match(app, /pendingImport = null;/,
    "pending import state is cleared after merge/replace (no stale replay)");
  assert.match(app, /const fileName = \(s\) =>[\s\S]{0,160}replace\(\/\[\^\\p\{L\}\\p\{N\}\]\+\/gu, "-"\)/,
    "export file names strip path separators/traversal from note titles");
  assert.match(java, /registerOnBackInvokedCallback/,
    "predictive back callback registered");
  const destroy = java.slice(java.indexOf("void onDestroy()"));
  for (const term of ["unregisterOnBackInvokedCallback", "shutdownNow()",
      "pendingSaveText = null", "removeJavascriptInterface", "web.destroy()"])
    assert.ok(destroy.includes(term),
      "onDestroy cleans up " + term + " (no orphaned workers/state)");
});
