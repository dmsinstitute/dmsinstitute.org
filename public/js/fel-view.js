(function () {
  const graph = new FelGraph({});
  const sha = document.getElementById("worldSha");
  const ok = document.getElementById("worldOk");
  const origin = document.getElementById("worldOrigin");
  const diag = document.getElementById("diag");
  const source = document.getElementById("felSourceView");

  function showDiag(payload) {
    if (!diag) return;
    const rows = ((payload.world && payload.world.diagnostics) || payload.diagnostics || []);
    const err = payload.error ? [payload.error] : [];
    const lines = err.concat(
      rows.map((row) => (row.severity || "note") + " [" + (row.code || "") + "] " + (row.message || "")),
    );
    diag.textContent = lines.join("\n") || (payload.ok ? "compiled" : "");
  }

  function apply(payload) {
    graph.apply(payload);
    const world = payload.world || {};
    if (sha) sha.textContent = "sha " + (world.content_sha256 || "").slice(0, 12);
    if (ok) {
      ok.textContent = world.ok ? "ok" : "unmet";
      ok.classList.toggle("on", !!world.ok);
      ok.classList.toggle("no", !world.ok);
    }
    if (origin) {
      origin.textContent =
        payload.origin === "kv"
          ? "published"
          : payload.origin === "seed"
            ? "seed"
            : payload.origin || "—";
    }
    if (source) source.textContent = world.source || "";
    showDiag(payload);
  }

  fetch("/api/fel", { headers: { Accept: "application/json" } })
    .then((res) => res.json())
    .then(apply)
    .catch(() => {
      if (diag) diag.textContent = "Could not load the world model.";
    });
})();
