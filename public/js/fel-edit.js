(function () {
  const graph = new FelGraph({});
  const sha = document.getElementById("worldSha");
  const ok = document.getElementById("worldOk");
  const origin = document.getElementById("worldOrigin");
  const diag = document.getElementById("diag");
  const list = document.getElementById("defList");
  const status = document.getElementById("saveStatus");
  const KINDS = ["primitive", "concept", "axiom", "theorem", "observation"];

  let rows = [];
  let compileTimer = null;

  function ident(raw) {
    return String(raw || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .join("_")
      .replace(/_+/g, "_");
  }

  function article(id) {
    return /^[aeiou]/i.test(id) ? "an" : "a";
  }

  function toSource() {
    const lines = ["module dms.institute.world", ""];
    rows.forEach((row) => {
      const id = ident(row.id);
      if (!id) return;
      const kind = row.kind === "definition" ? "concept" : row.kind || "concept";
      lines.push(kind + " " + id + ":");
      let sentence = String(row.sentence || "").trim();
      if (sentence && !/[.!?]$/.test(sentence)) sentence += ".";
      if (sentence) lines.push("    " + sentence);
      const parent = ident(row.is_a);
      if (parent && parent !== id) {
        lines.push("    " + article(parent) + " " + parent + ".");
      }
      const extra = (row.extra || [])
        .map(ident)
        .filter((name) => name && name !== id && name !== parent);
      if (extra.length) lines.push("    depends on " + extra.join(", ") + ".");
      lines.push("");
    });
    return lines.join("\n");
  }

  function rowsFromWorld(world) {
    return ((world && world.concepts) || []).map((concept) => {
      const deps = concept.dependencies || [];
      return {
        kind: concept.kind === "definition" ? "concept" : concept.kind,
        id: concept.id,
        sentence: concept.fel_definition || "",
        is_a: deps[0] || "",
        extra: deps.slice(1),
      };
    });
  }

  function showDiag(payload) {
    const rowsOut = ((payload.world && payload.world.diagnostics) || payload.diagnostics || []);
    const err = payload.error ? [payload.error] : [];
    const lines = err.concat(
      rowsOut.map((row) => (row.severity || "note") + " [" + (row.code || "") + "] " + (row.message || "")),
    );
    diag.textContent = lines.join("\n");
  }

  function apply(payload, fill) {
    graph.apply(payload);
    const world = payload.world || {};
    sha.textContent = "sha " + (world.content_sha256 || "").slice(0, 12);
    ok.textContent = world.ok ? "ok" : "unmet";
    ok.classList.toggle("on", !!world.ok);
    ok.classList.toggle("no", !world.ok);
    origin.textContent =
      payload.origin === "kv"
        ? "published"
        : payload.origin === "preview"
          ? "preview"
          : payload.origin === "seed"
            ? "seed"
            : payload.origin || "—";
    if (fill) {
      rows = rowsFromWorld(world);
      renderList();
    }
    showDiag(payload);
    return payload;
  }

  function setStatus(text) {
    if (status) status.textContent = text;
  }

  function kindOptions(selected) {
    return KINDS.map((kind) => {
      const on = kind === selected ? " selected" : "";
      return '<option value="' + kind + '"' + on + ">" + kind + "</option>";
    }).join("");
  }

  function parentOptions(row) {
    const self = ident(row.id);
    const opts = ['<option value="">is a —</option>'];
    rows.forEach((other) => {
      const id = ident(other.id);
      if (!id || id === self) return;
      const on = id === ident(row.is_a) ? " selected" : "";
      opts.push('<option value="' + id + '"' + on + ">" + id.replace(/_/g, " ") + "</option>");
    });
    return opts.join("");
  }

  function renderList() {
    const selected = graph.selected;
    list.innerHTML = rows.map((row, index) => {
      const on = ident(row.id) === selected ? " on" : "";
      return (
        '<div class="def-row' + on + '" data-index="' + index + '" id="def-' + ident(row.id) + '">' +
        '<select class="def-kind" aria-label="Kind">' + kindOptions(row.kind) + "</select>" +
        '<input class="def-id" aria-label="Name" spellcheck="false" value="' +
        String(row.id || "").replace(/"/g, "&quot;") + '">' +
        '<input class="def-sentence" aria-label="Definition" value="' +
        String(row.sentence || "").replace(/"/g, "&quot;") + '">' +
        '<select class="def-isa" aria-label="Is a">' + parentOptions(row) + "</select>" +
        '<button class="btn def-del" type="button" aria-label="Remove">×</button>' +
        "</div>"
      );
    }).join("");
    list.querySelectorAll(".def-row").forEach((el) => {
      const index = Number(el.getAttribute("data-index"));
      el.querySelector(".def-kind").addEventListener("change", (event) => {
        rows[index].kind = event.target.value;
        scheduleCompile();
      });
      el.querySelector(".def-id").addEventListener("input", (event) => {
        rows[index].id = event.target.value;
        scheduleCompile(true);
      });
      el.querySelector(".def-sentence").addEventListener("input", (event) => {
        rows[index].sentence = event.target.value;
        scheduleCompile();
      });
      el.querySelector(".def-isa").addEventListener("change", (event) => {
        rows[index].is_a = event.target.value;
        scheduleCompile();
      });
      el.querySelector(".def-del").addEventListener("click", () => {
        rows.splice(index, 1);
        renderList();
        scheduleCompile();
      });
      el.addEventListener("focusin", () => {
        const id = ident(rows[index].id);
        if (id) graph.select(id);
      });
    });
  }

  function focusRow(id) {
    const row = document.getElementById("def-" + ident(id));
    if (!row) return;
    list.querySelectorAll(".def-row").forEach((el) => el.classList.toggle("on", el === row));
    const input = row.querySelector(".def-sentence");
    if (input) {
      input.focus();
      input.select();
    }
    row.scrollIntoView({ block: "nearest" });
  }

  graph.onSelect = focusRow;

  async function post(path, body) {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body || {}),
    });
    const payload = await res.json().catch(() => ({ error: "invalid_json" }));
    if (res.status === 401) {
      location.href = "/auth/google/login?next=" + encodeURIComponent("/fel/edit/");
      return payload;
    }
    payload._http = res.status;
    return payload;
  }

  async function compileNow() {
    setStatus("Checking…");
    const payload = await post("/api/fel/compile", { source: toSource() });
    apply(payload, false);
    setStatus(payload.ok ? "Checked (not published)" : "Check refused");
  }

  function scheduleCompile(rerenderParents) {
    if (rerenderParents) {
      list.querySelectorAll(".def-row").forEach((el, index) => {
        const sel = el.querySelector(".def-isa");
        if (sel) sel.innerHTML = parentOptions(rows[index]);
      });
    }
    clearTimeout(compileTimer);
    compileTimer = setTimeout(compileNow, 450);
  }

  document.getElementById("btnPublish").addEventListener("click", async () => {
    setStatus("Publishing…");
    const payload = await post("/api/fel/publish", { source: toSource() });
    apply(payload, false);
    setStatus(payload.published ? "Published to dmsinstitute.org/fel/" : "Publish refused");
  });

  document.getElementById("btnAdd").addEventListener("click", () => {
    rows.push({
      kind: "concept",
      id: "new_concept",
      sentence: "",
      is_a: "",
      extra: [],
    });
    renderList();
    const last = list.querySelector(".def-row:last-child .def-id");
    if (last) last.focus();
  });

  document.getElementById("btnReset").addEventListener("click", async () => {
    if (!confirm("Reload the factory seed and unpublish the live copy?")) return;
    setStatus("Reloading seed…");
    const payload = await post("/api/fel/reset", {});
    apply(payload, true);
    setStatus(payload.reset ? "Seed restored" : "Reset refused");
  });

  fetch("/api/fel", { headers: { Accept: "application/json" }, credentials: "same-origin" })
    .then((res) => res.json())
    .then((payload) => apply(payload, true))
    .catch(() => {
      diag.textContent = "Could not load the world model.";
    });
})();
