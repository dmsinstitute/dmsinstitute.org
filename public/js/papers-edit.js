/**
 * In-place paper editing on /papers/ and /papers/{slug}/.
 * Public visitors never see the controls. Signed-in owner can edit
 * the live KV copy without opening /papers/write/.
 */
(function () {
  function loginUrl() {
    return (
      "/auth/google/login?next=" +
      encodeURIComponent(location.pathname + location.search)
    );
  }

  function addNavLink(href, text, attr) {
    var nav = document.querySelector("header.top nav");
    if (!nav || nav.querySelector("[" + attr + "]")) return;
    var a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    a.setAttribute(attr, "1");
    nav.appendChild(a);
  }

  function addSignOut() {
    addNavLink("/auth/logout?next=/papers/", "Sign out", "data-sign-out");
  }

  function addSignIn() {
    addNavLink(
      "/auth/google/login?next=" + encodeURIComponent("/papers/"),
      "Sign in",
      "data-sign-in",
    );
  }

  function checkSession() {
    return fetch("/api/session", { credentials: "same-origin" }).then(function (res) {
      return res.ok;
    }).catch(function () {
      return false;
    });
  }

  function setupListing() {
    checkSession().then(function (ok) {
      if (!ok) {
        addSignIn();
        return;
      }
      document.body.classList.add("can-edit");
      addSignOut();
      var neu = document.getElementById("newPaperCard");
      if (neu) neu.hidden = false;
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

  function paintPreview(body, preview) {
    if (!window.MdTex || !preview) return;
    preview.innerHTML = body.trim()
      ? MdTex.renderMarkdownToHtml(body)
      : '<p class="hint">Nothing to preview.</p>';
  }

  function renderView(data) {
    var el = document.getElementById("paperView");
    if (!el) return;
    var when = data.updatedAt
      ? new Date(data.updatedAt).toISOString().slice(0, 10)
      : "";
    var heading = document.createElement("h1");
    heading.textContent = data.title || "Untitled";
    var meta = document.createElement("p");
    meta.className = "meta";
    var bits = [];
    if (when) bits.push(when);
    if (data.visibility === "institute") bits.push("members only");
    meta.textContent = bits.join(" · ");
    el.innerHTML = "";
    el.appendChild(heading);
    el.appendChild(meta);
    var rendered = document.createElement("div");
    rendered.innerHTML = window.MdTex
      ? MdTex.renderMarkdownToHtml(data.body || "")
      : "";
    var first = rendered.querySelector(".md-h1");
    if (first && first.textContent.trim() === (data.title || "").trim()) {
      first.remove();
    }
    el.appendChild(rendered);
    document.title = (data.title || "Untitled") + " · DMS Institute";
  }

  function setupPaper() {
    var raw = document.getElementById("paperData");
    if (!raw) return;
    var data;
    try {
      data = JSON.parse(raw.textContent);
    } catch (_e) {
      return;
    }
    renderView(data);

    var view = document.getElementById("paperView");
    var editor = document.getElementById("paperEditor");
    var ownerBar = document.getElementById("paperOwnerBar");
    var titleEl = document.getElementById("pageTitle");
    var slugEl = document.getElementById("pageSlug");
    var bodyEl = document.getElementById("pageBody");
    var previewEl = document.getElementById("pagePreview");
    var saveStatus = document.getElementById("pageSaveStatus");
    var visEl = document.getElementById("pageInstituteOnly");
    var isNew = Boolean(data.isNew);
    var slugManual = !isNew && Boolean(data.slug);
    var wantEdit = isNew || /(?:\?|&)edit=1(?:&|$)/.test(location.search);
    if (wantEdit && view) view.hidden = true;

    function setEdit(on) {
      if (editor) editor.hidden = !on;
      if (view) view.hidden = on;
      if (ownerBar) ownerBar.hidden = on || isNew;
      if (on) {
        titleEl.value = data.title || "";
        slugEl.value = data.slug || (isNew ? slugify(data.title || "") : "");
        bodyEl.value = data.body || "";
        if (visEl) visEl.checked = data.visibility === "institute";
        paintPreview(bodyEl.value, previewEl);
        if (isNew) titleEl.focus();
        else bodyEl.focus();
      }
    }

    function stripEditQuery() {
      if (!wantEdit && !/(?:\?|&)edit=1(?:&|$)/.test(location.search)) return;
      var url = new URL(location.href);
      url.searchParams.delete("edit");
      history.replaceState({}, "", url.pathname + url.search);
      wantEdit = false;
    }

    function apiFail(result, statusEl) {
      if (result.status === 401) {
        statusEl.textContent = "Sign in required";
        window.location.href = loginUrl();
        return true;
      }
      var err = result.data && result.data.error;
      statusEl.textContent =
        err === "reserved"
          ? "That page name is reserved"
          : "Failed" + (err ? " · " + err : "");
      return false;
    }

    function parseRes(res) {
      return res.json().then(function (payload) {
        return { ok: res.ok, status: res.status, data: payload };
      });
    }

    function save() {
      saveStatus.textContent = "Saving…";
      var title = titleEl.value.trim() || "Untitled draft";
      var slug = slugEl.value.trim();
      var body = bodyEl.value;
      var visibility = visEl && visEl.checked ? "institute" : "public";
      fetch("/api/papers", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title,
          body: body,
          slug: slug,
          previousSlug: isNew ? "" : data.slug || "",
          visibility: visibility,
        }),
      })
        .then(parseRes)
        .then(function (result) {
          if (!result.ok) {
            apiFail(result, saveStatus);
            return;
          }
          if (isNew || (result.data.slug && result.data.slug !== data.slug)) {
            window.location.href = result.data.url || "/papers/" + result.data.slug + "/";
            return;
          }
          data.title = title;
          data.body = body;
          data.slug = result.data.slug || data.slug;
          data.updatedAt = result.data.updatedAt || Date.now();
          data.visibility = result.data.visibility || visibility;
          renderView(data);
          setEdit(false);
          stripEditQuery();
          saveStatus.textContent = "";
        })
        .catch(function () {
          saveStatus.textContent = "Save failed";
        });
    }

    function remove() {
      if (isNew || !data.slug) return;
      if (!confirm('Delete “' + (data.title || "Untitled") + "” from Papers?")) {
        return;
      }
      var statusEl = editor && !editor.hidden ? saveStatus : document.getElementById("pageEditStatus");
      if (statusEl) statusEl.textContent = "Deleting…";
      fetch("/api/papers/" + encodeURIComponent(data.slug), {
        method: "DELETE",
        credentials: "same-origin",
      })
        .then(parseRes)
        .then(function (result) {
          if (!result.ok) {
            apiFail(result, statusEl || saveStatus);
            return;
          }
          window.location.href = "/papers/";
        })
        .catch(function () {
          if (statusEl) statusEl.textContent = "Delete failed";
        });
    }

    document.getElementById("btnPageEdit").addEventListener("click", function () {
      setEdit(true);
    });
    document.getElementById("btnPageCancel").addEventListener("click", function () {
      if (isNew) {
        window.location.href = "/papers/";
        return;
      }
      setEdit(false);
      stripEditQuery();
    });
    document.getElementById("btnPageSave").addEventListener("click", save);
    document.getElementById("btnPageDelete").addEventListener("click", remove);
    document.getElementById("btnPageDeleteEdit").addEventListener("click", remove);
    bodyEl.addEventListener("input", function () {
      paintPreview(bodyEl.value, previewEl);
    });
    titleEl.addEventListener("input", function () {
      if (isNew && !slugManual) {
        slugEl.value = slugify(titleEl.value.trim() || "note");
      }
    });
    slugEl.addEventListener("input", function () {
      slugManual = true;
    });

    checkSession().then(function (ok) {
      if (!ok) {
        if (wantEdit || isNew) window.location.href = loginUrl();
        return;
      }
      document.body.classList.add("can-edit");
      addSignOut();
      if (isNew) {
        document.getElementById("btnPageDelete").hidden = true;
        document.getElementById("btnPageDeleteEdit").hidden = true;
      }
      if (ownerBar && !isNew) ownerBar.hidden = false;
      if (wantEdit) setEdit(true);
    });
  }

  if (document.getElementById("paperView")) setupPaper();
  else if (document.getElementById("sitePapers")) setupListing();
})();
