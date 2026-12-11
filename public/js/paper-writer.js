(function () {
  var STORE = "dmsinstitute.papers.v1";
  var SNIPS = {
    H1: { kind: "linePrefix", prefix: "# " },
    H2: { kind: "linePrefix", prefix: "## " },
    H3: { kind: "linePrefix", prefix: "### " },
    B: { kind: "wrap", before: "**", after: "**" },
    I: { kind: "wrap", before: "*", after: "*" },
    $: { kind: "wrap", before: "$", after: "$" },
    $$: { kind: "wrap", before: "$$\n", after: "\n$$" },
    "•": { kind: "linePrefix", prefix: "- " },
  };
  var TEMPLATE =
    "# Untitled draft\n\nUnpublished · " +
    new Date().getFullYear() +
    "\n\n## Abstract\n\n\n\n## 1.\n\nA goal names a desired state against a current state, under constraints you can list. Inline TeX looks like $E = mc^2$. Displayed:\n\n$$\n\\mathcal{L}[q] = \\int \\mathrm{d}t\\, L(q, \\dot q, t)\n$$\n\n## What would falsify this\n\n- \n";

  var state = load();
  var currentId = state.papers[0] ? state.papers[0].id : null;
  var mode = "split";
  var saveTimer = null;
  var previewTimer = null;

  var els = {
    list: document.getElementById("paperList"),
    title: document.getElementById("paperTitle"),
    slug: document.getElementById("paperSlug"),
    vis: document.getElementById("paperInstituteOnly"),
    body: document.getElementById("paperBody"),
    preview: document.getElementById("paperPreview"),
    status: document.getElementById("saveStatus"),
    split: document.getElementById("split"),
    empty: document.getElementById("emptyPane"),
    editor: document.getElementById("editorPane"),
  };

  function uid() {
    return (
      "p_" +
      Math.random().toString(36).slice(2, 10) +
      Date.now().toString(36).slice(-4)
    );
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return { papers: [] };
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.papers)) return { papers: [] };
      return parsed;
    } catch (_e) {
      return { papers: [] };
    }
  }

  function persist() {
    localStorage.setItem(STORE, JSON.stringify(state));
  }

  function current() {
    return state.papers.find(function (p) {
      return p.id === currentId;
    });
  }

  function slugify(title) {
    return (
      String(title || "")
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "note"
    );
  }

  function normalizeSlugInput(raw) {
    var s = String(raw || "").trim();
    try {
      if (/^https?:\/\//i.test(s)) s = new URL(s).pathname;
    } catch (_e) {
      /* keep s */
    }
    s = s.replace(/^\/+/, "").replace(/\/+$/, "");
    if (s.toLowerCase().indexOf("papers/") === 0) s = s.slice("papers/".length);
    s = s.replace(/\/+$/, "");
    return slugify(s);
  }

  function pageSlugFor(paper) {
    if (!paper) return "";
    if (paper.pageSlug) return normalizeSlugInput(paper.pageSlug);
    if (paper.siteSlug) return paper.siteSlug;
    return slugify(paper.title || "Untitled draft");
  }

  function applySnippet(snippet) {
    var el = els.body;
    var start = el.selectionStart;
    var end = el.selectionEnd;
    var value = el.value;
    var selected = value.slice(start, end);
    var next;
    var selStart;
    var selEnd;
    if (snippet.kind === "wrap") {
      next =
        value.slice(0, start) +
        snippet.before +
        selected +
        snippet.after +
        value.slice(end);
      selStart = start + snippet.before.length;
      selEnd = selStart + selected.length;
    } else {
      var lineStart = value.lastIndexOf("\n", start - 1) + 1;
      var lineEndIdx = value.indexOf("\n", end);
      var lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      var block = value.slice(lineStart, lineEnd);
      var prefixed = block
        .split("\n")
        .map(function (l) {
          return l.indexOf(snippet.prefix) === 0 ? l : snippet.prefix + l;
        })
        .join("\n");
      next = value.slice(0, lineStart) + prefixed + value.slice(lineEnd);
      selStart = lineStart;
      selEnd = lineStart + prefixed.length;
    }
    el.value = next;
    el.focus();
    el.setSelectionRange(selStart, selEnd);
    onBodyInput();
  }

  function renderList() {
    if (!state.papers.length) {
      els.list.innerHTML =
        '<p class="hint">Working copies stay in this browser. Save to Papers puts the open draft on the site Papers list.</p>';
      return;
    }
    els.list.innerHTML = state.papers
      .slice()
      .sort(function (a, b) {
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .map(function (p) {
        var active = p.id === currentId ? " active" : "";
        var when = p.updatedAt
          ? new Date(p.updatedAt).toLocaleString()
          : "";
        var where = p.siteSlug ? " · /papers/" + p.siteSlug + "/" : "";
        var vis = p.visibility === "institute" ? " · members" : "";
        return (
          '<button type="button" class="writer-row' +
          active +
          '" data-id="' +
          p.id +
          '"><strong>' +
          escapeText(p.title || "Untitled") +
          "</strong><span>" +
          escapeText(when) +
          escapeText(where) +
          escapeText(vis) +
          "</span></button>"
        );
      })
      .join("");
  }

  function escapeText(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function showEditor(on) {
    els.empty.hidden = on;
    els.editor.hidden = !on;
  }

  function paintPreview() {
    if (!window.MdTex) return;
    var src = els.body.value;
    els.preview.innerHTML = src.trim()
      ? MdTex.renderMarkdownToHtml(src)
      : '<p class="hint">Nothing to preview.</p>';
  }

  function schedulePreview() {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(paintPreview, 80);
  }

  function readFieldsInto(paper) {
    paper.title = els.title.value.trim() || "Untitled draft";
    paper.body = els.body.value;
    paper.pageSlug = normalizeSlugInput(els.slug.value) || slugify(paper.title);
    paper.visibility = els.vis && els.vis.checked ? "institute" : "public";
    paper.updatedAt = Date.now();
  }

  function scheduleSave() {
    var paper = current();
    if (!paper) return;
    els.status.textContent = "Editing…";
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      readFieldsInto(paper);
      persist();
      els.status.textContent = paper.siteSlug
        ? "Saved locally · site copy stale until Save to Papers"
        : "Saved locally";
      renderList();
    }, 400);
  }

  function openPaper(id) {
    currentId = id;
    var paper = current();
    if (!paper) {
      showEditor(false);
      renderList();
      return;
    }
    showEditor(true);
    els.title.value = paper.title || "";
    els.slug.value = pageSlugFor(paper);
    if (els.vis) els.vis.checked = paper.visibility === "institute";
    els.body.value = paper.body || "";
    els.status.textContent = paper.siteSlug
      ? "On site · /papers/" + paper.siteSlug + "/"
      : "Saved locally";
    renderList();
    setMode(mode);
    paintPreview();
  }

  function newPaper() {
    var paper = {
      id: uid(),
      title: "Untitled draft",
      pageSlug: "draft-" + uid().replace(/^p_/, "").slice(0, 8),
      slugManual: false,
      visibility: "public",
      body: TEMPLATE,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.papers.unshift(paper);
    persist();
    openPaper(paper.id);
  }

  function dropLocal(paper) {
    state.papers = state.papers.filter(function (p) {
      return p.id !== paper.id;
    });
    persist();
    openPaper(state.papers[0] ? state.papers[0].id : null);
    if (!state.papers.length) showEditor(false);
  }

  function deletePaper() {
    var paper = current();
    if (!paper) return;
    var title = paper.title || "Untitled";
    var msg = paper.siteSlug
      ? 'Delete “' +
        title +
        '” and remove the site page /papers/' +
        paper.siteSlug +
        "/?"
      : 'Delete local draft “' + title + '”?';
    if (!confirm(msg)) return;
    if (!paper.siteSlug) {
      dropLocal(paper);
      return;
    }
    els.status.textContent = "Deleting…";
    var btn = document.getElementById("btnDelete");
    if (btn) btn.disabled = true;
    fetch("/api/papers/" + encodeURIComponent(paper.siteSlug), {
      method: "DELETE",
      credentials: "same-origin",
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        if (btn) btn.disabled = false;
        if (!result.ok) {
          if (result.status === 401) {
            els.status.textContent = "Sign in required";
            window.location.href = "/auth/google/login";
            return;
          }
          els.status.textContent =
            "Delete failed" +
            (result.data && result.data.error ? " · " + result.data.error : "");
          return;
        }
        dropLocal(paper);
      })
      .catch(function () {
        if (btn) btn.disabled = false;
        els.status.textContent = "Delete failed";
      });
  }

  function saveToSite() {
    var paper = current();
    if (!paper) return;
    readFieldsInto(paper);
    persist();
    els.status.textContent = "Saving to Papers…";
    var btn = document.getElementById("btnSave");
    if (btn) btn.disabled = true;
    fetch("/api/papers", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: paper.title,
        body: paper.body,
        slug: paper.pageSlug || "",
        previousSlug: paper.siteSlug || "",
        visibility: paper.visibility === "institute" ? "institute" : "public",
      }),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        if (btn) btn.disabled = false;
        if (!result.ok) {
          if (result.status === 401) {
            els.status.textContent = "Sign in required";
            window.location.href = "/auth/google/login";
            return;
          }
          var err = result.data && result.data.error;
          els.status.textContent =
            err === "reserved"
              ? "That page name is reserved"
              : "Save failed" + (err ? " · " + err : "");
          return;
        }
        paper.siteSlug = result.data.slug;
        paper.pageSlug = result.data.slug;
        paper.slugManual = true;
        paper.visibility = result.data.visibility || paper.visibility;
        paper.updatedAt = result.data.updatedAt || Date.now();
        els.slug.value = paper.pageSlug;
        persist();
        els.status.innerHTML =
          'On site · <a href="' +
          escapeText(result.data.url) +
          '">' +
          escapeText(result.data.url) +
          "</a>";
        renderList();
      })
      .catch(function () {
        if (btn) btn.disabled = false;
        els.status.textContent = "Save failed";
      });
  }

  function download(kind) {
    var paper = current();
    if (!paper) return;
    var title = (els.title.value || paper.title || "draft").trim();
    var body = els.body.value;
    var safe = title.replace(/[^\w\- ]+/g, "").trim() || "draft";
    var blob;
    var name;
    if (kind === "md") {
      blob = new Blob(["# " + title + "\n\n" + body], {
        type: "text/markdown;charset=utf-8",
      });
      name = safe + ".md";
    } else {
      var html =
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>" +
        escapeText(title) +
        '</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.18.4/dist/katex.min.css"><link rel="stylesheet" href="/css/site.css"><link rel="stylesheet" href="/css/paper-writer.css"></head><body><main class="landing"><article class="paper writer-preview">' +
        MdTex.renderMarkdownToHtml(body) +
        "</article></main></body></html>";
      blob = new Blob([html], { type: "text/html;charset=utf-8" });
      name = safe + ".html";
    }
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  function setMode(next) {
    mode = next;
    document.querySelectorAll("[data-mode]").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-mode") === mode);
    });
    var showEdit = mode === "edit" || mode === "split";
    var showPrev = mode === "preview" || mode === "split";
    els.body.hidden = !showEdit;
    els.preview.hidden = !showPrev;
    els.split.classList.toggle("single", mode !== "split");
    if (showPrev) paintPreview();
  }

  function onBodyInput() {
    schedulePreview();
    scheduleSave();
  }

  function onTitleInput() {
    var paper = current();
    if (paper && !paper.slugManual && !paper.siteSlug) {
      els.slug.value = slugify(els.title.value.trim() || "Untitled draft");
    }
    scheduleSave();
  }

  function onSlugInput() {
    var paper = current();
    if (paper) paper.slugManual = true;
    scheduleSave();
  }

  els.list.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-id]");
    if (btn) openPaper(btn.getAttribute("data-id"));
  });
  document.getElementById("btnNew").addEventListener("click", newPaper);
  document.getElementById("btnSave").addEventListener("click", saveToSite);
  document.getElementById("btnDelete").addEventListener("click", deletePaper);
  document.getElementById("btnMd").addEventListener("click", function () {
    download("md");
  });
  document.getElementById("btnHtml").addEventListener("click", function () {
    download("html");
  });
  document.getElementById("btnPrint").addEventListener("click", function () {
    setMode("preview");
    window.setTimeout(function () {
      window.print();
    }, 50);
  });
  els.title.addEventListener("input", onTitleInput);
  els.slug.addEventListener("input", onSlugInput);
  if (els.vis) els.vis.addEventListener("change", scheduleSave);
  els.body.addEventListener("input", onBodyInput);
  document.querySelectorAll("[data-mode]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      setMode(btn.getAttribute("data-mode"));
    });
  });
  document.querySelectorAll("[data-snip]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (mode === "preview") setMode("split");
      applySnippet(SNIPS[btn.getAttribute("data-snip")]);
    });
  });

  if (!state.papers.length) {
    showEditor(false);
    renderList();
  } else {
    openPaper(currentId);
  }
})();
