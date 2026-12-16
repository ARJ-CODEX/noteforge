/* NoteForge realistic-usage simulation by A.R.J.
   Headless Chromium, offline: a long-term library (800 notes, 40 folders,
   many tags), everyday journeys (create/edit/checklist/search/filter/sort/
   layout/archive/trash/duplicate), export + import round-trip, password
   lock/unlock/auto-lock, rotation with the editor open, reload and
   page-close ("process death") equivalents, zero network requests. */
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire("/home/hatch/workspace/app-audit/tools/package.json");
const { chromium } = require("playwright-core");
const exeDir = fs.readdirSync(process.env.HOME + "/.cache/ms-playwright")
  .filter((d) => d.startsWith("chromium_headless_shell")).sort().pop();
const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/${exeDir}/chrome-headless-shell-linux64/chrome-headless-shell`,
  args: ["--no-sandbox"]
});
const errors = [];
const requests = [];
const noOverflow = async (page, label) => {
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
    true, "overflow: " + label);
};
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.setOffline(true); /* the app must be fully usable offline */
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  page.on("request", (r) => requests.push(r.url()));
  await page.goto("file:///home/hatch/workspace/noteforge/index.html",
    { waitUntil: "load" });
  await page.waitForTimeout(400);

  /* Long-term library: 800 notes across 40 folders with tags/checklists. */
  await page.evaluate(() => {
    const folders = Array.from({ length: 40 }, (_, i) => ({
      id: "folder_" + i, name: "Folder " + i, color: "gold" }));
    const words = ["budget", "garden", "travel", "recipe", "meeting", "idea"];
    const notes = Array.from({ length: 800 }, (_, i) => ({
      id: "seed_" + i, title: words[i % 6] + " note " + i,
      body: "Details about " + words[i % 6] + " item " + i + ". " +
        "Remember the gold plan and the coffee.".repeat(3),
      tags: [words[i % 6], "tag" + (i % 25)],
      checklist: [{ id: "c" + i, text: "follow up " + i, done: i % 3 === 0 }],
      color: ["onyx", "gold", "crimson"][i % 3],
      folderId: "folder_" + (i % 40), pinned: i % 100 === 0,
      createdAt: 1700000000000 + i * 1000, updatedAt: 1700000000000 + i * 2000
    }));
    localStorage.setItem("noteforge.v1", JSON.stringify(
      { version: 1, folders, notes,
        settings: { sort: "updated", layout: "grid", reduceMotion: false } }));
  });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".note-card");
  await page.waitForTimeout(300);
  assert.ok(await page.locator(".note-card").count() <= 121, "render cap");

  /* Everyday journey: create a rich note through the UI. */
  await page.click("#fab");
  await page.waitForSelector("#editor:not([hidden])");
  await page.fill("#noteTitle", "Weekend journey plan");
  await page.fill("#noteBody", "## Saturday\nDrive to the **lake** with coffee.");
  await page.fill("#checkAddInput", "Pack coffee");
  await page.click('#checkAddForm button[type="submit"]');
  await page.fill("#checkAddInput", "Book the boat");
  await page.click('#checkAddForm button[type="submit"]');
  await page.click(".check-item [data-toggle]");
  await page.fill("#noteTags", "journey, weekend");
  await page.selectOption("#noteFolder", "folder_3");
  await page.click('#colorRow [data-color="crimson"]');
  await page.click("#editorPin");
  /* Rotation with the editor open and unsaved-looking text. */
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(350);
  assert.equal(await page.inputValue("#noteTitle"), "Weekend journey plan");
  assert.match(await page.inputValue("#noteBody"), /lake/);
  await noOverflow(page, "landscape editor");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  await page.click("#editorBack");
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/);

  /* Search, folder filter, tag filter, sort, layout. */
  await page.fill("#searchInput", "journey lake");
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/);
  assert.doesNotMatch(await page.textContent("#notes"), /budget note 0/);
  await page.click("#searchClear");
  await page.waitForTimeout(350);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-folder="folder_3"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#viewTitle"), /Folder 3/);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-tag="journey"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/);
  await page.click('[data-clear="tag"]');
  await page.waitForTimeout(350);
  await page.selectOption("#sortSelect", "title");
  await page.waitForTimeout(350);
  await page.click("#layoutBtn");
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() =>
    document.getElementById("notes").className), "list");

  /* Reload ("process death" equivalent): library, sort, layout survive. */
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".note-card");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() =>
    document.getElementById("sortSelect").value), "title");
  assert.equal(await page.evaluate(() =>
    document.getElementById("notes").className), "list");
  await page.fill("#searchInput", "Weekend journey");
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/);
  await page.click("#searchClear");
  await page.waitForTimeout(350);
  await page.click("#layoutBtn"); /* back to grid */
  await page.waitForTimeout(300);
  await page.selectOption("#sortSelect", "updated");
  await page.waitForTimeout(300);

  /* Edit immediately before reload: autosave/pagehide must keep the text. */
  await page.click("#fab");
  await page.waitForSelector("#editor:not([hidden])");
  await page.fill("#noteTitle", "Typed then killed");
  await page.fill("#noteBody", "unique-survival-text-12345");
  await page.reload({ waitUntil: "load" }); /* no debounce wait */
  await page.waitForSelector(".note-card");
  await page.waitForTimeout(300);
  await page.fill("#searchInput", "unique-survival-text-12345");
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Typed then killed/,
    "note typed right before reload survives");
  await page.click("#searchClear");
  await page.waitForTimeout(350);

  /* Duplicate, archive, trash, restore through card menus. */
  await page.fill("#searchInput", "Typed then killed");
  await page.waitForTimeout(500);
  await page.click(".note-card [data-menu]");
  await page.waitForSelector(".sheet");
  await page.click('[data-act="duplicate"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Typed then killed copy/);
  /* Archive the copy, find it in Archive, trash it, restore it. */
  await page.click(".note-card [data-menu]");
  await page.waitForSelector(".sheet");
  await page.click('[data-act="archive"]');
  await page.waitForTimeout(500);
  await page.click("#searchClear");
  await page.waitForTimeout(350);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="archive"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Typed then killed copy/);
  await page.click(".note-card [data-menu]");
  await page.waitForSelector(".sheet");
  await page.click('[data-act="trash"]');
  await page.waitForTimeout(500);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="trash"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Typed then killed copy/);
  await page.click(".note-card [data-menu]");
  await page.waitForSelector(".sheet");
  await page.click('[data-act="restore"]');
  await page.waitForTimeout(500);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="all"]');
  await page.waitForTimeout(450);

  /* Export backup (real download), verify contents, import it back merged. */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#settingsBtn");
  await page.waitForSelector(".sheet");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    page.click('[data-x="export"]')
  ]);
  const backupPath = await download.path();
  const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
  assert.equal(backup.app, "NoteForge");
  assert.ok(backup.notes.length >= 802, "backup holds the library: " +
    backup.notes.length);
  assert.equal(backup.folders.length, 40);
  assert.equal(backup.lock, undefined);
  const [mdDownload] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    page.click('[data-x="exportMd"]')
  ]);
  const md = fs.readFileSync(await mdDownload.path(), "utf8");
  assert.match(md, /Weekend journey plan/);
  assert.match(md, /Pack coffee/);
  await page.setInputFiles("#importInput", {
    name: "noteforge-backup.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)) });
  await page.waitForSelector('[data-x="merge"]');
  await page.click('[data-x="merge"]');
  await page.waitForTimeout(800);
  const afterMerge = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("noteforge.v1")).notes.length);
  assert.ok(afterMerge >= 1600, "merge doubled the library: " + afterMerge);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".note-card");
  await page.waitForTimeout(300);

  /* Password lock over the large library: enable, auto-lock on hide,
     wrong password, unlock, data intact, storage encrypted. */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#settingsBtn");
  await page.waitForSelector("#lockNew");
  await page.click('[data-kind="password"]');
  await page.fill("#lockNew", "correct horse battery");
  await page.fill("#lockConfirm", "correct horse battery");
  await page.selectOption("#autoLockSel", "0");
  await page.click('[data-x="enableLock"]');
  await page.waitForFunction(() =>
    document.querySelector("#settingsStatus")?.textContent.includes("App lock is on"),
    null, { timeout: 30000 });
  const storedLocked = await page.evaluate(() =>
    localStorage.getItem("noteforge.v1"));
  assert.ok(!storedLocked.includes("Weekend journey plan"),
    "encrypted storage hides note text");
  assert.match(storedLocked, /PBKDF2-HMAC-SHA-256/);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(450);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden",
      { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForSelector("#lockOverlay:not([hidden])", { timeout: 15000 });
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden",
      { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.fill("#lockSecret", "wrong password here");
  await page.click("#lockUnlockBtn");
  await page.waitForFunction(() =>
    document.querySelector("#lockError")?.textContent.includes("Incorrect password"),
    null, { timeout: 30000 });
  await page.fill("#lockSecret", "correct horse battery");
  await page.click("#lockUnlockBtn");
  await page.waitForFunction(() =>
    document.querySelector("#lockOverlay")?.hidden === true,
    null, { timeout: 30000 });
  await page.fill("#searchInput", "Weekend journey");
  await page.waitForTimeout(600);
  assert.match(await page.textContent("#notes"), /Weekend journey plan/,
    "library intact after lock/unlock");
  await page.click("#searchClear");
  await page.waitForTimeout(350);

  /* Close the page and reopen in the same profile ("process death"):
     the lock must greet us and the data must still unlock. */
  await page.close();
  const page2 = await ctx.newPage();
  page2.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page2.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  page2.on("request", (r) => requests.push(r.url()));
  await page2.goto("file:///home/hatch/workspace/noteforge/index.html",
    { waitUntil: "load" });
  await page2.waitForSelector("#lockOverlay:not([hidden])", { timeout: 15000 });
  await page2.fill("#lockSecret", "correct horse battery");
  await page2.click("#lockUnlockBtn");
  await page2.waitForFunction(() =>
    document.querySelector("#lockOverlay")?.hidden === true,
    null, { timeout: 30000 });
  await page2.waitForSelector(".note-card");
  assert.ok(await page2.locator(".note-card").count() > 0);
  await noOverflow(page2, "home after reopen");
  await ctx.close();

  const network = requests.filter((u) => !/^(file:|blob:|data:)/.test(u));
  assert.deepEqual(network, [], "zero network requests: " + network.join(","));
  assert.deepEqual(errors, [], "console/page errors: " + errors.join(" | "));
  console.log("JOURNEY OK: offline 800-note/40-folder library, create/edit/" +
    "checklist/tags/folder/color/pin, rotation in editor, search/folder/tag " +
    "filters, sort+layout persist across reload, typed-then-reloaded note " +
    "survives, duplicate/archive/trash/restore, backup+Markdown export downloads verified, merge " +
    "import, password lock + auto-lock on hide + wrong/right unlock over " +
    "large library, page close/reopen keeps lock+data, zero network requests");
} finally {
  await browser.close();
}
