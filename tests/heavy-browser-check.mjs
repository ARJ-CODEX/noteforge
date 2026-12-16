/* NoteForge heavy browser check by A.R.J.
   Headless Chromium: large library render cap + search timing, long labels,
   small screens / large-font zoom overflow, touch targets >= 44px, contrast,
   focus trap + focus restore, drawer/sheet/editor keyboard behaviour,
   reduced motion, lock screen at small height, no console errors. */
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
const smallTargets = (page, scope) => page.evaluate((sel) => {
  const root = sel ? document.querySelector(sel) : document;
  return [...root.querySelectorAll("button,input,select,textarea,a[href]")]
    .filter((e) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" &&
        !e.closest("[hidden]") && e.id !== "importInput";
    })
    .map((e) => {
      const r = e.getBoundingClientRect();
      return [e.id || e.className || e.getAttribute("aria-label") ||
        e.textContent.trim().slice(0, 24),
        Math.round(r.width), Math.round(r.height)];
    })
    .filter(([, w, h]) => w < 44 || h < 44);
}, scope || null);
const noOverflow = async (page, label) => {
  const ok = await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
  assert.equal(ok, true, "horizontal overflow: " + label);
};
try {
  const ctx = await browser.newContext({
    viewport: { width: 320, height: 640 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  await page.goto("file:///home/hatch/workspace/noteforge/index.html",
    { waitUntil: "load" });
  await page.waitForTimeout(300);

  /* Seed a large library with long unbroken labels + a prototype-key folder. */
  await page.evaluate(() => {
    const notes = [];
    for (let i = 0; i < 2000; i++) {
      notes.push({ id: "n" + i,
        title: "Note " + i + " " + "Supercalifragilisticexpialidocious".repeat(3),
        body: "gold plan ".repeat(80),
        tags: ["verylongtagwithoutspaces".repeat(2)],
        checklist: [{ id: "i" + i, text: "task gold", done: i % 2 === 0 }],
        color: "gold", folderId: "constructor",
        createdAt: 1000 + i, updatedAt: 2000 + i });
    }
    localStorage.setItem("noteforge.v1", JSON.stringify({ version: 1,
      folders: [{ id: "constructor",
        name: "FolderWithAnExtremelyLongUnbrokenNameThatKeepsGoingAndGoing",
        color: "gold" }],
      notes, settings: { sort: "updated", layout: "grid", reduceMotion: false } }));
  });
  let started = Date.now();
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".note-card");
  await page.waitForTimeout(250);
  const renderMs = Date.now() - started;
  const cardCount = await page.locator(".note-card").count();
  assert.ok(cardCount <= 121, "render is capped, got " + cardCount + " cards");
  assert.ok(renderMs < 6000, "2000-note home renders in " + renderMs + "ms");
  await noOverflow(page, "320px home, long labels");
  assert.deepEqual(await smallTargets(page, "#main"), [],
    "home touch targets >= 44px");
  /* No nested interactive card: opening is a real button. */
  const cardShape = await page.evaluate(() => {
    const c = document.querySelector(".note-card");
    return { role: c.getAttribute("role"), tab: c.tabIndex,
      open: !!c.querySelector("button.card-open"),
      menu: !!c.querySelector("button.card-menu") };
  });
  assert.deepEqual(cardShape, { role: null, tab: -1, open: true, menu: true });
  /* Reduced motion: no entrance delay left behind. */
  const delay = await page.evaluate(() =>
    getComputedStyle(document.querySelectorAll(".note-card")[10]).animationDelay);
  assert.ok(parseFloat(delay) === 0, "reduced-motion animation delay is 0, got " + delay);

  /* Closed drawer must not be reachable by keyboard. */
  await page.evaluate(() => document.body.focus());
  const tabbed = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    tabbed.push(await page.evaluate(() => document.activeElement.id ||
      document.activeElement.className));
  }
  assert.ok(!tabbed.some((x) => /drawerClose|newNoteBtn|nav-item/.test(x)),
    "closed drawer is not tabbable: " + tabbed.join(","));

  /* Search at scale stays responsive and capped; long query cannot overflow. */
  started = Date.now();
  await page.fill("#searchInput", "gold plan");
  await page.waitForTimeout(500);
  assert.ok(Date.now() - started < 4000, "search over 2000 notes");
  assert.ok(await page.locator(".note-card").count() <= 121);
  await page.fill("#searchInput", "x".repeat(180));
  await page.waitForTimeout(500);
  await noOverflow(page, "320px long query chip + empty state");
  await page.click("#searchClear");
  await page.waitForTimeout(350);

  /* Show more reveals the next page of cards. */
  const before = await page.locator(".note-card").count();
  await page.click("[data-show-more]");
  await page.waitForTimeout(300);
  assert.ok(await page.locator(".note-card").count() > before, "show more adds cards");
  await noOverflow(page, "320px after show more");

  /* Opening and closing a note must not re-date it. */
  const updatedBefore = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("noteforge.v1")).notes
      .find((n) => n.id === "n1999").updatedAt);
  await page.evaluate(() =>
    document.querySelector('[data-note="n1999"]').scrollIntoView());
  await page.click('[data-note="n1999"] .card-open');
  await page.waitForSelector("#editor:not([hidden])");
  await page.waitForTimeout(200);
  assert.deepEqual(await smallTargets(page, "#editor"), [],
    "editor touch targets >= 44px");
  await noOverflow(page, "320px editor");
  /* Focus survives checklist toggle and color pick (no drop to body). */
  await page.focus(".check-toggle");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  assert.match(await page.evaluate(() => document.activeElement.className),
    /check-toggle/, "focus stays on checklist toggle");
  await page.focus('.color-dot[data-color="crimson"]');
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  assert.match(await page.evaluate(() => document.activeElement.className),
    /color-dot/, "focus stays on color dot");
  await page.click("#editorBack");
  await page.waitForTimeout(400);
  const updatedAfter = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("noteforge.v1")).notes
      .find((n) => n.id === "n1999").updatedAt);
  assert.ok(updatedAfter >= updatedBefore); /* checklist/color edits do touch */
  const untouched = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("noteforge.v1")).notes
      .find((n) => n.id === "n1995").updatedAt);
  await page.evaluate(() =>
    document.querySelector('[data-note="n1995"]')?.scrollIntoView());
  if (await page.locator('[data-note="n1995"] .card-open').count()) {
    await page.click('[data-note="n1995"] .card-open');
    await page.waitForTimeout(200);
    await page.click("#editorBack");
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() =>
      JSON.parse(localStorage.getItem("noteforge.v1")).notes
        .find((n) => n.id === "n1995").updatedAt), untouched,
      "open+close without edits keeps updatedAt");
  }

  /* Drawer: prototype-key folder shows a real count; Escape closes;
     focus returns to the menu button. */
  await page.click("#menuBtn");
  await page.waitForTimeout(400);
  const folderText = await page.evaluate(() =>
    document.querySelector('[data-folder="constructor"]').textContent);
  assert.doesNotMatch(folderText, /function|object/i);
  assert.match(folderText, /2000/);
  assert.deepEqual(await smallTargets(page, "#drawer"), [],
    "drawer touch targets >= 44px");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "true");
  assert.equal(await page.evaluate(() => document.activeElement.id), "menuBtn",
    "focus returns to menu button");

  /* Sheet: focus is trapped, Escape closes, focus returns to opener. */
  await page.click("#menuBtn");
  await page.waitForTimeout(350);
  await page.click("#settingsBtn");
  await page.waitForSelector(".sheet");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() =>
    !!document.activeElement.closest(".sheet")), true, "sheet receives focus");
  for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() =>
    !!document.activeElement.closest(".sheet")), true, "Tab stays in sheet");
  assert.deepEqual(await smallTargets(page, ".sheet"), [],
    "sheet touch targets >= 44px");
  await noOverflow(page, "320px settings sheet");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => !!document.querySelector(".sheet")),
    false, "Escape closes sheet");

  /* Contrast of key text on its background >= 4.5:1. */
  const contrast = await page.evaluate(() => {
    const lum = (rgb) => {
      const c = rgb.match(/[\d.]+/g).slice(0, 3).map(Number)
        .map((v) => v / 255)
        .map((v) => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const probe = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      /* Composite translucent backgrounds up the tree over the app base;
         for gradients use the first stop. */
      const layers = [];
      let node = el;
      while (node) {
        const style = getComputedStyle(node);
        const grad = style.backgroundImage.match(/rgba?\([\d., ]+\)/);
        const bg = grad ? grad[0] : style.backgroundColor;
        const parts = bg.match(/[\d.]+/g).map(Number);
        if (parts.length >= 3 && (parts[3] === undefined || parts[3] > 0))
          layers.push(parts);
        if (parts[3] === undefined || parts[3] >= 1) break;
        node = node.parentElement;
      }
      let base = [11, 11, 15];
      for (const [r, g, b, a = 1] of layers.reverse())
        base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a),
          b * a + base[2] * (1 - a)];
      return [sel, ratio(getComputedStyle(el).color,
        "rgb(" + base.map(Math.round).join(",") + ")")];
    };
    return [".card-title", ".card-preview", ".card-meta", "#viewSubtitle",
      ".tag-chip", ".folder-chip", "#fab"].map(probe).filter(Boolean);
  });
  for (const [sel, value] of contrast)
    assert.ok(value >= 4.5, sel + " contrast " + value.toFixed(2) + " >= 4.5");

  /* Narrower screen + large-font zoom: still no horizontal overflow. */
  await page.setViewportSize({ width: 280, height: 640 });
  await page.waitForTimeout(300);
  await noOverflow(page, "280px home");
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(() => { document.body.style.zoom = "1.5"; });
  await page.waitForTimeout(300);
  await noOverflow(page, "320px at 150% zoom (large font)");
  await page.evaluate(() => { document.body.style.zoom = ""; });
  await ctx.close();

  /* Lock screen at small height: card scrolls, forgot action reachable,
     keypad targets >= 44px, wrong then right PIN. */
  const ctx2 = await browser.newContext({ viewport: { width: 320, height: 480 } });
  const p2 = await ctx2.newPage();
  p2.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  p2.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  await p2.goto("file:///home/hatch/workspace/noteforge/index.html",
    { waitUntil: "load" });
  await p2.waitForTimeout(300);
  await p2.evaluate(async () => {
    const created = await window.NoteForgeCore.createLockEnvelope("2468", "pin",
      JSON.stringify({ notes: [], folders: [], settings: {} }), 5);
    localStorage.setItem("noteforge.v1", JSON.stringify(created.envelope));
  });
  await p2.reload({ waitUntil: "load" });
  await p2.waitForSelector("#lockOverlay:not([hidden])");
  await p2.waitForTimeout(300);
  assert.deepEqual(await smallTargets(p2, "#lockOverlay"), [],
    "lock touch targets >= 44px");
  const lockScroll = await p2.evaluate(() => {
    const o = document.getElementById("lockOverlay");
    return { overflowY: getComputedStyle(o).overflowY,
      scrollable: o.scrollHeight >= o.clientHeight };
  });
  assert.equal(lockScroll.overflowY, "auto", "lock overlay can scroll");
  await p2.evaluate(() =>
    document.getElementById("lockForgotBtn").scrollIntoView());
  await p2.waitForTimeout(200);
  const forgotVisible = await p2.evaluate(() => {
    const r = document.getElementById("lockForgotBtn").getBoundingClientRect();
    return r.bottom <= innerHeight + 1 && r.top >= -1;
  });
  assert.equal(forgotVisible, true, "forgot action reachable at 320x480");
  await p2.fill("#lockSecret", "1357");
  await p2.click("#lockUnlockBtn");
  await p2.waitForFunction(() =>
    document.querySelector("#lockError")?.textContent.includes("Incorrect PIN"),
    null, { timeout: 15000 });
  await p2.fill("#lockSecret", "2468");
  await p2.click("#lockUnlockBtn");
  await p2.waitForFunction(() =>
    document.querySelector("#lockOverlay")?.hidden === true,
    null, { timeout: 15000 });
  await ctx2.close();

  assert.deepEqual(errors, [], "console/page errors: " + errors.join(" | "));
  console.log("HEAVY BROWSER OK: 2000-note render capped (" + cardCount +
    " cards, " + renderMs + "ms), search at scale, long labels, 280/320px + " +
    "150% zoom no overflow, touch targets >=44px home/editor/drawer/sheet/lock, " +
    "contrast >=4.5, drawer/sheet focus trap + Escape + focus restore, " +
    "checklist/color focus retained, reduced-motion delay 0, " +
    "open+close keeps updatedAt, lock scrolls at 320x480, no console errors");
} finally {
  await browser.close();
}
