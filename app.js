/* NoteForge UI. Copyright (c) A.R.J. All rights reserved.
   Local-first: notes live in this app's private storage only. */
(function () {
  "use strict";
  const Core = window.NoteForgeCore;
  const $ = (id) => document.getElementById(id);
  const STORE_KEY = "noteforge.v1";
  const esc = Core.escapeHtml;

  let state = Core.defaultState();
  let view = "all";            // all | pinned | archive | trash
  let folderFilter = "";       // folder id or ""
  let tagFilter = "";
  let query = "";
  let editingId = null;
  let previewMode = false;
  let lockEnvelope = null;     // stored envelope metadata (no secret)
  let lockKey = null;          // in-memory AES key while unlocked
  let lockSalt = null;
  let autoLockTimer = null;
  let hiddenAt = null;       // when the app was hidden (auto-lock clock)
  let lockTransition = false; // enabling/disabling the lock right now
  let saveDeferred = false;   // a save was held back by a lock transition
  let saveTimer = null;
  let toastTimer = null;
  let sheetCloseTimer = null;
  let sheetToken = 0;
  let pendingImport = null;
  let renderLimit = 120;       // cards rendered at once (large libraries)
  let sheetReturnFocus = null; // element to refocus when a sheet closes
  const reducedMotion = () => document.body.classList.contains("reduce-motion") ||
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  /* ---------- Storage ---------- */
  function plainPayload() {
    return JSON.stringify({ version: 1, notes: state.notes, folders: state.folders,
      settings: state.settings });
  }
  let saveChain = Promise.resolve();
  let lastSaveError = ""; /* "", "quota", "too-large", "locked", "failed" */
  function noteSaveError(kind) {
    const first = lastSaveError !== kind;
    lastSaveError = kind;
    if (!kind || !first) return;
    toast(kind === "quota"
      ? "Storage is full, so the latest changes could not be saved. Export a backup, then delete notes you no longer need."
      : kind === "too-large"
        ? "Your library is too large for this phone's storage, so the latest changes could not be saved. Export a backup, then delete notes you no longer need."
        : "Could not save on this phone. Export a backup.");
  }
  /* During a lock enable/disable transition, ordinary saves are held
     back: a save landing mid-transition could write plaintext after a
     disable that then fails and rolls back (leaving notes unencrypted
     while the UI says the lock stayed on), or an envelope after a
     failed enable. The transition's own save passes true. Held-back
     saves are replayed once the transition ends (see endLockTransition),
     so edits made during it are not lost. The check runs both when
     save() is called and when the queued write executes, because a
     save queued before the transition could otherwise execute inside it. */
  function save(fromTransition) {
    if (lockTransition && !fromTransition) {
      saveDeferred = true;
      return Promise.resolve(false);
    }
    let ok = true;
    saveChain = saveChain.then(async () => {
      if (lockTransition && !fromTransition) {
        ok = false; saveDeferred = true; return;
      }
      try {
        if (lockEnvelope && lockKey) {
          const enc = await Core.encryptWithKey(lockKey, plainPayload());
          const env = Object.assign({}, lockEnvelope, { iv: enc.iv, data: enc.data });
          const payload = JSON.stringify(env);
          if (!Core.persistedSizeOk(payload)) { ok = false; noteSaveError("too-large"); return; }
          localStorage.setItem(STORE_KEY, payload);
          lockEnvelope = env;
        } else if (!lockEnvelope) {
          const payload = plainPayload();
          if (!Core.persistedSizeOk(payload)) { ok = false; noteSaveError("too-large"); return; }
          localStorage.setItem(STORE_KEY, payload);
        } else { ok = false; lastSaveError = "locked"; return; }
        /* locked: nothing may be written in plain text */
        lastSaveError = "";
      } catch (e) {
        ok = false;
        noteSaveError(Core.classifyStorageError(e));
      }
    });
    return saveChain.then(() => ok);
  }
  function saveSoon() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, 350);
  }
  function endLockTransition() {
    lockTransition = false;
    if (saveDeferred) { saveDeferred = false; save(); }
  }
  function loadPlain(text) {
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* damaged */ }
    /* A plain payload always carries a notes array. Anything else (a
       damaged lock envelope, a foreign object) is damaged data, never an
       empty library to silently overwrite on the next save. */
    if (!json || typeof json !== "object" || Array.isArray(json) ||
        !Array.isArray(json.notes) ||
        (json.folders !== undefined && !Array.isArray(json.folders)) ||
        json.lockVersion !== undefined) return false;
    state = Core.normalizeState(json);
    Core.purgeTrash(state);
    return true;
  }
  /* Modal layering for assistive tech + keyboard: background regions are
     inert while a drawer/editor/sheet/lock layer is on top. */
  function updateInert() {
    const sheetOpen = !!$("sheetRoot").firstChild;
    const lockOpen = !$("lockOverlay").hidden;
    const editorOpen = !$("editor").hidden;
    const drawerOpen = $("drawer").classList.contains("open");
    $("drawer").inert = !drawerOpen || sheetOpen || lockOpen || editorOpen;
    $("drawer").setAttribute("aria-hidden",
      String(!drawerOpen || sheetOpen || lockOpen || editorOpen));
    $("main").inert = drawerOpen || editorOpen || sheetOpen || lockOpen;
    $("editor").inert = sheetOpen || lockOpen;
    $("lockOverlay").inert = sheetOpen;
  }

  /* ---------- Toast ---------- */
  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.classList.remove("show"); toastTimer = null; }, 2600);
  }

  /* ---------- History-backed overlays (Android back closes the top layer) ----------
     History depth is synced to the layer stack through a queue: a
     programmatic close may need history.go(-n), and pushing the next layer
     before that traversal lands would corrupt the stack (the page could
     navigate away). Pushes therefore wait for the pending popstate. */
  const layers = [];
  let histDepth = 0;
  let suppressPop = 0;
  let pendingSync = false;
  function syncHistory() {
    const target = layers.length;
    if (histDepth === target) return;
    if (suppressPop > 0) { pendingSync = true; return; }
    if (histDepth < target) {
      try {
        history.pushState({ nf: layers[layers.length - 1].name }, "");
        histDepth++; /* only after the push really landed */
      } catch (e) { return; /* file origin: depth stays truthful */ }
      if (histDepth < target) syncHistory();
    } else {
      const diff = histDepth - target;
      histDepth = target;
      suppressPop++;
      try { history.go(-diff); } catch (e) { suppressPop--; }
    }
  }
  function pushLayer(name, closeFn) {
    layers.push({ name, closeFn });
    syncHistory();
  }
  function popLayer(name) {
    const i = layers.map((l) => l.name).lastIndexOf(name);
    if (i >= 0) layers.splice(i, 1);
  }
  window.addEventListener("popstate", () => {
    if (suppressPop > 0) {
      suppressPop--;
      if (suppressPop === 0 && pendingSync) {
        pendingSync = false;
        syncHistory();
      }
      return;
    }
    histDepth = Math.max(0, histDepth - 1);
    const top = layers.pop();
    if (top) top.closeFn(true);
  });
  function closeTopLayer(name) {
    const i = layers.map((l) => l.name).lastIndexOf(name);
    if (i < 0) return false;
    layers.splice(i, 1);
    syncHistory();
    return true;
  }

  /* ---------- Drawer ---------- */
  function openDrawer() {
    renderDrawer();
    $("drawer").classList.add("open");
    $("scrim").hidden = false;
    pushLayer("drawer", () => closeDrawer(true));
    updateInert();
    $("drawerClose").focus();
  }
  function closeDrawer(fromBack) {
    if (!$("drawer").classList.contains("open")) return;
    const hadFocus = $("drawer").contains(document.activeElement);
    $("drawer").classList.remove("open");
    $("scrim").hidden = true;
    if (!fromBack) closeTopLayer("drawer"); else popLayer("drawer");
    updateInert();
    if (hadFocus && $("editor").hidden && !$("sheetRoot").firstChild)
      $("menuBtn").focus();
  }
  function navItem(ico, label, count, active, attrs) {
    return '<button type="button" class="nav-item' + (active ? " active" : "") + '" ' +
      attrs + '><span class="nav-ico" aria-hidden="true">' + ico + '</span>' +
      '<span class="nav-label">' + esc(label) + '</span>' +
      (count != null ? '<span class="nav-count">' + count + "</span>" : "") + "</button>";
  }
  function renderDrawer() {
    const counts = { all: 0, pinned: 0, archive: 0, trash: 0 };
    for (const n of state.notes) {
      if (n.trashed) counts.trash++;
      else if (n.archived) counts.archive++;
      else { counts.all++; if (n.pinned) counts.pinned++; }
    }
    const views = [["all", "▤", "All notes"], ["pinned", "📌", "Pinned"],
      ["archive", "🗄", "Archive"], ["trash", "🗑", "Trash"]];
    $("viewNav").innerHTML = views.map(([v, ico, label]) =>
      navItem(ico, label, counts[v],
        view === v && !folderFilter && !tagFilter, 'data-view="' + v + '"')).join("");
    const fc = Core.folderCounts(state);
    $("folderNav").innerHTML = state.folders.length
      ? navItem("▱", "Unfiled", fc[""] || 0, folderFilter === "__unfiled", 'data-folder="__unfiled"') +
        state.folders.map((f) =>
          '<button type="button" class="nav-item' + (folderFilter === f.id ? " active" : "") +
          '" data-folder="' + esc(f.id) + '"><span class="nav-dot" data-color="' + esc(f.color) +
          '" data-dot="' + esc(f.color) + '"></span><span class="nav-label">' +
          esc(f.name) + '</span><span class="nav-count">' + (fc[f.id] || 0) + "</span></button>").join("")
      : '<p class="drawer-empty">No folders yet. Tap + Folder to create one.</p>';
    const tags = Core.allTags(state);
    $("tagNav").innerHTML = tags.length
      ? tags.slice(0, 100).map((t) =>
          navItem("#", t.tag, t.count, tagFilter === t.tag,
            'data-tag="' + esc(t.tag) + '"')).join("")
      : '<p class="drawer-empty">Tags you add to notes appear here.</p>';
    $("lockNowBtn").hidden = !lockEnvelope;
  }
  function dotColor(id) {
    return { onyx: "#3a3a48", gold: "#e8b73a", crimson: "#e01e2b",
      bronze: "#c98f2e", ruby: "#b3122a", ember: "#e85d1e" }[id] || "#e8b73a";
  }

  /* ---------- Home list ---------- */
  function currentNotes() {
    let list;
    if (folderFilter === "__unfiled") {
      list = Core.visibleNotes(state, "all", "", tagFilter)
        .filter((n) => !n.folderId);
    } else {
      list = Core.visibleNotes(state, view, folderFilter, tagFilter);
    }
    if (query) list = Core.searchNotes(list, query);
    return list;
  }
  function viewHeading() {
    if (folderFilter === "__unfiled") return ["Unfiled", "Notes without a folder"];
    if (folderFilter) {
      const f = state.folders.find((x) => x.id === folderFilter);
      return [f ? f.name : "Folder", "Folder"];
    }
    if (tagFilter) return ["#" + tagFilter, "Tagged notes"];
    return { all: ["NoteForge", "All notes"], pinned: ["Pinned", "Notes kept on top"],
      archive: ["Archive", "Set aside, not deleted"],
      trash: ["Trash", "Removed permanently after 30 days"] }[view];
  }
  function renderHome() {
    const [title, subtitle] = viewHeading();
    $("viewTitle").textContent = title;
    $("viewSubtitle").textContent = subtitle;
    $("sortSelect").value = state.settings.sort;
    $("layoutBtn").textContent = state.settings.layout === "list" ? "☰" : "▦";
    $("layoutBtn").setAttribute("aria-label",
      state.settings.layout === "list" ? "Switch to grid layout" : "Switch to list layout");
    document.body.classList.toggle("reduce-motion", state.settings.reduceMotion);
    const bar = $("filterBar");
    const chips = [];
    if (folderFilter) chips.push(["folder", folderFilter === "__unfiled" ? "Unfiled" :
      (state.folders.find((f) => f.id === folderFilter) || {}).name || "Folder"]);
    if (tagFilter) chips.push(["tag", "#" + tagFilter]);
    if (query) chips.push(["query", "“" + query + "”"]);
    if (query && Core.parseSearchQuery(query).truncated)
      chips.push(["query", "Search uses the first " +
        Core.MAX_SEARCH_TOKENS + " words"]);
    bar.hidden = !chips.length;
    bar.innerHTML = chips.map(([kind, label]) =>
      '<span class="filter-chip">' + esc(label) +
      '<button type="button" data-clear="' + kind + '" aria-label="Clear filter">✕</button></span>').join("");
    const list = currentNotes();
    const wrap = $("notes");
    wrap.className = state.settings.layout === "list" ? "list" : "";
    if (!list.length) { wrap.innerHTML = emptyState(); return; }
    const folderNames = new Map(state.folders.map((f) => [f.id, f.name]));
    /* Render in pages: building thousands of cards at once freezes the
       phone (measured ~17s for 2000 cards in headless Chromium). */
    const shown = list.slice(0, renderLimit);
    wrap.innerHTML = shown.map((n, i) => cardHtml(n, i, folderNames)).join("") +
      (list.length > shown.length
        ? '<button type="button" class="ghost-btn show-more" data-show-more ' +
          'aria-label="Show more notes, ' + (list.length - shown.length) +
          ' remaining">Show more notes (' + shown.length + " of " +
          list.length + ")</button>"
        : "");
    wrap.querySelectorAll("[data-delay]").forEach((el) => {
      el.style.animationDelay = el.dataset.delay + "ms";
    });
    wrap.querySelectorAll("[data-w]").forEach((el) => {
      el.style.width = el.dataset.w + "%";
    });
  }
  function emptyState() {
    if (query) return '<div class="empty"><div class="empty-art" aria-hidden="true">⌕</div>' +
      "<h2>No matches for “" + esc(query) + "”</h2>" +
      "<p>Try fewer words, or check Archive and Trash in the menu.</p>" +
      '<button class="ghost-btn" type="button" data-clear="query">Clear search</button></div>';
    const copy = {
      all: ["✎", "Your first note awaits", "Capture an idea, a list, or a plan. Everything stays on this phone."],
      pinned: ["📌", "Nothing pinned yet", "Pin a note from its ⋮ menu and it will stay on top here."],
      archive: ["🗄", "Archive is empty", "Archived notes rest here, out of the way but never deleted."],
      trash: ["🗑", "Trash is empty", "Deleted notes wait here for 30 days before they are gone for good."]
    }[folderFilter || tagFilter ? "all" : view];
    return '<div class="empty"><div class="empty-art" aria-hidden="true">' + copy[0] + "</div>" +
      "<h2>" + copy[1] + "</h2><p>" + copy[2] + "</p>" +
      (view === "trash" || view === "archive" ? "" :
        '<button class="primary-btn" type="button" id="emptyNew">+ New note</button>') + "</div>";
  }
  function cardHtml(n, i, folderNames) {
    const p = Core.checklistProgress(n);
    const preview = Core.previewText(n);
    const delay = Math.min(i, 14) * 36;
    return '<article class="note-card" data-color="' + esc(n.color) + '" data-note="' + esc(n.id) +
      '" data-delay="' + delay + '">' +
      '<div class="card-head"><h3 class="card-title"><button type="button" class="card-open" ' +
      'aria-label="Open note ' + esc(n.title.trim() || "Untitled note") + '">' +
      esc(n.title.trim() || "Untitled note") + "</button></h3>" +
      (n.pinned ? '<span class="card-pin" aria-label="Pinned">📌</span>' : "") +
      '<button type="button" class="card-menu" data-menu="' + esc(n.id) +
      '" aria-label="Options for ' + esc(n.title || "Untitled note") + '">⋮</button></div>' +
      (preview ? '<p class="card-preview">' + esc(preview) + "</p>"
               : '<p class="card-preview">No text yet</p>') +
      (p.total ? '<div class="card-progress" aria-hidden="true"><i data-w="' +
        Math.round(p.ratio * 100) + '"></i></div>' : "") +
      '<div class="card-meta"><span>' + esc(Core.formatDate(n.updatedAt)) + "</span>" +
      (p.total ? "<span>✓ " + p.done + "/" + p.total + "</span>" : "") +
      (n.folderId && folderNames.get(n.folderId)
        ? '<span class="folder-chip">' + esc(folderNames.get(n.folderId)) + "</span>" : "") +
      n.tags.slice(0, 3).map((t) => '<span class="tag-chip">#' + esc(t) + "</span>").join("") +
      "</div></article>";
  }

  /* ---------- Sheets ---------- */
  function openSheet(html, label) {
    const replacing = !!$("sheetRoot").firstChild;
    if (!replacing && document.activeElement &&
        !$("sheetRoot").contains(document.activeElement))
      sheetReturnFocus = document.activeElement;
    closeSheet(true, true);
    const token = ++sheetToken;
    $("sheetRoot").innerHTML =
      '<div class="sheet-scrim" data-scrim><div class="sheet" role="dialog" aria-modal="true" tabindex="-1" aria-label="' +
      esc(label || "Dialog") + '"><div class="sheet-grab" aria-hidden="true"></div>' + html + "</div></div>";
    pushLayer("sheet", () => closeSheet(true));
    updateInert();
    const sheet = $("sheetRoot").querySelector(".sheet");
    const first = $("sheetRoot").querySelector("input,select,textarea");
    setTimeout(() => { (first || sheet).focus(); }, 60);
    return token;
  }
  function closeSheet(fromBack, keepFocus) {
    const root = $("sheetRoot");
    if (!root.firstChild) return;
    const sheet = root.querySelector(".sheet");
    const token = sheetToken;
    const finish = () => {
      if (token !== sheetToken) return;
      root.innerHTML = "";
      updateInert();
      if (!keepFocus && sheetReturnFocus &&
          document.contains(sheetReturnFocus) &&
          !sheetReturnFocus.closest("[inert],[hidden]"))
        sheetReturnFocus.focus();
      if (!keepFocus) sheetReturnFocus = null;
    };
    if (sheet && !reducedMotion()) {
      sheet.classList.add("closing");
      if (sheetCloseTimer) clearTimeout(sheetCloseTimer);
      sheetCloseTimer = setTimeout(() => { sheetCloseTimer = null; finish(); }, 230);
    } else finish();
    if (!fromBack) closeTopLayer("sheet"); else popLayer("sheet");
    if (keepFocus) updateInert();
  }
  function sheetHead(title) {
    return '<div class="sheet-head"><h2>' + esc(title) + "</h2>" +
      '<button type="button" class="icon-btn" data-close aria-label="Close">✕</button></div>';
  }
  function confirmSheet(title, body, confirmLabel, danger, onConfirm) {
    openSheet(sheetHead(title) + "<p>" + esc(body) + "</p>" +
      '<div class="sheet-actions"><button type="button" class="ghost-btn" data-close>Cancel</button>' +
      '<button type="button" class="primary-btn' + (danger ? " danger" : "") +
      '" data-x="confirm">' + esc(confirmLabel) + "</button></div>", title);
    $("sheetRoot").querySelector('[data-x="confirm"]').addEventListener("click", () => {
      closeSheet(); onConfirm();
    });
  }

  /* ---------- Note actions ---------- */
  const findNote = (id) => state.notes.find((n) => n.id === id);
  function touch(n) { n.updatedAt = Date.now(); }
  function noteActionsSheet(id) {
    const n = findNote(id);
    if (!n) return;
    const items = [];
    if (!n.trashed) {
      items.push(["open", "✎", "Open note"]);
      items.push(["pin", "📌", n.pinned ? "Unpin" : "Pin to top"]);
      items.push(["duplicate", "⧉", "Duplicate"]);
      items.push(["export", "⬇", "Export as Markdown"]);
      items.push(["archive", "🗄", n.archived ? "Restore from archive" : "Archive"]);
      items.push(["trash", "🗑", "Move to trash", true]);
    } else {
      items.push(["restore", "↩", "Restore note"]);
      items.push(["delete", "🗑", "Delete forever", true]);
    }
    openSheet(sheetHead(n.title.trim() || "Untitled note") +
      '<div class="action-list">' + items.map(([act, ico, label, danger]) =>
        '<button type="button" class="action-item' + (danger ? " danger" : "") +
        '" data-act="' + act + '"><span class="a-ico" aria-hidden="true">' + ico +
        "</span>" + esc(label) + "</button>").join("") + "</div>", "Note options");
    $("sheetRoot").querySelectorAll("[data-act]").forEach((btn) =>
      btn.addEventListener("click", () => noteAction(id, btn.dataset.act)));
  }
  function noteAction(id, act) {
    const n = findNote(id);
    if (!n) { closeSheet(); return; }
    if (act === "open") { closeSheet(); if (editingId !== id) openEditor(id); return; }
    if (act === "export") {
      closeSheet();
      const folder = state.folders.find((f) => f.id === n.folderId);
      downloadText(fileName(n.title || "note") + ".md", "text/markdown",
        Core.noteToMarkdown(n, folder ? folder.name : ""));
      return;
    }
    if (act === "delete") {
      confirmSheet("Delete forever?",
        "“" + (n.title.trim() || "Untitled note") + "” will be permanently deleted from this phone. It cannot be recovered afterwards, not even from Trash. This cannot be undone.",
        "Delete forever", true, () => {
          state.notes = state.notes.filter((x) => x.id !== id);
          if (editingId === id) closeEditor(true);
          save(); renderHome(); toast("Note deleted forever");
        });
      return;
    }
    closeSheet();
    if (act === "pin") { n.pinned = !n.pinned; touch(n); toast(n.pinned ? "Pinned to top" : "Unpinned"); }
    if (act === "duplicate") {
      if (state.notes.length >= Core.LIMITS.notes) {
        toast("Note limit reached (" + Core.LIMITS.notes + ")"); return;
      }
      const copy = Core.normalizeNote(Object.assign({}, n, { id: Core.uid("note"),
        title: (n.title || "Untitled note") + " copy", pinned: false,
        createdAt: Date.now(), updatedAt: Date.now(),
        checklist: n.checklist.map((i) => Object.assign({}, i, { id: Core.uid("item") })) }),
        new Set(state.folders.map((f) => f.id)), null);
      state.notes.unshift(copy); toast("Note duplicated");
    }
    if (act === "archive") { n.archived = !n.archived; touch(n);
      toast(n.archived ? "Archived" : "Restored from archive"); }
    if (act === "trash") { n.trashed = true; n.trashedAt = Date.now();
      /* pinned/archived are kept so restore brings the note back as it was */
      touch(n); toast("Moved to trash"); }
    if (act === "restore") { n.trashed = false; n.trashedAt = 0; touch(n); toast("Note restored"); }
    save(); renderHome(); renderDrawer();
    if (editingId === id) syncEditorMeta();
  }

  /* ---------- Editor ---------- */
  function createNote() {
    if (state.notes.length >= Core.LIMITS.notes) {
      toast("Note limit reached (" + Core.LIMITS.notes + ")"); return;
    }
    const n = Core.newNote(folderFilter && folderFilter !== "__unfiled"
      ? { folderId: folderFilter } : {});
    state.notes.unshift(n);
    save();
    openEditor(n.id, true);
  }
  function openEditor(id, isNew) {
    const n = findNote(id);
    if (!n) return;
    editingId = id;
    previewMode = false;
    $("noteTitle").value = n.title;
    $("noteBody").value = n.body;
    $("noteBody").hidden = false;
    $("notePreview").hidden = true;
    $("formatBar").hidden = false;
    $("editorPreview").textContent = "Preview";
    $("noteTags").value = n.tags.join(", ");
    renderFolderSelect(n.folderId);
    renderColors(n.color);
    renderChecklist();
    syncEditorMeta();
    const ed = $("editor");
    ed.hidden = false;
    ed.classList.remove("closing");
    $("editorScroll").scrollTop = 0;
    pushLayer("editor", () => closeEditor(true));
    updateInert();
    setTimeout(() => (isNew ? $("noteTitle") : $("editorBack")).focus(), 80);
  }
  function closeEditor(fromBack) {
    if ($("editor").hidden) { editingId = null; return; }
    flushEditor();
    const n = findNote(editingId);
    if (n && Core.isEmptyNote(n) && !n.trashed) {
      state.notes = state.notes.filter((x) => x.id !== n.id);
      toast("Empty note removed");
    }
    editingId = null;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    save();
    const ed = $("editor");
    ed.classList.add("closing");
    setTimeout(() => {
      ed.hidden = true; ed.classList.remove("closing"); updateInert();
      if (!$("sheetRoot").firstChild && $("lockOverlay").hidden &&
          $("drawer").classList.contains("open") === false) {
        const card = n && document.querySelector(
          '[data-note="' + n.id + '"] .card-open');
        (card || $("fab")).focus();
      }
    }, reducedMotion() ? 0 : 210);
    if (!fromBack) closeTopLayer("editor"); else popLayer("editor");
    renderHome(); renderDrawer();
  }
  function flushEditor() {
    const n = findNote(editingId);
    if (!n) return;
    const title = $("noteTitle").value.slice(0, Core.LIMITS.title);
    const body = $("noteBody").value.slice(0, Core.LIMITS.body);
    const tags = Core.normalizeTags($("noteTags").value.split(","));
    const folderId = $("noteFolder").value || "";
    /* Opening/closing or previewing a note is not an edit: only re-date
       (and re-sort) when something actually changed. */
    const changed = title !== n.title || body !== n.body ||
      folderId !== n.folderId || tags.join(",") !== n.tags.join(",");
    n.title = title; n.body = body; n.tags = tags; n.folderId = folderId;
    if (changed) touch(n);
    return changed;
  }
  function editorChanged() {
    flushEditor(); syncEditorMeta(); saveSoon();
  }
  function syncEditorMeta() {
    const n = findNote(editingId);
    if (!n) return;
    $("editorMeta").textContent = "Edited " + Core.formatDate(n.updatedAt) +
      " · " + Core.formatTime(n.updatedAt);
    $("editorFoot").textContent = Core.wordCount(n) + " words · " +
      n.body.length + " characters · " +
      (lastSaveError && lastSaveError !== "locked"
        ? "Not saved: storage problem, export a backup"
        : "Saved on this phone");
    $("editorPin").setAttribute("aria-pressed", String(n.pinned));
    $("editorPin").setAttribute("aria-label", n.pinned ? "Unpin note" : "Pin note");
    const p = Core.checklistProgress(n);
    $("checkProgress").textContent = p.total ? p.done + " of " + p.total + " done" : "";
  }
  function renderFolderSelect(selected) {
    $("noteFolder").innerHTML = '<option value="">Unfiled</option>' +
      state.folders.map((f) => '<option value="' + esc(f.id) + '"' +
        (f.id === selected ? " selected" : "") + ">" + esc(f.name) + "</option>").join("");
  }
  function renderColors(selected) {
    $("colorRow").innerHTML = Core.COLORS.map((c) =>
      '<button type="button" class="color-dot" role="radio" data-color="' + c.id +
      '" aria-checked="' + String(c.id === selected) + '" aria-label="' + esc(c.label) +
      '" title="' + esc(c.label) + '"></button>').join("");
  }
  function renderChecklist() {
    const n = findNote(editingId);
    if (!n) return;
    $("checkItems").innerHTML = n.checklist.map((item) =>
      '<div class="check-item' + (item.done ? " done" : "") + '" data-item="' + esc(item.id) + '">' +
      '<button type="button" class="check-toggle" role="checkbox" aria-checked="' + String(item.done) +
      '" data-toggle="' + esc(item.id) + '" aria-label="Mark item ' +
      (item.done ? "not done" : "done") +
      (item.text.trim() ? ": " + esc(item.text.trim().slice(0, 60)) : "") +
      '">' + (item.done ? "✓" : "") + "</button>" +
      '<input class="check-text" lang="en" dir="auto" maxlength="500" value="' + esc(item.text) +
      '" data-text="' + esc(item.id) + '" aria-label="Checklist item text">' +
      '<button type="button" class="check-remove" data-remove="' + esc(item.id) +
      '" aria-label="Remove checklist item">✕</button></div>').join("");
    syncEditorMeta();
  }

  /* ---------- Folders ---------- */
  function folderSheet(existing) {
    const f = existing || null;
    openSheet(sheetHead(f ? "Edit folder" : "New folder") +
      '<label class="field"><span>Folder name</span>' +
      '<input id="folderName" lang="en" dir="auto" maxlength="60" placeholder="e.g. Work" value="' +
      esc(f ? f.name : "") + '"></label>' +
      '<div class="field"><span>Color</span><div id="folderColors" class="seg">' +
      Core.COLORS.map((c) => '<button type="button" data-fcolor="' + c.id +
        '" aria-pressed="' + String((f ? f.color : "gold") === c.id) + '">' +
        esc(c.label.split(" ").pop()) + "</button>").join("") + "</div></div>" +
      '<p class="status-line" id="folderStatus"></p>' +
      '<div class="sheet-actions">' +
      (f ? '<button type="button" class="ghost-btn" data-x="delete">Delete folder</button>' : "") +
      '<button type="button" class="ghost-btn" data-close>Cancel</button>' +
      '<button type="button" class="primary-btn" data-x="save">' +
      (f ? "Save folder" : "Create folder") + "</button></div>",
      f ? "Edit folder" : "New folder");
    let color = f ? f.color : "gold";
    $("sheetRoot").querySelectorAll("[data-fcolor]").forEach((b) =>
      b.addEventListener("click", () => {
        color = b.dataset.fcolor;
        $("sheetRoot").querySelectorAll("[data-fcolor]").forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)));
      }));
    $("sheetRoot").querySelector('[data-x="save"]').addEventListener("click", () => {
      const name = $("folderName").value.trim().slice(0, 60);
      if (!name) { $("folderStatus").textContent = "Give the folder a name.";
        $("folderStatus").classList.add("error"); return; }
      if (f) { f.name = name; f.color = color; toast("Folder saved"); }
      else {
        if (state.folders.length >= Core.LIMITS.folders) {
          $("folderStatus").textContent =
            "Folder limit reached (" + Core.LIMITS.folders + ").";
          $("folderStatus").classList.add("error"); return;
        }
        const created = Core.newFolder(name, color);
        state.folders.push(created);
        folderFilter = created.id; view = "all"; tagFilter = "";
        toast("Folder created");
      }
      save(); closeSheet(); closeDrawer(); renderHome(); renderDrawer();
    });
    const del = $("sheetRoot").querySelector('[data-x="delete"]');
    if (del) del.addEventListener("click", () => {
      confirmSheet("Delete folder?",
        "Notes in “" + f.name + "” stay safe and become Unfiled.",
        "Delete folder", true, () => {
          state.folders = state.folders.filter((x) => x.id !== f.id);
          for (const n of state.notes) if (n.folderId === f.id) n.folderId = "";
          if (folderFilter === f.id) folderFilter = "";
          save(); renderHome(); renderDrawer(); toast("Folder deleted; notes kept");
        });
    });
  }
  function folderManagerSheet() {
    openSheet(sheetHead("Folders") +
      (state.folders.length
        ? '<div class="action-list">' + state.folders.map((f) =>
            '<button type="button" class="action-item" data-edit-folder="' + esc(f.id) +
            '"><span class="nav-dot" data-dot="' + esc(f.color) +
            '"></span><span class="nav-label">' +
            esc(f.name) + '</span><span aria-hidden="true">✎</span></button>').join("") + "</div>"
        : "<p>No folders yet.</p>") +
      '<div class="sheet-actions"><button type="button" class="primary-btn" data-x="add">+ New folder</button></div>',
      "Folders");
    $("sheetRoot").querySelectorAll("[data-edit-folder]").forEach((b) =>
      b.addEventListener("click", () =>
        folderSheet(state.folders.find((f) => f.id === b.dataset.editFolder))));
    $("sheetRoot").querySelector('[data-x="add"]').addEventListener("click", () => folderSheet(null));
  }

  /* ---------- Download / export ---------- */
  const fileName = (s) => String(s || "note").trim().toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "note";
  /* Real platform save path; success only after it really completed.
     A native save failure must never fall through to a blob download
     (which saves nothing in Android WebView) with a success toast. */
  function downloadText(name, mime, text) {
    Core.saveTextFile({ window, document, URL, Blob, setTimeout },
      name, mime, text).then((r) => {
      if (r.ok) toast("File saved");
      else if (r.cancelled && r.unconfirmed)
        toast("Save was cancelled or could not be confirmed, so nothing was marked saved");
      else if (r.cancelled) toast("Save cancelled. Nothing was saved.");
      else if (r.busy) toast("Finish the current save first");
      else if (r.reason === "no-native-save")
        toast("Export is not available in this Android build, so nothing was saved. Update NoteForge and try again.");
      else if (r.reason === "timeout")
        toast("The save did not finish, so nothing was marked saved. Please try again.");
      else if (r.reason === "too-large")
        toast("This export is over the backup size limit, so nothing was saved. Delete notes you no longer need, or export notes individually as Markdown.");
      else toast("Export failed, so nothing was saved. Please try again.");
    });
  }

  /* ---------- Settings / guide / about ---------- */
  function settingsSheet() {
    const locked = !!lockEnvelope;
    openSheet(sheetHead("Settings & backup") +
      '<div class="switch-row"><div class="sw-text"><strong>Reduce motion</strong>' +
      "<small>Calm animations everywhere in NoteForge</small></div>" +
      '<button type="button" class="switch" role="switch" id="motionSwitch" aria-checked="' +
      String(state.settings.reduceMotion) + '" aria-label="Reduce motion"></button></div>' +
      '<label class="field"><span>Home layout</span><div class="seg" id="layoutSeg">' +
      '<button type="button" data-layout="grid" aria-pressed="' +
      String(state.settings.layout === "grid") + '">Grid</button>' +
      '<button type="button" data-layout="list" aria-pressed="' +
      String(state.settings.layout === "list") + '">List</button></div></label>' +
      '<div class="action-list spaced">' +
      '<button type="button" class="action-item" data-x="folders"><span class="a-ico">▱</span>Manage folders</button>' +
      '<button type="button" class="action-item" data-x="export"><span class="a-ico">⬇</span>Export backup (JSON)</button>' +
      '<button type="button" class="action-item" data-x="exportMd"><span class="a-ico">⬇</span>Export all notes (Markdown)</button>' +
      '<button type="button" class="action-item" data-x="import"><span class="a-ico">⬆</span>Import backup</button>' +
      '<button type="button" class="action-item danger" data-x="emptyTrash"><span class="a-ico">🗑</span>Empty trash now</button>' +
      "</div>" +
      '<h3 class="sheet-subtitle">App lock</h3>' +
      (locked
        ? "<p>App lock is on. Stored notes are encrypted on this phone.</p>" +
          '<label class="field"><span>Auto-lock</span><select id="autoLockSel">' +
          [[0, "When app is hidden"], [1, "After 1 minute hidden"], [5, "After 5 minutes hidden"],
           [15, "After 15 minutes hidden"], [-1, "Only on launch"]]
            .map(([v, label]) => '<option value="' + v + '"' +
              (lockEnvelope.autoLockMinutes === v ? " selected" : "") + ">" + label + "</option>").join("") +
          "</select></label>" +
          '<label class="field"><span>Current PIN or password (to turn lock off)</span>' +
          '<input id="lockOffSecret" type="password" lang="en" dir="ltr" autocomplete="off"></label>' +
          '<div class="sheet-actions"><button type="button" class="ghost-btn" data-x="lockNow">Lock now</button>' +
          '<button type="button" class="primary-btn danger" data-x="disableLock">Turn lock off</button></div>'
        : "<p>Protect your notes with a PIN or password. Stored notes are encrypted " +
          "on this phone; there is no recovery if you forget it, so export a backup first.</p>" +
          '<div class="seg" id="lockKindSeg">' +
          '<button type="button" data-kind="pin" aria-pressed="true">PIN (4–8 digits)</button>' +
          '<button type="button" data-kind="password" aria-pressed="false">Password (8+)</button></div>' +
          '<label class="field"><span>New PIN or password</span>' +
          '<input id="lockNew" type="password" lang="en" dir="ltr" inputmode="numeric" autocomplete="off"></label>' +
          '<label class="field"><span>Repeat it</span>' +
          '<input id="lockConfirm" type="password" lang="en" dir="ltr" inputmode="numeric" autocomplete="off"></label>' +
          '<label class="field"><span>Auto-lock</span><select id="autoLockSel">' +
          '<option value="0">When app is hidden</option><option value="1">After 1 minute hidden</option>' +
          '<option value="5" selected>After 5 minutes hidden</option>' +
          '<option value="15">After 15 minutes hidden</option><option value="-1">Only on launch</option>' +
          "</select></label>" +
          '<div class="sheet-actions"><button type="button" class="primary-btn" data-x="enableLock">Turn app lock on</button></div>') +
      '<p class="status-line" id="settingsStatus" role="status"></p>', "Settings and backup");
    const status = (msg, err) => {
      const el = $("settingsStatus");
      if (el) { el.textContent = msg; el.classList.toggle("error", !!err); }
    };
    $("motionSwitch").addEventListener("click", () => {
      state.settings.reduceMotion = !state.settings.reduceMotion;
      $("motionSwitch").setAttribute("aria-checked", String(state.settings.reduceMotion));
      document.body.classList.toggle("reduce-motion", state.settings.reduceMotion);
      save();
    });
    $("layoutSeg").querySelectorAll("[data-layout]").forEach((b) =>
      b.addEventListener("click", () => {
        state.settings.layout = b.dataset.layout;
        $("layoutSeg").querySelectorAll("[data-layout]").forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)));
        save(); renderHome();
      }));
    const on = (name, fn) => {
      const el = $("sheetRoot").querySelector('[data-x="' + name + '"]');
      if (el) el.addEventListener("click", fn);
    };
    on("folders", folderManagerSheet);
    on("export", () => downloadText("noteforge-backup.json", "application/json",
      Core.exportState(state)));
    on("exportMd", () => downloadText("noteforge-notes.md", "text/markdown",
      Core.allNotesMarkdown(state)));
    on("import", () => $("importInput").click());
    on("emptyTrash", () => {
      const count = state.notes.filter((n) => n.trashed).length;
      if (!count) { status("Trash is already empty."); return; }
      confirmSheet("Empty trash?",
        count + " trashed note" + (count === 1 ? "" : "s") +
        " will be permanently deleted from this phone and cannot be recovered afterwards. Export a backup first if you might need them. This cannot be undone.",
        "Empty trash", true, () => {
          state.notes = state.notes.filter((n) => !n.trashed);
          save(); renderHome(); renderDrawer(); toast("Trash emptied");
        });
    });
    on("lockNow", () => { closeSheet(); lockNow(); });
    const autoSel = $("autoLockSel");
    if (autoSel && locked) autoSel.addEventListener("change", () => {
      lockEnvelope.autoLockMinutes = Number(autoSel.value);
      save(); status("Auto-lock updated.");
    });
    let kind = "pin";
    const kindSeg = $("lockKindSeg");
    if (kindSeg) kindSeg.querySelectorAll("[data-kind]").forEach((b) =>
      b.addEventListener("click", () => {
        kind = b.dataset.kind;
        kindSeg.querySelectorAll("[data-kind]").forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)));
        const mode = kind === "pin" ? "numeric" : "text";
        $("lockNew").inputMode = mode; $("lockConfirm").inputMode = mode;
      }));
    on("enableLock", async () => {
      if (lockTransition) { status("Please wait a moment…"); return; }
      const a = Core.normalizeDigits($("lockNew").value);
      const b = Core.normalizeDigits($("lockConfirm").value);
      const check = Core.validateLockSecret(a, kind);
      if (!check.ok) { status(check.error, true); return; }
      if (a !== b) { status("The two entries do not match.", true); return; }
      lockTransition = true;
      try {
        const created = await Core.createLockEnvelope(check.value, kind, plainPayload(),
          Number($("autoLockSel").value));
        lockEnvelope = created.envelope; lockKey = created.key; lockSalt = created.salt;
        if (!await save(true)) {
          lockEnvelope = null; lockKey = null; lockSalt = null;
          await save(true);
          status("Could not save on this phone, so the lock was not turned on. " +
            "Export a backup and free some space.", true);
          return;
        }
        status("App lock is on. Your notes are encrypted on this phone.");
        toast("App lock is on");
        renderDrawer();
        setTimeout(settingsSheet, 700);
      } catch (e) { status(e.message, true); }
      finally { endLockTransition(); }
    });
    on("disableLock", async () => {
      if (lockTransition) { status("Please wait a moment…"); return; }
      const secret = $("lockOffSecret").value;
      lockTransition = true;
      try {
        let opened;
        try {
          opened = await Core.unlockEnvelope(lockEnvelope, secret);
        } catch (e) { status(e.message, true); return; }
        const oldEnvelope = lockEnvelope;
        lockEnvelope = null; lockKey = null; lockSalt = null;
        if (!await save(true)) {
          lockEnvelope = oldEnvelope; lockKey = opened.key;
          status("Could not save on this phone, so the lock stays on. " +
            "Export a backup and free some space.", true);
          return;
        }
        toast("App lock is off");
        renderDrawer();
        settingsSheet();
      } finally { endLockTransition(); }
    });
  }
  function guideSheet() {
    openSheet(sheetHead("User guide") +
      window.NoteForgeGuide.map((s) =>
        '<section class="guide-section"><h3>' + esc(s.title) + "</h3>" +
        s.body.map((p) => "<p>" + esc(p) + "</p>").join("") + "</section>").join(""),
      "User guide");
  }
  function aboutSheet() {
    openSheet(sheetHead("About NoteForge") +
      "<p><strong>NoteForge</strong> by <strong>A.R.J</strong> — fast, private notes " +
      "for Android. No account, no ads, no tracking, and no network permission: " +
      "your notes never leave this phone unless you export them.</p>" +
      '<h3 class="sheet-subtitle">NoteForge Pro &amp; sponsor</h3>' +
      "<p>Everything in this version is free. A Pro tier is planned for a future " +
      "release; no Pro checkout is configured yet, nothing is sold here, no payment " +
      "details are collected, and no feature is locked behind a paywall today. " +
      "To support A.R.J, tap the coffee icon — it opens the official donate page.</p>" +
      '<label class="field"><span>License key (activation arrives with Pro)</span>' +
      '<input id="licenseKey" lang="en" dir="ltr" placeholder="NF-XXXX-XXXX-XXXX-XXXX" autocomplete="off"></label>' +
      '<p class="status-line" id="licenseStatus"></p>' +
      '<div class="sheet-actions"><button type="button" class="ghost-btn" data-x="license">Check key format</button>' +
      '<button type="button" class="primary-btn" data-close>Done</button></div>' +
      '<p class="fine-print">Copyright (c) A.R.J. All rights reserved. ' +
      'Licensed under the A.R.J Proprietary License.</p>', "About NoteForge");
    $("sheetRoot").querySelector('[data-x="license"]').addEventListener("click", () => {
      const ok = Core.licenseKeyFormatOk($("licenseKey").value);
      $("licenseStatus").textContent = ok
        ? "That key format looks right. Activation will open when A.R.J publishes Pro."
        : "Keys look like NF-XXXX-XXXX-XXXX-XXXX. Pro is not sold yet, so no key is needed today.";
      $("licenseStatus").classList.toggle("error", !ok);
    });
  }

  /* ---------- Import ---------- */
  function importSheet(parsed) {
    /* Auto-lock "when hidden" locks the app while the system file
       picker is open, so the picked backup can arrive while locked.
       Never show the import sheet over the lock screen (it would be
       interactive and its save would refuse): queue the parsed backup
       and present it right after a successful unlock instead. */
    if (lockEnvelope && !lockKey) {
      pendingImport = parsed;
      toast("Unlock NoteForge to finish importing this backup.");
      return;
    }
    pendingImport = parsed;
    const sm = parsed.summary;
    const notesLine = [
      sm.droppedNotes ? sm.droppedNotes + " note(s) over the limits or invalid will be skipped" : "",
      sm.droppedFolders ? sm.droppedFolders + " folder(s) over the limits or invalid will be skipped" : "",
      sm.truncatedNotes ? sm.truncatedNotes + " note(s) had over-long fields that were shortened to the limits" : "",
      sm.unfiledNotes ? sm.unfiledNotes + " note(s) pointed at a missing folder and will be Unfiled" : ""
    ].filter(Boolean);
    openSheet(sheetHead("Import backup") +
      "<p>This backup holds <strong>" + sm.notes + " notes</strong> and <strong>" +
      sm.folders + " folders</strong>. Your app lock and settings on this " +
      "phone are never changed by an import.</p>" +
      (notesLine.length
        ? "<p>Please note: " + esc(notesLine.join("; ")) + ".</p>" : "") +
      '<div class="sheet-actions">' +
      '<button type="button" class="ghost-btn" data-x="replace">Replace everything</button>' +
      '<button type="button" class="primary-btn" data-x="merge">Merge (recommended)</button></div>' +
      '<div class="sheet-actions"><button type="button" class="ghost-btn" data-x="cancelImport">Cancel</button></div>',
      "Import backup");
    $("sheetRoot").querySelector('[data-x="cancelImport"]')
      .addEventListener("click", () => { pendingImport = null; closeSheet(); });
    $("sheetRoot").querySelector('[data-x="merge"]').addEventListener("click", async () => {
      const previous = state;
      const result = Core.mergeImport(state, pendingImport.state);
      state = result.state; pendingImport = null;
      Core.purgeTrash(state);
      renderLimit = 120;
      const saved = await save();
      if (!saved) {
        /* Roll back: a failed save must not leave a half-imported library
           that vanishes on restart or overwrites the stored one later. */
        state = previous;
        closeSheet(); renderHome(); renderDrawer();
        toast("Import could not be saved on this phone, so nothing was changed. Free some space or delete notes, then try again.");
        return;
      }
      closeSheet(); renderHome(); renderDrawer();
      const extra = [
        result.droppedNotes ? result.droppedNotes + " skipped (note limit)" : "",
        result.droppedFolders ? result.droppedFolders + " folder(s) skipped (folder limit)" : "",
        result.unfiledNotes ? result.unfiledNotes + " became Unfiled" : ""
      ].filter(Boolean);
      toast("Imported " + result.added + " notes" +
        (extra.length ? " (" + extra.join(", ") + ")" : ""));
    });
    $("sheetRoot").querySelector('[data-x="replace"]').addEventListener("click", () => {
      confirmSheet("Replace everything?",
        "Your current " + state.notes.length + " note(s) and " +
        state.folders.length + " folder(s) on this phone will be permanently " +
        "replaced by the backup's " + pendingImport.summary.notes +
        " note(s). Notes that are only on this phone will be lost and this " +
        "cannot be undone. Export a backup of the current library first if " +
        "you might need it. Your app lock stays as it is.",
        "Replace everything", true, async () => {
          const previous = state;
          const settings = state.settings;
          state = pendingImport.state; state.settings = settings;
          pendingImport = null;
          Core.purgeTrash(state);
          renderLimit = 120;
          const saved = await save();
          if (!saved) {
            /* Roll back both copies: the stored library and the screen
               keep the pre-import notes instead of losing both. */
            state = previous;
            renderHome(); renderDrawer();
            toast("Restore could not be saved on this phone, so your current notes were kept unchanged. Free some space, then try again.");
            return;
          }
          renderHome(); renderDrawer();
          toast("Backup restored");
        });
    });
  }

  /* ---------- Lock screen ---------- */
  function showLock() {
    const kind = lockEnvelope ? lockEnvelope.kind : "pin";
    $("lockSubtitle").textContent = kind === "pin"
      ? "Enter your PIN to unlock your notes."
      : "Enter your password to unlock your notes.";
    const input = $("lockSecret");
    input.value = "";
    input.type = "password";
    input.maxLength = kind === "pin" ? 8 : 128;
    input.inputMode = kind === "pin" ? "numeric" : "text";
    input.placeholder = kind === "pin" ? "PIN" : "Password";
    $("lockError").textContent = "";
    renderLockDots();
    const keypad = $("lockKeypad");
    keypad.innerHTML = kind === "pin"
      ? ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k) =>
          k ? '<button type="button" data-key="' + k + '" aria-label="' +
              (k === "⌫" ? "Delete last digit" : "Digit " + k) + '">' + k + "</button>"
            : "<span></span>").join("")
      : "";
    const overlay = $("lockOverlay");
    overlay.hidden = false;
    overlay.classList.add("show");
    updateInert();
    setTimeout(() => input.focus(), 80);
  }
  function renderLockDots() {
    const len = Math.min($("lockSecret").value.length, 12);
    $("lockDots").innerHTML = Array.from({ length: Math.max(len, 4) },
      (_, i) => '<i class="' + (i < len ? "on" : "") + '"></i>').join("");
  }
  function hideLock() {
    const overlay = $("lockOverlay");
    overlay.hidden = true;
    overlay.classList.remove("show");
    updateInert();
    $("lockSecret").value = "";
    $("lockError").textContent = "";
  }
  async function tryUnlock() {
    if (!lockEnvelope) { hideLock(); return; }
    try {
      const result = await Core.unlockEnvelope(lockEnvelope, $("lockSecret").value);
      if (!loadPlain(result.plaintext))
        throw new Error("Locked data is damaged. Restore from a backup.");
      lockKey = result.key;
      hideLock();
      renderHome(); renderDrawer();
      toast("Welcome back");
      if (pendingImport) importSheet(pendingImport);
    } catch (e) {
      $("lockError").textContent = e.message;
      const card = document.querySelector(".lock-card");
      card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
      $("lockSecret").select();
    }
  }
  /* Wipe every editor field so note text cannot linger in the DOM
     (inspectable, or flashed on unlock) while the app is locked. */
  function clearEditorDom() {
    editingId = null;
    $("noteTitle").value = "";
    $("noteBody").value = "";
    $("noteTags").value = "";
    $("checkAddInput").value = "";
    $("notePreview").innerHTML = "";
    $("notePreview").hidden = true;
    $("noteBody").hidden = false;
    $("checkItems").innerHTML = "";
    $("colorRow").innerHTML = "";
    $("noteFolder").innerHTML = "";
    $("editorMeta").textContent = "";
    $("editorFoot").textContent = "";
    $("checkProgress").textContent = "";
    const ed = $("editor");
    ed.hidden = true;
    ed.classList.remove("closing");
  }
  function lockNow() {
    if (!lockEnvelope) return;
    /* A parsed backup queued while already locked (file-picker
       excursion) survives for the unlock; one from an open import
       sheet in an unlocked session must not linger in memory. */
    if (lockKey) pendingImport = null;
    if (editingId) closeEditor();
    closeSheet();
    closeDrawer();
    if (autoLockTimer) { clearTimeout(autoLockTimer); autoLockTimer = null; }
    hiddenAt = null;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    const finish = () => {
      lockKey = null;
      state = Core.defaultState();
      clearEditorDom();
      renderHome();
      renderDrawer();
      showLock();
    };
    saveChain.then(finish, finish);
  }
  function onHidden() {
    /* Flush only pending work: an unconditional save here would clobber
       stored data with a not-yet-loaded or damaged-boot empty state. */
    const changed = editingId ? flushEditor() : false;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); }
    else if (changed) save();
    if (!lockEnvelope || !lockKey) return;
    const minutes = lockEnvelope.autoLockMinutes;
    if (minutes === 0) { lockNow(); return; }
    if (minutes > 0) {
      /* Keep the earliest hide time: visibilitychange and the Android
         onPause signal both fire for one hide, and the later signal
         must not restart the auto-lock clock. */
      if (hiddenAt === null) hiddenAt = Date.now();
      if (autoLockTimer) clearTimeout(autoLockTimer);
      autoLockTimer = setTimeout(() => { autoLockTimer = null; lockNow(); },
        minutes * 60000);
    }
  }
  function onVisible() {
    if (autoLockTimer) { clearTimeout(autoLockTimer); autoLockTimer = null; }
    /* The timer may have been suspended while hidden (Android freezes
       background WebViews): decide by elapsed hidden time, so coming
       back after the auto-lock delay locks even if it never fired. */
    const due = lockEnvelope && lockKey &&
      Core.autoLockDue(hiddenAt, lockEnvelope.autoLockMinutes, Date.now());
    hiddenAt = null;
    if (due) lockNow();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) onHidden(); else onVisible();
  });
  /* Android shell signals: WebView visibilitychange is not guaranteed on
     every pause path, so onPause/onResume call these directly. */
  window.__arjHidden = onHidden;
  window.__arjVisible = onVisible;
  /* Another window/tab of this app saved: reload instead of silently
     overwriting its changes with this window's stale copy. While editing
     or locked, only warn; never clobber the open editor. */
  window.addEventListener("storage", (e) => {
    if (!e || e.key !== STORE_KEY) return;
    if (e.newValue == null) {
      toast("Notes were erased in another window. Reopen NoteForge before editing further.");
      return;
    }
    /* Another window turned the lock on: adopt the envelope and lock
       here too, so this window can never overwrite it with plain text. */
    let json = null;
    try { json = JSON.parse(e.newValue); } catch (err) { /* damaged */ }
    const envelope = Core.normalizeLockEnvelope(json);
    if (envelope && !lockEnvelope) {
      lockEnvelope = envelope; lockKey = null;
      state = Core.defaultState();
      renderHome(); renderDrawer(); showLock();
      return;
    }
    if (lockEnvelope || editingId || $("sheetRoot").firstChild) {
      toast("Notes changed in another window. Reopen NoteForge to see the latest copy before editing further.");
      return;
    }
    if (loadPlain(e.newValue)) { renderHome(); renderDrawer(); }
  });
  window.addEventListener("pagehide", () => {
    if (autoLockTimer) { clearTimeout(autoLockTimer); autoLockTimer = null; }
    if (editingId) flushEditor();
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  });

  /* ---------- Keyboard: Escape + focus trap for modal layers ---------- */
  document.addEventListener("keydown", (e) => {
    const sheet = $("sheetRoot").querySelector(".sheet");
    if (e.key === "Escape") {
      if (sheet) { closeSheet(); return; }
      if (!$("lockOverlay").hidden) return; /* lock screen stays */
      if (!$("editor").hidden) { closeEditor(); return; }
      if ($("drawer").classList.contains("open")) closeDrawer();
      return;
    }
    if (e.key !== "Tab") return;
    const scope = sheet ||
      (!$("lockOverlay").hidden ? $("lockOverlay") : null) ||
      (!$("editor").hidden ? $("editor") : null) ||
      ($("drawer").classList.contains("open") ? $("drawer") : null);
    if (!scope) return;
    const focusables = [...scope.querySelectorAll(
      'button:not([disabled]),input:not([disabled]),select,textarea,' +
      'a[href],[tabindex="-1"]')]
      .filter((el) => !el.hidden && el.offsetParent !== null &&
        !el.closest("[hidden]"));
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first ||
        !scope.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last ||
        !scope.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  });

  /* ---------- Wiring ---------- */
  function setView(nextView, nextFolder, nextTag) {
    view = nextView; folderFilter = nextFolder || ""; tagFilter = nextTag || "";
    renderLimit = 120;
    renderHome(); renderDrawer();
  }
  function bind() {
    $("menuBtn").addEventListener("click", openDrawer);
    $("drawerClose").addEventListener("click", () => closeDrawer());
    $("scrim").addEventListener("click", () => closeDrawer());
    $("newNoteBtn").addEventListener("click", () => { closeDrawer(); createNote(); });
    $("fab").addEventListener("click", createNote);
    $("addFolderBtn").addEventListener("click", () => folderSheet(null));
    $("settingsBtn").addEventListener("click", () => { closeDrawer(); settingsSheet(); });
    $("guideBtn").addEventListener("click", () => { closeDrawer(); guideSheet(); });
    $("aboutBtn").addEventListener("click", () => { closeDrawer(); aboutSheet(); });
    $("lockNowBtn").addEventListener("click", () => { closeDrawer(); lockNow(); });
    $("drawer").addEventListener("click", (e) => {
      const v = e.target.closest("[data-view]");
      const f = e.target.closest("[data-folder]");
      const t = e.target.closest("[data-tag]");
      if (v) { setView(v.dataset.view, "", ""); closeDrawer(); }
      else if (f) { setView("all", f.dataset.folder, ""); closeDrawer(); }
      else if (t) { setView("all", "", t.dataset.tag); closeDrawer(); }
    });
    let searchTimer = null;
    $("searchInput").addEventListener("input", (e) => {
      if (searchTimer) clearTimeout(searchTimer);
      const value = e.target.value;
      $("searchClear").hidden = !value;
      searchTimer = setTimeout(() => {
        searchTimer = null;
        query = Core.normalizeDigits(value).trim();
        renderLimit = 120;
        renderHome();
      }, 120);
    });
    $("searchClear").addEventListener("click", () => {
      $("searchInput").value = ""; $("searchClear").hidden = true;
      query = ""; renderLimit = 120; renderHome(); $("searchInput").focus();
    });
    $("sortSelect").addEventListener("change", (e) => {
      state.settings.sort = e.target.value; save(); renderHome();
    });
    $("layoutBtn").addEventListener("click", () => {
      state.settings.layout = state.settings.layout === "list" ? "grid" : "list";
      save(); renderHome();
    });
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-show-more]")) {
        renderLimit += 240;
        renderHome();
        const more = document.querySelector("[data-show-more]");
        if (more) more.focus();
        return;
      }
      const clear = e.target.closest("[data-clear]");
      if (clear) {
        if (clear.dataset.clear === "folder") folderFilter = "";
        if (clear.dataset.clear === "tag") tagFilter = "";
        if (clear.dataset.clear === "query") {
          query = ""; $("searchInput").value = ""; $("searchClear").hidden = true;
        }
        renderLimit = 120;
        renderHome(); renderDrawer();
        return;
      }
      if (e.target.id === "emptyNew") { createNote(); return; }
      const menu = e.target.closest("[data-menu]");
      if (menu) { e.stopPropagation(); noteActionsSheet(menu.dataset.menu); return; }
      const card = e.target.closest("[data-note]");
      if (card && $("editor").hidden) openEditor(card.dataset.note);
      const close = e.target.closest("[data-close]");
      if (close) closeSheet();
      if (e.target.hasAttribute && e.target.hasAttribute("data-scrim")) closeSheet();
    });
    /* Keyboard opening goes through each card's title button. */
    /* Editor */
    $("editorBack").addEventListener("click", () => closeEditor());
    $("editorMenu").addEventListener("click", () => { if (editingId) noteActionsSheet(editingId); });
    $("editorPin").addEventListener("click", () => {
      const n = findNote(editingId);
      if (!n) return;
      n.pinned = !n.pinned; touch(n); save(); syncEditorMeta();
      toast(n.pinned ? "Pinned to top" : "Unpinned");
    });
    $("editorPreview").addEventListener("click", () => {
      previewMode = !previewMode;
      flushEditor();
      const n = findNote(editingId);
      $("notePreview").innerHTML = (n && n.body.trim())
        ? Core.renderMarkdown(n.body)
        : '<p class="preview-empty">Nothing to preview yet. Write something first.</p>';
      $("notePreview").hidden = !previewMode;
      $("noteBody").hidden = previewMode;
      $("formatBar").hidden = previewMode;
      $("editorPreview").textContent = previewMode ? "Edit" : "Preview";
    });
    $("noteTitle").addEventListener("input", editorChanged);
    $("noteBody").addEventListener("input", editorChanged);
    $("noteTags").addEventListener("input", editorChanged);
    $("noteFolder").addEventListener("change", editorChanged);
    $("formatBar").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-format]");
      if (!btn) return;
      const area = $("noteBody");
      const result = Core.applyFormat(area.value, area.selectionStart,
        area.selectionEnd, btn.dataset.format);
      area.value = result.text;
      area.focus();
      area.setSelectionRange(result.start, result.end);
      editorChanged();
    });
    $("colorRow").addEventListener("click", (e) => {
      const dot = e.target.closest("[data-color]");
      const n = findNote(editingId);
      if (!dot || !n) return;
      n.color = dot.dataset.color; touch(n);
      renderColors(n.color); saveSoon();
      const again = document.querySelector(
        '#colorRow [data-color="' + n.color + '"]');
      if (again) again.focus();
    });
    $("colorRow").addEventListener("keydown", (e) => {
      if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key))
        return;
      const dots = [...$("colorRow").querySelectorAll("[data-color]")];
      const at = dots.indexOf(document.activeElement);
      if (at < 0) return;
      e.preventDefault();
      const step = (e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : -1;
      dots[(at + step + dots.length) % dots.length].click();
    });
    $("checkAddForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const n = findNote(editingId);
      const text = $("checkAddInput").value.trim();
      if (!n || !text) return;
      if (n.checklist.length >= Core.LIMITS.checklistItems) {
        toast("Checklist is full"); return;
      }
      n.checklist.push({ id: Core.uid("item"), text, done: false });
      $("checkAddInput").value = "";
      touch(n); renderChecklist(); saveSoon();
      $("checkAddInput").focus();
    });
    $("checkItems").addEventListener("click", (e) => {
      const n = findNote(editingId);
      if (!n) return;
      const toggle = e.target.closest("[data-toggle]");
      const remove = e.target.closest("[data-remove]");
      if (toggle) {
        const item = n.checklist.find((i) => i.id === toggle.dataset.toggle);
        if (item) {
          item.done = !item.done; touch(n); renderChecklist(); saveSoon();
          const again = document.querySelector(
            '[data-toggle="' + item.id + '"]');
          if (again) again.focus();
        }
      } else if (remove) {
        n.checklist = n.checklist.filter((i) => i.id !== remove.dataset.remove);
        touch(n); renderChecklist(); saveSoon();
        $("checkAddInput").focus();
      }
    });
    $("checkItems").addEventListener("input", (e) => {
      const input = e.target.closest("[data-text]");
      const n = findNote(editingId);
      if (!input || !n) return;
      const item = n.checklist.find((i) => i.id === input.dataset.text);
      if (item) {
        item.text = input.value.slice(0, Core.LIMITS.checklistText);
        input.closest(".check-item").classList.toggle("done", item.done);
        touch(n); syncEditorMeta(); saveSoon();
      }
    });
    /* Import */
    $("importInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!file) return;
      /* file.size is bytes; the backup cap is characters. Arabic text
         is 2 bytes per character, so the precheck must use the byte
         ceiling or NoteForge's own Arabic backups would be refused. */
      if (file.size > Core.MAX_BACKUP_BYTES) {
        toast("That backup file is over the backup size limit"); return;
      }
      try {
        const text = await file.text();
        const parsed = Core.parseImport(text);
        if (!parsed.ok) { toast(parsed.error); return; }
        importSheet(parsed);
      } catch (err) { toast("Could not read that file"); }
    });
    /* Lock */
    $("lockForm").addEventListener("submit", (e) => { e.preventDefault(); tryUnlock(); });
    $("lockSecret").addEventListener("input", renderLockDots);
    $("lockKeypad").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-key]");
      if (!btn) return;
      const input = $("lockSecret");
      if (btn.dataset.key === "⌫") input.value = input.value.slice(0, -1);
      else if (input.value.length < 8) input.value += btn.dataset.key;
      renderLockDots();
    });
    $("lockForgotBtn").addEventListener("click", () => {
      confirmSheet("Erase locked data?",
        "Without the PIN or password, locked notes cannot be recovered. " +
        "Erasing permanently removes every locked note from this phone, " +
        "including any kept damaged copy, and cannot be undone. Only erase " +
        "if you accept losing those notes or have a backup to restore.",
        "Erase locked data", true, () => {
          localStorage.removeItem(STORE_KEY);
          try { localStorage.removeItem(STORE_KEY + ".damaged"); } catch (e) { /* noop */ }
          lockEnvelope = null; lockKey = null; lockSalt = null;
          pendingImport = null;
          state = Core.defaultState();
          hideLock(); renderHome(); renderDrawer();
          toast("Locked data erased");
        });
    });
  }

  /* ---------- Boot ---------- */
  function boot() {
    bind();
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { /* private mode */ }
    if (raw) {
      let json = null;
      try { json = JSON.parse(raw); } catch (e) { /* damaged */ }
      const envelope = Core.normalizeLockEnvelope(json);
      if (envelope) {
        lockEnvelope = envelope;
        renderHome(); renderDrawer();
        showLock();
        return;
      }
      if (!loadPlain(raw)) {
        /* Preserve the damaged payload instead of silently overwriting it
           on the next save; it may still be recoverable by hand. */
        try {
          if (!localStorage.getItem(STORE_KEY + ".damaged"))
            localStorage.setItem(STORE_KEY + ".damaged", raw);
        } catch (e) { /* storage unavailable */ }
        state = Core.defaultState();
        setTimeout(() => toast(
          "Stored notes were damaged and could not be read. " +
          "A copy was kept on this phone."), 400);
      }
    }
    renderHome(); renderDrawer(); updateInert();
  }
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();

  /* ---- Back law (2026-12-17) ----
     Root Back asks Stay/Exit; internal Back is immediate unless a form
     has unsaved edits or an operation is running, then it asks
     Discard/Keep editing. The Android shell calls window.__arjBack()
     before any WebView history step and only falls back to history when
     this returns "back". Exit goes through the native bridge so the
     activity finishes cleanly (no orphaned workers). */
  (function () {
    var CFG = { app: "NoteForge", exclude: "#editor",
      layerSel: "#sheetRoot .sheet",
      layerOpen: function () { return !!document.getElementById("sheetRoot").firstChild || document.getElementById("drawer").classList.contains("open") || !document.getElementById("editor").hidden; },
      viaHistory: function () { return layers.length > 0; },
      closeLayer: function () {
        if (document.getElementById("sheetRoot").firstChild) closeSheet();
        else if (document.getElementById("drawer").classList.contains("open")) closeDrawer();
        else closeEditor();
      } };
    var initial = new WeakMap(), dirty = new Set(), dialog = null;
    function excluded(el) {
      if (!el || !el.matches || !el.matches("input,textarea,select")) return true;
      var t = (el.type || "").toLowerCase();
      if (["search","file","hidden","range","color","button","submit","reset"].indexOf(t) >= 0) return true;
      if (/search/i.test(el.id || "") || /search/i.test(el.className || "")) return true;
      if (CFG.exclude && el.closest(CFG.exclude)) return true;
      return false;
    }
    function val(el) {
      return (el.type === "checkbox" || el.type === "radio") ? String(el.checked) : String(el.value);
    }
    document.addEventListener("focusin", function (e) {
      if (!excluded(e.target) && !initial.has(e.target)) initial.set(e.target, val(e.target));
    }, true);
    function track(e) {
      var el = e.target;
      if (excluded(el)) return;
      if (!initial.has(el)) initial.set(el, el.defaultValue !== undefined && el.type !== "checkbox" && el.type !== "radio" && el.tagName !== "SELECT" ? String(el.defaultValue) : val(el));
      if (val(el) !== initial.get(el)) dirty.add(el); else dirty.delete(el);
    }
    document.addEventListener("input", track, true);
    document.addEventListener("change", track, true);
    function dirtyEls() {
      var out = [];
      dirty.forEach(function (el) {
        if (el.isConnected && val(el) !== initial.get(el) && el.getClientRects().length) out.push(el);
      });
      return out;
    }
    function inLayer(el) { return !!(CFG.layerSel && el.closest(CFG.layerSel)); }
    function closeDialog() { if (dialog) { dialog.remove(); dialog = null; } }
    function showDialog(title, message, stayLabel, actLabel, onAct) {
      closeDialog();
      var wrap = document.createElement("div");
      wrap.className = "arj-back-dialog";
      wrap.setAttribute("role", "alertdialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("aria-label", title);
      wrap.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(5,5,8,.72);box-sizing:border-box";
      var card = document.createElement("div");
      card.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;background:linear-gradient(160deg,#17171d,#0b0b0f);border:1px solid rgba(212,175,55,.55);border-radius:18px;padding:22px;color:#f5f0e6;box-shadow:0 24px 60px rgba(0,0,0,.6);font:inherit";
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.25rem;color:#e8c766";
      var p = document.createElement("p");
      p.textContent = message;
      p.style.cssText = "margin:0 0 20px;line-height:1.5;color:#e9e4d8";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap";
      var stay = document.createElement("button");
      stay.type = "button"; stay.textContent = stayLabel;
      stay.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:1px solid rgba(212,175,55,.7);background:#101014;color:#e8c766;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      var act = document.createElement("button");
      act.type = "button"; act.textContent = actLabel;
      act.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:0;background:linear-gradient(145deg,#e0202e,#8f0f1a);color:#fff;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      stay.addEventListener("click", closeDialog);
      act.addEventListener("click", function () { closeDialog(); onAct(); });
      wrap.addEventListener("click", function (e) { if (e.target === wrap) closeDialog(); });
      row.append(stay, act); card.append(h, p, row); wrap.append(card);
      document.body.append(wrap); dialog = wrap;
      stay.focus();
    }
    function exitApp() {
      var names = ["ChatForgeNative","NoteForgeNative","TaskForgeNative","HealthForgeNative","ArjoNativeSave","ArjNative"];
      for (var i = 0; i < names.length; i++) {
        var b = window[names[i]];
        if (b && typeof b.exitApp === "function") { b.exitApp(); return; }
      }
    }
    function rootExit() {
      var warn = CFG.rootWarn ? CFG.rootWarn() : null;
      var outside = dirtyEls().filter(function (el) { return !inLayer(el); });
      var msg = warn || (outside.length
        ? "You have unsaved text on this screen. Exit " + CFG.app + " and lose it, or stay?"
        : "Exit " + CFG.app + "?");
      showDialog("Exit " + CFG.app + "?", msg, "Stay", "Exit", exitApp);
      return "handled";
    }
    function discardPrompt() {
      showDialog("Discard unsaved changes?",
        "This form has unsaved changes. Discard them and go back, or keep editing?",
        "Keep editing", "Discard", function () {
          dirtyEls().forEach(function (el) { dirty.delete(el); });
          CFG.closeLayer();
        });
      return "handled";
    }
    window.__arjRootExit = rootExit;
    window.__arjBack = function () {
      if (dialog) { closeDialog(); return "handled"; }
      var layerDirty = dirtyEls().filter(inLayer);
      if (CFG.layerOpen() && layerDirty.length) return discardPrompt();
      if (CFG.layerOpen()) {
        if (CFG.viaHistory && CFG.viaHistory()) return "back";
        CFG.closeLayer(); return "handled";
      }
      if (CFG.nonRoot && CFG.nonRoot()) {
        if (CFG.nonRootViaHistory) return "back";
        CFG.goRoot(); return "handled";
      }
      return rootExit();
    };
    /* Same guard for the sheet/modal close controls and Escape: closing
       a dirty form must not silently discard it either. */
    document.addEventListener("click", function (e) {
      if (dialog || !CFG.layerOpen()) return;
      var t = e.target.closest("[data-close],[data-close-sheet],#sheetClose,#modalClose,.sheet-scrim,#modalScrim,#sheetScrim,[aria-label='Close'],[aria-label='Close dialog']");
      if (t && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (dialog) { e.preventDefault(); e.stopPropagation(); closeDialog(); return; }
      if (CFG.layerOpen() && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
  })();
})();
