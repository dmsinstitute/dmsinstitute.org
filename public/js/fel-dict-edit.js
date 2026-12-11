(function () {
  const okEl = document.getElementById("dictOk");
  const originEl = document.getElementById("dictOrigin");
  const shaEl = document.getElementById("dictSha");
  const diag = document.getElementById("diag");
  const impactEl = document.getElementById("impact");
  const list = document.getElementById("defList");
  const axiomList = document.getElementById("axiomList");
  const proposalList = document.getElementById("proposalList");
  const status = document.getElementById("saveStatus");

  let entries = [];
  let axioms = [];
  let checkTimer = null;

  function esc(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function lines(value) {
    return String(value || "")
      .split(/\n/)
      .map((row) => row.trim())
      .filter(Boolean);
  }

  function testsFrom(text) {
    return lines(text).map((row) => {
      const match = row.match(/^(.*?)\s*=>\s*(match|not_match)\s*$/i);
      if (!match) return { case: row, expects: "not_match" };
      return { case: match[1].trim(), expects: match[2].toLowerCase() === "match" ? "match" : "not_match" };
    });
  }

  function testsTo(items) {
    return (items || []).map((item) => item.case + " => " + item.expects).join("\n");
  }

  function readForm() {
    entries = [...list.querySelectorAll(".sense-card")].map((card) => ({
      term: card.querySelector(".f-term").value.trim(),
      sense: Number(card.querySelector(".f-sense").value) || 1,
      part_of_speech: card.querySelector(".f-pos").value.trim(),
      definition: card.querySelector(".f-def").value.trim(),
      primitive: card.querySelector(".f-prim").checked,
      status: card.querySelector(".f-status").value,
      notes: card.querySelector(".f-notes").value.trim(),
      examples: lines(card.querySelector(".f-examples").value),
      counterexamples: lines(card.querySelector(".f-counters").value),
      tests: testsFrom(card.querySelector(".f-tests").value),
    }));
    axioms = [...axiomList.querySelectorAll(".axiom-card")].map((card, index) => ({
      id: card.querySelector(".f-ax-id").value.trim() || "axiom." + (index + 1),
      text: card.querySelector(".f-ax-text").value.trim(),
      status: card.querySelector(".f-ax-status").value,
    }));
  }

  function cardHtml(row) {
    return (
      '<article class="sense-card" data-id="' +
      esc(row.id || "") +
      '">' +
      '<div class="sense-grid">' +
      '<label>Term<input class="f-term" value="' +
      esc(row.term || "") +
      '"></label>' +
      '<label>Sense<input class="f-sense" type="number" min="1" value="' +
      esc(String(row.sense || 1)) +
      '"></label>' +
      '<label>Part of speech<input class="f-pos" value="' +
      esc(row.part_of_speech || "") +
      '"></label>' +
      '<label>Status<select class="f-status"><option value="draft"' +
      (row.status !== "accepted" ? " selected" : "") +
      '>draft</option><option value="accepted"' +
      (row.status === "accepted" ? " selected" : "") +
      ">accepted</option></select></label>" +
      '<label class="sense-check"><input class="f-prim" type="checkbox"' +
      (row.primitive ? " checked" : "") +
      "> primitive</label>" +
      "</div>" +
      '<label>Definition<textarea class="f-def" rows="2">' +
      esc(row.definition || "") +
      "</textarea></label>" +
      '<label>Notes<input class="f-notes" value="' +
      esc(row.notes || "") +
      '"></label>' +
      '<div class="sense-extra">' +
      "<label>Examples<textarea class=\"f-examples\" rows=\"2\">" +
      esc((row.examples || []).join("\n")) +
      "</textarea></label>" +
      "<label>Counterexamples<textarea class=\"f-counters\" rows=\"2\">" +
      esc((row.counterexamples || []).join("\n")) +
      "</textarea></label>" +
      "<label>Tests <span class=\"muted\">case => match|not_match</span><textarea class=\"f-tests\" rows=\"2\">" +
      esc(testsTo(row.tests)) +
      "</textarea></label>" +
      "</div>" +
      '<p class="note f-deps"></p>' +
      '<button class="btn def-del" type="button">Remove</button>' +
      "</article>"
    );
  }

  function axiomHtml(row) {
    return (
      '<article class="axiom-card">' +
      '<div class="sense-grid">' +
      '<label>Id<input class="f-ax-id" value="' +
      esc(row.id || "") +
      '"></label>' +
      '<label>Status<select class="f-ax-status"><option value="draft"' +
      (row.status !== "accepted" ? " selected" : "") +
      '>draft</option><option value="accepted"' +
      (row.status === "accepted" ? " selected" : "") +
      ">accepted</option></select></label>" +
      "</div>" +
      '<label>Axiom<textarea class="f-ax-text" rows="2">' +
      esc(row.text || row.statement || "") +
      "</textarea></label>" +
      '<button class="btn def-del" type="button">Remove</button>' +
      "</article>"
    );
  }

  function render() {
    list.innerHTML = entries.map(cardHtml).join("");
    axiomList.innerHTML = axioms.map(axiomHtml).join("");
    const hash = location.hash.replace(/^#/, "");
    if (hash) {
      const card = list.querySelector('[data-id="' + hash + '"]');
      if (card) {
        card.classList.add("on");
        card.scrollIntoView({ block: "center" });
      }
    }
  }

  function showDiag(payload) {
    const dict = (payload.snapshot && payload.snapshot.dictionary) || payload.dictionary || {};
    const rows = payload.diagnostics || dict.diagnostics || [];
    const linesOut = (payload.error ? [payload.error] : []).concat(
      rows.map((row) => (row.severity || "note") + " [" + (row.code || "") + "] " + (row.message || "")),
    );
    diag.textContent = linesOut.join("\n");
    const impact = payload.impact || [];
    impactEl.textContent = impact
      .filter((row) => row.total)
      .map((row) => "Changing " + row.id + " affects " + row.total + " dependent definition" + (row.total === 1 ? "" : "s") + ": " + row.dependents.join(", "))
      .join("\n");
    const undef = payload.undefined_terms || {};
    const leftover = Object.keys(undef)
      .filter((id) => undef[id] && undef[id].length)
      .map((id) => id + ": " + undef[id].join(", "));
    if (leftover.length) {
      diag.textContent = (diag.textContent ? diag.textContent + "\n" : "") + leftover.map((row) => "note [undefined-word] " + row).join("\n");
    }
    const compiled = dict.entries || [];
    list.querySelectorAll(".sense-card").forEach((card, index) => {
      const row = compiled[index];
      const slot = card.querySelector(".f-deps");
      if (!slot) return;
      if (!row) {
        slot.textContent = "";
        return;
      }
      slot.textContent = "id " + row.id + " v" + row.version + " · depends on " + ((row.depends_on || []).join(", ") || "none");
    });
  }

  function apply(payload) {
    const snap = payload.snapshot || payload;
    const dict = snap.dictionary || {};
    okEl.textContent = dict.ok ? "ok" : "unmet";
    okEl.classList.toggle("on", !!dict.ok);
    okEl.classList.toggle("no", !dict.ok);
    originEl.textContent = snap.origin || "—";
    shaEl.textContent = "sha " + String(dict.content_sha256 || "").slice(0, 12);
    if (dict.entries) entries = dict.entries;
    if (dict.axioms) axioms = dict.axioms;
    render();
    showDiag(payload);
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ error: "bad json" }));
    if (res.status === 401) {
      location.href = "/auth/google/login?next=" + encodeURIComponent("/fel/edit/");
      return data;
    }
    return data;
  }

  async function checkNow() {
    readForm();
    status.textContent = "checking…";
    const data = await post("/api/fel/check", { entries: entries, axioms: axioms });
    showDiag(data);
    const dict = data.snapshot && data.snapshot.dictionary;
    if (dict) {
      okEl.textContent = dict.ok ? "ok" : "unmet";
      okEl.classList.toggle("on", !!dict.ok);
      okEl.classList.toggle("no", !dict.ok);
      shaEl.textContent = "sha " + String(dict.content_sha256 || "").slice(0, 12);
      originEl.textContent = "preview";
    }
    status.textContent = data.ok ? "ok" : "unmet";
  }

  function scheduleCheck() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(checkNow, 450);
  }

  list.addEventListener("input", scheduleCheck);
  axiomList.addEventListener("input", scheduleCheck);
  list.addEventListener("click", (event) => {
    if (!event.target.classList.contains("def-del")) return;
    event.target.closest(".sense-card").remove();
    scheduleCheck();
  });
  axiomList.addEventListener("click", (event) => {
    if (!event.target.classList.contains("def-del")) return;
    event.target.closest(".axiom-card").remove();
    scheduleCheck();
  });

  document.getElementById("btnAdd").addEventListener("click", () => {
    readForm();
    entries.push({
      term: "",
      sense: 1,
      part_of_speech: "noun",
      definition: "",
      primitive: false,
      status: "draft",
      notes: "",
      examples: [],
      counterexamples: [],
      tests: [],
    });
    render();
  });

  document.getElementById("btnAddAxiom").addEventListener("click", () => {
    readForm();
    axioms.push({ id: "", text: "", status: "draft" });
    render();
  });

  document.getElementById("btnCheck").addEventListener("click", checkNow);

  document.getElementById("btnPublish").addEventListener("click", async () => {
    readForm();
    status.textContent = "publishing…";
    const data = await post("/api/fel/publish", { entries: entries, axioms: axioms });
    apply(data);
    status.textContent = data.ok ? "published" : "published with errors";
  });

  document.getElementById("btnReset").addEventListener("click", async () => {
    if (!confirm("Replace the live dictionary with the seed file?")) return;
    status.textContent = "resetting…";
    const data = await post("/api/fel/reset", {});
    apply(data);
    status.textContent = "seed reloaded";
  });

  fetch("/api/fel")
    .then((res) => res.json())
    .then((data) => {
      apply(data);
      return loadProposals();
    })
    .catch((err) => {
      diag.textContent = String(err);
      okEl.textContent = "error";
      okEl.classList.add("no");
    });

  async function loadProposals() {
    if (!proposalList) return;
    const res = await fetch("/api/fel/proposals");
    const data = await res.json();
    const rows = (data.proposals || []).filter((row) => row.status === "pending");
    if (!rows.length) {
      proposalList.innerHTML = '<p class="note">None pending.</p>';
      return;
    }
    proposalList.innerHTML = rows
      .map((row) => {
        const terms = (row.entries || []).map((item) => item.term || item.id).join(", ");
        return (
          '<article class="sense-card" data-proposal="' +
          esc(row.id) +
          '"><p><strong>' +
          esc(row.id) +
          "</strong> — " +
          esc(row.note || "no note") +
          "</p><p class=\"note\">" +
          esc(terms || (row.axioms || []).length + " axioms") +
          '</p><div class="dict-actions"><button class="btn primary" type="button" data-apply="' +
          esc(row.id) +
          '">Apply</button><button class="btn" type="button" data-reject="' +
          esc(row.id) +
          '">Reject</button></div></article>'
        );
      })
      .join("");
  }

  if (proposalList) {
    proposalList.addEventListener("click", async (event) => {
      const applyId = event.target.getAttribute("data-apply");
      const rejectId = event.target.getAttribute("data-reject");
      const id = applyId || rejectId;
      if (!id) return;
      const action = applyId ? "apply" : "reject";
      status.textContent = action + "ing…";
      const data = await post("/api/fel/proposals/" + encodeURIComponent(id) + "/" + action, {});
      if (data.snapshot) apply(data);
      await loadProposals();
      status.textContent = action + "ed";
    });
  }
})();
