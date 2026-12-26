/* A.R.J attached bottom bar by A.R.J: full-width panel bar with top
   border in a reserved in-flow strip, never a floating pill. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(root, f), "utf8");
const URLS = ["https://github.com/ARJ-CODEX", "https://arj-apps.pages.dev",
              "https://arj-donate.pages.dev"];
test("two link rows (footer bar + drawer footer), exact URLs/order", () => {
  const html = read("index.html");
  const navs = [...html.matchAll(/<nav class="arj-links"[^>]*>(.*?)<\/nav>/g)];
  assert.equal(navs.length, 2);
  for (const [, inner] of navs)
    assert.deepEqual([...inner.matchAll(/href="([^"]+)"/g)].map(m => m[1]), URLS);
  assert.match(html, /<footer class="arj-footer">[\s\S]*?<p class="arj-copy">© A\.R\.J<\/p><\/footer>/);
  assert.doesNotMatch(html, /© A\.R\.J \d/, "no year");
});
test("attached full-width bar form, 46px circular icons", () => {
  const css = read("style.css");
  assert.match(css, /\.arj-links a\{width:46px;height:46px;[^}]*border-radius:50%/);
  assert.match(css, /\.arj-footer\{flex:0 0 auto;align-self:stretch;margin:0;padding:8px 12px calc\(6px \+ env\(safe-area-inset-bottom\)\);border:0;border-top:1px solid[^}]*border-radius:0;background:var\(--panel\);box-shadow:none\}/);
  assert.doesNotMatch(css, /\.arj-footer\{[^}]*border-radius:999px/, "never a floating pill");
  assert.doesNotMatch(css, /\.arj-footer\{[^}]*position:(fixed|absolute)/, "in-flow reserved strip");
});

test("notes scroller ends above bar; FAB/toast clear it; overlays hide it", () => {
  const css = read("style.css"); const html = read("index.html");
  assert.ok(html.indexOf('id="notes"') < html.indexOf('class="arj-footer"'));
  assert.match(css, /#notes\{flex:1;min-height:0;overflow-y:auto;[^}]*padding-bottom:96px/);
  assert.match(css, /\.arj-footer\{position:static;transform:none;flex:none;align-self:stretch;margin:0 -14px\}/,
    "negative margins cancel #main padding: edge-to-edge");
  assert.match(css, /#fab\{bottom:calc\(114px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(css, /#toast\{bottom:calc\(182px \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(css, /body:has\(#drawer\.open\) \.arj-footer,body:has\(#sheetRoot \.sheet\) \.arj-footer,body:has\(#editor:not\(\[hidden\]\)\) \.arj-footer,body:has\(#lockOverlay:not\(\[hidden\]\)\) \.arj-footer\{visibility:hidden\}/);
  assert.match(css, /\.drawer-scroll\{flex:1;min-height:0;overflow-y:auto;/);
  assert.match(css, /\.drawer-foot\{flex:none;/);
});
