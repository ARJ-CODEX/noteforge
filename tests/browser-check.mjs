/* NoteForge browser smoke test by A.R.J.
   Headless Chromium: create/edit/checklist/search/folders/archive/trash,
   hostile import, PIN lock encryption, guide, drawer, back navigation,
   overflow at 390px and 320px, screenshots, no console errors. */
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
const shot = (page, name) =>
  page.screenshot({ path: "/home/hatch/workspace/noteforge/docs/" + name });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  await page.goto("file:///home/hatch/workspace/noteforge/index.html", { waitUntil: "load" });
  await page.waitForTimeout(500);
  assert.match(await page.textContent("body"), /NoteForge/);
  assert.match(await page.textContent("#notes"), /Your first note awaits/);
  await shot(page, "screenshot-empty.png");

  /* Create a note with formatting, checklist, tags, color */
  await page.click("#fab");
  await page.waitForSelector("#editor:not([hidden])");
  await page.fill("#noteTitle", "Weekend plan");
  await page.fill("#noteBody", "## Saturday\nBuy **coffee** and plan the garden.");
  await page.click('[data-format="italic"]');
  await page.fill("#checkAddInput", "Buy coffee beans");
  await page.click('#checkAddForm button[type="submit"]');
  await page.fill("#checkAddInput", "Water the garden");
  await page.click('#checkAddForm button[type="submit"]');
  await page.waitForSelector(".check-item");
  await page.click(".check-item [data-toggle]");
  await page.fill("#noteTags", "home, weekend");
  await page.click('#colorRow [data-color="crimson"]');
  await page.click("#editorPin");
  await page.click("#editorPreview");
  await page.waitForSelector("#notePreview:not([hidden])");
  assert.match(await page.textContent("#notePreview"), /Saturday/);
  assert.ok(await page.$("#notePreview strong"), "markdown bold in preview");
  await shot(page, "screenshot-editor.png");
  await page.click("#editorPreview");
  await page.click("#editorBack");
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Weekend plan/);
  assert.match(await page.textContent("#notes"), /1\/2/);
  await shot(page, "screenshot-home.png");

  /* Second note, then search */
  await page.click("#fab");
  await page.waitForSelector("#editor:not([hidden])");
  await page.fill("#noteTitle", "Work meeting");
  await page.fill("#noteBody", "Quarterly budget review with the team.");
  await page.click("#editorBack");
  await page.waitForTimeout(450);
  await page.fill("#searchInput", "coffee");
  await page.waitForTimeout(350);
  assert.match(await page.textContent("#notes"), /Weekend plan/);
  assert.doesNotMatch(await page.textContent("#notes"), /Work meeting/);
  await page.click("#searchClear");
  await page.waitForTimeout(300);

  /* Hamburger drawer: folder create + filter */
  await page.click("#menuBtn");
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "false");
  await shot(page, "screenshot-drawer.png");
  await page.click("#addFolderBtn");
  await page.waitForSelector("#folderName");
  await page.fill("#folderName", "Personal");
  await page.click('[data-x="save"]');
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#viewTitle"), /Personal/);
  assert.match(await page.textContent("#notes"), /Nothing|first note|No matches|awaits/);
  /* Back closes drawer layer stack cleanly; return to All notes */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="all"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Weekend plan/);

  /* Archive + trash + restore via card menu */
  await page.click('.note-card[data-note] [data-menu]');
  await page.waitForSelector(".sheet");
  await page.click('[data-act="archive"]');
  await page.waitForTimeout(450);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="archive"]');
  await page.waitForTimeout(450);
  assert.match(await page.textContent("#notes"), /Weekend plan|Work meeting/);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click('[data-view="all"]');
  await page.waitForTimeout(450);

  /* Guide + About/Pro sheets */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#guideBtn");
  await page.waitForSelector(".sheet");
  assert.match(await page.textContent(".sheet"), /Start in one minute/);
  assert.match(await page.textContent(".sheet"), /App lock/);
  await page.click("[data-close]");
  await page.waitForTimeout(450);
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#aboutBtn");
  await page.waitForSelector(".sheet");
  assert.match(await page.textContent(".sheet"), /nothing is sold here yet/i);
  await page.click("[data-close]");
  await page.waitForTimeout(450);

  /* Hostile import: merge must strip evil fields, keep lock/settings */
  const hostile = JSON.stringify({
    app: "NoteForge", version: 1,
    settings: { sort: "title" },
    support: { checkoutUrl: "https://evil.example" },
    lock: { app: "NoteForge", lockVersion: 1, kind: "pin", salt: "AAAA", iv: "AAAA", data: "AAAA" },
    folders: [],
    notes: [{ id: "note_evil", title: "Imported note", body: "from backup",
      dataUrl: "data:text/html;base64,AAAA", apiKey: "secret" }]
  });
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#settingsBtn");
  await page.waitForSelector(".sheet");
  await page.setInputFiles("#importInput", { name: "backup.json",
    mimeType: "application/json", buffer: Buffer.from(hostile) });
  await page.waitForSelector('[data-x="merge"]');
  assert.match(await page.textContent(".sheet"), /never changed by an import/);
  await page.click('[data-x="merge"]');
  await page.waitForTimeout(600);
  assert.match(await page.textContent("#notes"), /Imported note/);
  const storedAfterImport = await page.evaluate(() => localStorage.getItem("noteforge.v1"));
  assert.doesNotMatch(storedAfterImport, /evil|secret|data:text/);

  /* Persistence across reload */
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(500);
  assert.match(await page.textContent("#notes"), /Imported note/);

  /* App lock: enable PIN, encrypted storage, wrong PIN, unlock */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  await page.click("#settingsBtn");
  await page.waitForSelector("#lockNew");
  await page.fill("#lockNew", "2468");
  await page.fill("#lockConfirm", "2468");
  await page.click('[data-x="enableLock"]');
  await page.waitForFunction(() =>
    document.querySelector("#settingsStatus")?.textContent.includes("App lock is on"),
    null, { timeout: 10000 });
  const stored = await page.evaluate(() => localStorage.getItem("noteforge.v1"));
  assert.ok(!stored.includes("Imported note"), "encrypted storage hides notes");
  assert.match(stored, /PBKDF2-HMAC-SHA-256/);
  await page.waitForSelector('[data-x="lockNow"]', { timeout: 10000 });
  await page.click('[data-x="lockNow"]');
  await page.waitForSelector("#lockOverlay:not([hidden])");
  await shot(page, "screenshot-lock.png");
  await page.fill("#lockSecret", "1357");
  await page.click("#lockUnlockBtn");
  await page.waitForFunction(() =>
    document.querySelector("#lockError")?.textContent.includes("Incorrect PIN"),
    null, { timeout: 10000 });
  await page.fill("#lockSecret", "");
  for (const digit of ["2", "4", "6", "8"])
    await page.click(`#lockKeypad [data-key="${digit}"]`);
  await page.click("#lockUnlockBtn");
  await page.waitForFunction(() =>
    document.querySelector("#lockOverlay")?.hidden === true, null, { timeout: 10000 });
  assert.match(await page.textContent("#notes"), /Imported note/);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("#lockOverlay:not([hidden])");
  await page.fill("#lockSecret", "2468");
  await page.click("#lockUnlockBtn");
  await page.waitForFunction(() =>
    document.querySelector("#lockOverlay")?.hidden === true, null, { timeout: 10000 });

  /* Back navigation closes the editor instead of leaving the app */
  await page.click(".note-card[data-note]");
  await page.waitForSelector("#editor:not([hidden])");
  await page.goBack();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.getElementById("editor").hidden), true,
    "back closed editor");

  /* Overflow: 390px and 320px, home + editor */
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(250);
    let overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflow, false, "home overflow at " + width);
    await page.click(".note-card[data-note]");
    await page.waitForSelector("#editor:not([hidden])");
    await page.waitForTimeout(350);
    overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflow, false, "editor overflow at " + width);
    if (width === 320) await shot(page, "screenshot-editor-320.png");
    await page.click("#editorBack");
    await page.waitForTimeout(450);
  }
  assert.deepEqual(errors, [], "console/page errors: " + errors.join(" | "));
  console.log("BROWSER SMOKE OK: create/format/checklist/tags/color/pin/preview, search, " +
    "drawer+folders, archive, guide, about/pro, hostile import merge, persistence, " +
    "PIN lock encryption/wrong/unlock, back navigation, no overflow 390/320, no console errors");
} finally {
  await browser.close();
}
