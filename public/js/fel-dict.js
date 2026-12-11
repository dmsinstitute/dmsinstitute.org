(function () {
  const okEl = document.getElementById("dictOk");
  const originEl = document.getElementById("dictOrigin");
  const shaEl = document.getElementById("dictSha");
  const statusEl = document.getElementById("statusLine");
  const indexEl = document.getElementById("indexView");
  const entryEl = document.getElementById("entryView");
  const form = document.getElementById("searchForm");
  const q = document.getElementById("q");

  let snapshot = null;

  function esc(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function dictionary() {
    return (snapshot && snapshot.dictionary) || { entries: [], axioms: [], diagnostics: [] };
  }

  function byId(id) {
    return dictionary().entries.find((row) => row.id === id);
  }

  function termPath(term, sense) {
    const slug = encodeURIComponent(term);
    return sense ? "/fel/" + slug + "/" + sense + "/" : "/fel/" + slug + "/";
  }

  function parseRoute() {
    const parts = location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    if (parts[0] !== "fel" || parts.length < 2) return { term: "", sense: 0 };
    return {
      term: decodeURIComponent(parts[1] || "").replace(/_/g, " "),
      sense: parts[2] ? Number(parts[2]) : 0,
    };
  }

  function dependents(id) {
    return dictionary().entries.filter((row) => (row.depends_on || []).includes(id)).map((row) => row.id);
  }

  function allDependents(id) {
    const seen = [];
    const stack = dependents(id);
    while (stack.length) {
      const current = stack.pop();
      if (seen.indexOf(current) >= 0) continue;
      seen.push(current);
      stack.push.apply(stack, dependents(current));
    }
    return seen;
  }

  function chip(id) {
    const row = byId(id);
    const label = row ? row.term + (row.sense > 1 || dictionary().entries.filter((item) => item.term === row.term).length > 1 ? "." + row.sense : "") : id;
    const href = row ? termPath(row.term, row.sense) : "/fel/";
    return '<a class="dict-chip" href="' + esc(href) + '">' + esc(label) + "</a>";
  }

  function metaBar(payload) {
    const dict = payload.dictionary || {};
    okEl.textContent = dict.ok ? "ok" : "unmet";
    okEl.classList.toggle("on", !!dict.ok);
    okEl.classList.toggle("no", !dict.ok);
    originEl.textContent = payload.origin || "—";
    shaEl.textContent = "sha " + String(dict.content_sha256 || "").slice(0, 12);
  }

  function kernelBlock(row) {
    const kernel = (snapshot && snapshot.kernel) || {};
    const rows = (kernel.obligations || []).filter((item) => String(item.id || "").indexOf(row.id) === 0);
    if (!rows.length) return "";
    return (
      "<h3>Kernel</h3><ul class=\"kernel-list\">" +
      rows
        .map(
          (item) =>
            "<li><code>" +
            esc(item.status) +
            "</code> " +
            esc(item.statement) +
            (item.note ? '<span class="muted"> — ' + esc(item.note) + "</span>" : "") +
            "</li>",
        )
        .join("") +
      "</ul>"
    );
  }

  function groupedEntries(rows) {
    const map = new Map();
    rows.forEach((row) => {
      const list = map.get(row.term) || [];
      list.push(row);
      map.set(row.term, list);
    });
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  function filterRows(query) {
    const needle = String(query || "").trim().toLowerCase();
    const rows = dictionary().entries.slice();
    if (!needle) return rows;
    return rows.filter((row) => {
      return (
        row.term.indexOf(needle) >= 0 ||
        row.id.indexOf(needle) >= 0 ||
        (row.definition || "").toLowerCase().indexOf(needle) >= 0
      );
    });
  }

  function renderIndex(query) {
    const rows = filterRows(query);
    const groups = groupedEntries(rows);
    const axioms = dictionary().axioms || [];
    if (!groups.length) {
      indexEl.innerHTML = '<p class="note">No matching senses.</p>';
      return;
    }
    indexEl.innerHTML =
      '<ol class="dict-index">' +
      groups
        .map(([term, senses]) => {
          const lead = senses[0];
          const extra =
            senses.length > 1
              ? '<span class="dict-senses">' +
                senses
                  .map((row) => '<a href="' + esc(termPath(term, row.sense)) + '">' + row.sense + "</a>")
                  .join(" · ") +
                "</span>"
              : "";
          const def = lead.primitive ? "primitive" : lead.definition;
          return (
            '<li><a class="dict-index-term" href="' +
            esc(termPath(term, senses.length === 1 ? lead.sense : 0)) +
            '">' +
            esc(term) +
            "</a>" +
            extra +
            '<p>' +
            esc(def) +
            "</p></li>"
          );
        })
        .join("") +
      "</ol>" +
      (query
        ? ""
        : '<section class="dict-axioms"><h2>Axioms</h2>' +
          (axioms.length
            ? "<ul>" + axioms.map((row) => "<li>" + esc(row.text) + "</li>").join("") + "</ul>"
            : '<p class="note">None yet.</p>') +
          "</section>");
  }

  function renderSense(row, opts) {
    const others = dictionary().entries.filter((item) => item.term === row.term);
    const used = allDependents(row.id);
    const tests = row.tests || [];
    const examples = row.examples || [];
    const counters = row.counterexamples || [];
    return (
      '<section class="dict-sense" id="' +
      esc(row.id) +
      '">' +
      (opts && opts.showTerm
        ? '<p class="dict-kicker">' +
          esc(row.part_of_speech || "sense") +
          " · " +
          esc(row.id) +
          "</p>" +
          "<h2>" +
          esc(row.term) +
          "." +
          row.sense +
          "</h2>"
        : '<p class="dict-kicker">sense ' +
          row.sense +
          (row.part_of_speech ? " · " + esc(row.part_of_speech) : "") +
          "</p>") +
      '<p class="dict-def">' +
      (row.primitive ? "<em>primitive</em> — " + esc(row.notes || "undefined term") : esc(row.definition || "—")) +
      "</p>" +
      '<dl class="dict-meta">' +
      "<div><dt>Depends on</dt><dd>" +
      ((row.depends_on || []).length ? row.depends_on.map(chip).join(" ") : '<span class="muted">none</span>') +
      "</dd></div>" +
      "<div><dt>Used by</dt><dd>" +
      (used.length ? used.map(chip).join(" ") : '<span class="muted">none</span>') +
      "</dd></div>" +
      "<div><dt>Status</dt><dd>" +
      esc(row.status) +
      "</dd></div>" +
      "<div><dt>Version</dt><dd>" +
      esc(String(row.version || 1)) +
      "</dd></div>" +
      "</dl>" +
      (row.notes ? '<p class="note">' + esc(row.notes) + "</p>" : "") +
      (examples.length
        ? "<h3>Examples</h3><ul>" + examples.map((item) => "<li>" + esc(item) + "</li>").join("") + "</ul>"
        : "") +
      (counters.length
        ? "<h3>Counterexamples</h3><ul>" + counters.map((item) => "<li>" + esc(item) + "</li>").join("") + "</ul>"
        : "") +
      (tests.length
        ? "<h3>Tests</h3><ul>" +
          tests
            .map(
              (item) =>
                "<li>" +
                esc(item.case) +
                ' → <code>' +
                esc(item.expects) +
                "</code></li>",
            )
            .join("") +
          "</ul>"
        : "") +
      kernelBlock(row) +
      '<div class="dict-actions">' +
      '<button class="btn" type="button" data-expand="' +
      esc(row.id) +
      '" data-depth="1">Expand 1</button>' +
      '<button class="btn" type="button" data-expand="' +
      esc(row.id) +
      '" data-depth="3">Expand 3</button>' +
      '<button class="btn" type="button" data-expand="' +
      esc(row.id) +
      '" data-full="true">Expand full</button>' +
      '<button class="btn" type="button" data-infer="' +
      esc(row.id) +
      '">Generate consequences</button>' +
      '<button class="btn" type="button" data-kernel="' +
      esc(row.id) +
      '">Check kernel</button>' +
      '<a class="btn" href="/fel/edit/#' +
      esc(row.id) +
      '">Edit</a>' +
      "</div>" +
      '<pre class="dict-expand" id="expand-' +
      esc(row.id) +
      '" hidden></pre>' +
      (others.length > 1 && !(opts && opts.hideSiblings)
        ? '<p class="note">Other senses: ' +
          others
            .filter((item) => item.id !== row.id)
            .map((item) => '<a href="' + esc(termPath(item.term, item.sense)) + '">' + item.sense + "</a>")
            .join(" · ") +
          "</p>"
        : "") +
      "</section>"
    );
  }

  function renderEntry(term, sense) {
    const rows = dictionary().entries.filter((row) => row.term === term || row.id === term);
    const chosen = sense ? rows.filter((row) => row.sense === sense) : rows;
    indexEl.hidden = true;
    entryEl.hidden = false;
    if (!chosen.length) {
      entryEl.innerHTML =
        '<p class="note">No FEL definition for “' +
        esc(term) +
        '”. The representation stays undefined rather than guessing.</p><p><a href="/fel/">Back to the dictionary</a></p>';
      document.title = term + " · FEL";
      return;
    }
    const head = chosen[0];
    const ambiguous = !sense && chosen.length > 1;
    document.title = head.term.toUpperCase() + " · FEL";
    entryEl.innerHTML =
      '<p class="dict-back"><a href="/fel/">Dictionary</a></p>' +
      '<h1 class="dict-term">' +
      esc(head.term) +
      "</h1>" +
      (ambiguous
        ? '<p class="dict-flag">This term has ' +
          chosen.length +
          " senses. FEL does not silently pick one.</p>"
        : "") +
      chosen.map((row) => renderSense(row, { showTerm: chosen.length > 1 })).join("");
  }

  function showRoute() {
    const route = parseRoute();
    if (!route.term) {
      document.title = "FEL · DMS Institute";
      indexEl.hidden = false;
      entryEl.hidden = true;
      renderIndex(q.value);
      return;
    }
    q.value = route.term;
    const rows = dictionary().entries.filter((row) => row.term === route.term || row.id === route.term);
    if (!rows.length) {
      document.title = route.term + " · FEL";
      indexEl.hidden = false;
      entryEl.hidden = true;
      renderIndex(route.term);
      return;
    }
    renderEntry(route.term, route.sense);
  }

  async function expand(id, depth, full) {
    const params = full ? "full=true" : "depth=" + encodeURIComponent(depth);
    const res = await fetch("/api/fel/expand/" + encodeURIComponent(id) + "?" + params);
    const data = await res.json();
    const box = document.getElementById("expand-" + id);
    if (!box) return;
    box.hidden = false;
    box.textContent = data.ok ? data.text : data.error || "expand failed";
  }

  async function infer(id) {
    const res = await fetch("/api/fel/infer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id }),
    });
    const data = await res.json();
    const box = document.getElementById("expand-" + id);
    if (!box) return;
    box.hidden = false;
    const lines = [
      data.note || "",
      "",
      "Resolved: " + (data.resolved || []).map((row) => row.id).join(", "),
      "",
    ];
    (data.expansions || []).forEach((row) => {
      lines.push(row.id);
      lines.push("  " + ((row.depth1 && row.depth1.text) || ""));
    });
    if ((data.axioms || []).length) {
      lines.push("", "Axioms:");
      data.axioms.forEach((row) => lines.push("  " + row.text));
    }
    box.textContent = lines.join("\n");
  }

  async function kernelCheck(id) {
    const row = byId(id);
    if (!row) return;
    const ident = id.replace(/[^a-z0-9_]+/g, "_") + "_def";
    const text = row.primitive
      ? "theorem " + ident + " : " + id + " ≡ " + row.term + " := by\n  rfl"
      : "theorem " + ident + " : " + id + " ≡ " + row.definition + " := by\n  unfold " + id + "\n  rfl";
    const res = await fetch("/api/fel/kernel/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text }),
    });
    const data = await res.json();
    const box = document.getElementById("expand-" + id);
    if (!box) return;
    box.hidden = false;
    box.textContent =
      (data.lean || "") +
      "\n\nclosed=" +
      String(data.closed) +
      " sorry=" +
      String(data.sorry) +
      "\n" +
      ((data.diagnostics || []).map((row) => row.code + ": " + row.message).join("\n") || "ok");
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const term = q.value.trim();
    const dest = term ? termPath(term, 0) : "/fel/";
    history.pushState({}, "", dest);
    showRoute();
  });

  q.addEventListener("input", () => {
    if (!parseRoute().term) renderIndex(q.value);
  });

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (link) {
      const href = link.getAttribute("href") || "";
      if (href.startsWith("/fel/") && !href.startsWith("/fel/edit") && !href.startsWith("/fel/llm")) {
        event.preventDefault();
        history.pushState({}, "", href);
        showRoute();
        return;
      }
    }
    const expandBtn = event.target.closest("[data-expand]");
    if (expandBtn) {
      expand(expandBtn.getAttribute("data-expand"), expandBtn.getAttribute("data-depth") || "1", expandBtn.getAttribute("data-full") === "true");
      return;
    }
    const inferBtn = event.target.closest("[data-infer]");
    if (inferBtn) {
      infer(inferBtn.getAttribute("data-infer"));
      return;
    }
    const kernelBtn = event.target.closest("[data-kernel]");
    if (kernelBtn) kernelCheck(kernelBtn.getAttribute("data-kernel"));
  });

  window.addEventListener("popstate", showRoute);

  fetch("/api/fel")
    .then((res) => res.json())
    .then((payload) => {
      snapshot = payload;
      metaBar(payload);
      const dict = payload.dictionary || {};
      const diags = dict.diagnostics || [];
      const kernel = payload.kernel || {};
      statusEl.textContent =
        dict.entries.length +
        " senses" +
        (payload.publishedAt ? " · published " + new Date(payload.publishedAt).toISOString().slice(0, 10) : " · seed") +
        (kernel.closed != null ? " · kernel closed " + kernel.closed + " / open " + kernel.open : "") +
        (diags.length ? " · " + diags.length + " diagnostics" : "");
      showRoute();
    })
    .catch((err) => {
      statusEl.textContent = String(err);
      okEl.textContent = "error";
      okEl.classList.add("no");
    });
})();
