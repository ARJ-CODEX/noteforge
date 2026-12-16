/* Force English numerals/dates even on Persian/Arabic-locale devices.
   Copyright (c) A.R.J. All rights reserved. */
(function () {
  "use strict";
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  var Core = window.NoteForgeCore;
  function fix(el) {
    if (!el || el.dataset.localeFixed) return;
    el.dataset.localeFixed = "1";
    el.setAttribute("lang", "en");
    /* User-content fields use dir="auto" so Persian/Arabic notes read
       correctly; only force LTR where the markup did not choose. */
    if (!el.getAttribute("dir")) el.setAttribute("dir", "ltr");
    if (el.type === "number" || el.inputMode === "decimal" || el.inputMode === "numeric") {
      el.addEventListener("input", function () {
        if (!Core) return;
        var v = Core.normalizeDigits(el.value);
        if (v !== el.value) el.value = v;
      });
    }
  }
  function scan(root) {
    if (root.matches && root.matches("input,textarea")) fix(root);
    if (root.querySelectorAll)
      root.querySelectorAll("input,textarea").forEach(fix);
  }
  /* Only inspect added nodes: rescanning the whole document on every
     render is wasteful with large libraries/checklists. */
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeType === 1) scan(node);
  }).observe(document.documentElement, { childList: true, subtree: true });
  scan(document);
})();
