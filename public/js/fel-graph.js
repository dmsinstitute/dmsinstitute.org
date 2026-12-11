/**
 * Poincaré-disk graph + concept inspector. No CDN.
 */
(function (global) {
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function kindClass(kind) {
    if (kind === "primitive") return "node-prim";
    if (kind === "axiom") return "node-axiom";
    if (kind === "theorem") return "node-theorem";
    if (kind === "observation") return "node-observation";
    return "node-definition";
  }

  function leanLabel(status) {
    if (status === "missing_toolchain") return "Stub only — Lean is not on this site";
    if (status === "emitted") return "Stub emitted";
    if (status === "checked") return "Checked";
    return status || "—";
  }

  function FelGraph(opts) {
    opts = opts || {};
    this.svg = document.getElementById(opts.svgId || "disk");
    this.meta = document.getElementById(opts.metaId || "layoutMeta");
    this.empty = document.getElementById(opts.emptyId || "inspectEmpty");
    this.box = document.getElementById(opts.inspectId || "inspect");
    this.tip = document.getElementById(opts.tipId || "felTip");
    this.picker = document.getElementById(opts.pickerId || "conceptPicker");
    this.snap = null;
    this.selected = null;
    this.hover = null;
    this.showAllLabels = false;
    this.vb = { x: -1.18, y: -1.18, w: 2.36, h: 2.36 };
    this._bound = false;
    this._bind();
  }

  FelGraph.prototype._bind = function () {
    if (this._bound || !this.svg) return;
    this._bound = true;
    const self = this;
    this.svg.addEventListener("wheel", function (event) {
      event.preventDefault();
      self._zoomAt(event, event.deltaY > 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    this.svg.addEventListener("pointerdown", function (event) {
      if (event.button !== 0) return;
      if (event.target && event.target.getAttribute && event.target.getAttribute("data-id")) return;
      self._drag = {
        x: event.clientX,
        y: event.clientY,
        vb: { x: self.vb.x, y: self.vb.y, w: self.vb.w, h: self.vb.h },
      };
      self.svg.setPointerCapture(event.pointerId);
    });
    this.svg.addEventListener("pointermove", function (event) {
      if (!self._drag) return;
      const rect = self.svg.getBoundingClientRect();
      const dx = (event.clientX - self._drag.x) / rect.width * self._drag.vb.w;
      const dy = (event.clientY - self._drag.y) / rect.height * self._drag.vb.h;
      self.vb.x = self._drag.vb.x - dx;
      self.vb.y = self._drag.vb.y - dy;
      self._applyView();
    });
    const endDrag = function () { self._drag = null; };
    this.svg.addEventListener("pointerup", endDrag);
    this.svg.addEventListener("pointercancel", endDrag);
    const zin = document.getElementById("btnZoomIn");
    const zout = document.getElementById("btnZoomOut");
    const zreset = document.getElementById("btnZoomReset");
    const labels = document.getElementById("btnLabels");
    if (zin) zin.addEventListener("click", function () { self._zoom(1 / 1.25); });
    if (zout) zout.addEventListener("click", function () { self._zoom(1.25); });
    if (zreset) zreset.addEventListener("click", function () { self._resetView(); });
    if (labels) {
      labels.addEventListener("click", function () {
        self.showAllLabels = !self.showAllLabels;
        labels.classList.toggle("on", self.showAllLabels);
        labels.setAttribute("aria-pressed", self.showAllLabels ? "true" : "false");
        self.draw();
      });
    }
  };

  FelGraph.prototype._applyView = function () {
    if (!this.svg) return;
    this.svg.setAttribute(
      "viewBox",
      this.vb.x + " " + this.vb.y + " " + this.vb.w + " " + this.vb.h,
    );
  };

  FelGraph.prototype._resetView = function () {
    this.vb = { x: -1.18, y: -1.18, w: 2.36, h: 2.36 };
    this._applyView();
  };

  FelGraph.prototype._zoom = function (factor) {
    const cx = this.vb.x + this.vb.w / 2;
    const cy = this.vb.y + this.vb.h / 2;
    const w = Math.min(3.2, Math.max(0.45, this.vb.w * factor));
    const h = Math.min(3.2, Math.max(0.45, this.vb.h * factor));
    this.vb = { x: cx - w / 2, y: cy - h / 2, w: w, h: h };
    this._applyView();
  };

  FelGraph.prototype._zoomAt = function (event, factor) {
    const rect = this.svg.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    const ax = this.vb.x + px * this.vb.w;
    const ay = this.vb.y + py * this.vb.h;
    const w = Math.min(3.2, Math.max(0.45, this.vb.w * factor));
    const h = Math.min(3.2, Math.max(0.45, this.vb.h * factor));
    this.vb = { x: ax - px * w, y: ay - py * h, w: w, h: h };
    this._applyView();
  };

  FelGraph.prototype.relatedSet = function (id) {
    const related = {};
    if (!id) return related;
    related[id] = true;
    const concept = this.conceptById(id);
    (concept && concept.dependencies ? concept.dependencies : []).forEach(function (dep) {
      related[dep] = true;
    });
    this.dependents(id).forEach(function (dep) {
      related[dep] = true;
    });
    return related;
  };

  FelGraph.prototype.draw = function () {
    const svg = this.svg;
    if (!svg) return;
    const layout = this.snap && this.snap.layout;
    if (!layout) {
      svg.innerHTML = "";
      return;
    }
    const nodes = layout.nodes || {};
    const tree = layout.tree_edges || [];
    const extra = layout.extra_edges || [];
    const related = this.relatedSet(this.selected);
    const focus = this.hover || this.selected;
    const parts = [
      '<circle class="disk-bound" cx="0" cy="0" r="1"/>',
      '<circle class="disk-origin" cx="0" cy="0" r="0.012"/>',
    ];
    const line = (edge, cls) => {
      const a = nodes[edge.parent];
      const b = nodes[edge.child];
      if (!a || !b) return "";
      const hot = related[edge.parent] && related[edge.child];
      const dim = this.selected && !hot ? " dim" : "";
      return (
        '<line class="' + cls + dim + '" x1="' + a.x + '" y1="' + a.y +
        '" x2="' + b.x + '" y2="' + b.y + '"/>'
      );
    };
    extra.forEach((edge) => parts.push(line(edge, "edge-extra")));
    tree.forEach((edge) => parts.push(line(edge, "edge")));
    const rows = Object.values(nodes);
    rows.forEach((node) => {
      const r = node.kind === "primitive" || node.kind === "axiom" ? 0.048 : 0.038;
      const review = node.review_flag ? " node-review" : "";
      const sel = node.id === this.selected ? " is-selected" : "";
      const dim = this.selected && !related[node.id] ? " dim" : "";
      parts.push(
        '<circle class="hit" data-id="' + esc(node.id) + '" cx="' + node.x +
        '" cy="' + node.y + '" r="0.09"/>',
      );
      parts.push(
        '<circle class="' + kindClass(node.kind) + review + sel + dim +
        '" data-id="' + esc(node.id) + '" cx="' + node.x + '" cy="' + node.y +
        '" r="' + r + '"/>',
      );
    });
    rows.forEach((node) => {
      const show =
        this.showAllLabels ||
        node.id === this.selected ||
        (this.selected && related[node.id]);
      if (!show) return;
      const dist = Math.hypot(node.x, node.y) || 0.001;
      const outward = node.x >= -0.02 ? 1 : -1;
      const lx = node.x + outward * (0.062 + (node.kind === "primitive" ? 0.01 : 0));
      const ly = node.y - 0.012 + (node.y / dist) * 0.02;
      const anchor = outward > 0 ? "start" : "end";
      const hot = node.id === focus ? " is-hot" : "";
      parts.push(
        '<text class="label' + hot + '" text-anchor="' + anchor + '" x="' + lx +
        '" y="' + ly + '">' + esc(node.name) + "</text>",
      );
    });
    svg.innerHTML = parts.join("");
    this._applyView();
    const self = this;
    svg.querySelectorAll("[data-id]").forEach((el) => {
      const id = el.getAttribute("data-id");
      el.addEventListener("click", function (event) {
        event.stopPropagation();
        self.select(id);
        if (typeof self.onSelect === "function") self.onSelect(id);
      });
      el.addEventListener("pointerenter", function () { self._tip(id, true); });
      el.addEventListener("pointerleave", function () { self._tip(id, false); });
    });
    if (this.meta) {
      const n = Object.keys(nodes).length;
      this.meta.textContent =
        n + " concepts · inner ring primitives · scroll to zoom · drag to pan";
    }
    this._fillPicker();
  };

  FelGraph.prototype._tip = function (id, on) {
    this.hover = on ? id : null;
    if (!this.tip) return;
    const concept = this.conceptById(id);
    if (on && concept) {
      this.tip.hidden = false;
      this.tip.innerHTML =
        "<strong>" + esc(concept.name) + "</strong>" +
        '<span class="kind-pill ' + kindClass(concept.kind) + '">' +
        esc(concept.kind) + "</span>" +
        "<p>" + esc(concept.fel_definition || "") + "</p>";
    } else {
      this.tip.hidden = true;
    }
  };

  FelGraph.prototype._fillPicker = function () {
    if (!this.picker) return;
    const rows = ((this.snap && this.snap.world && this.snap.world.concepts) || [])
      .slice()
      .sort(function (a, b) {
        const rank = function (kind) {
          return kind === "primitive" || kind === "axiom" ? 0 : 1;
        };
        return rank(a.kind) - rank(b.kind) || String(a.name).localeCompare(String(b.name));
      });
    const self = this;
    this.picker.innerHTML = rows.map(function (row) {
      const on = row.id === self.selected ? " on" : "";
      return (
        '<button type="button" class="concept-chip ' + kindClass(row.kind) + on +
        '" data-jump="' + esc(row.id) + '">' + esc(row.name) + "</button>"
      );
    }).join("");
    this.picker.querySelectorAll("[data-jump]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-jump");
        self.select(id);
        if (typeof self.onSelect === "function") self.onSelect(id);
      });
    });
  };

  FelGraph.prototype.conceptById = function (id) {
    const rows = (this.snap && this.snap.world && this.snap.world.concepts) || [];
    return rows.find((row) => row.id === id) || null;
  };

  FelGraph.prototype.dependents = function (id) {
    const rows = (this.snap && this.snap.world && this.snap.world.concepts) || [];
    const kids = {};
    rows.forEach((row) => {
      (row.dependencies || []).forEach((dep) => {
        (kids[dep] = kids[dep] || []).push(row.id);
      });
    });
    const seen = [];
    const stack = (kids[id] || []).slice();
    while (stack.length) {
      const current = stack.pop();
      if (seen.indexOf(current) >= 0) continue;
      seen.push(current);
      (kids[current] || []).forEach((next) => stack.push(next));
    }
    return seen;
  };

  FelGraph.prototype._chips = function (ids, empty) {
    const self = this;
    if (!ids || !ids.length) return '<span class="muted">' + esc(empty) + "</span>";
    return ids.map(function (id) {
      const row = self.conceptById(id);
      const label = row ? row.name : id;
      return (
        '<button type="button" class="jump" data-jump="' + esc(id) + '">' +
        esc(label) + "</button>"
      );
    }).join(" ");
  };

  FelGraph.prototype.select = function (id) {
    this.selected = id;
    const concept = this.conceptById(id);
    this.draw();
    if (!this.empty || !this.box) return;
    if (!concept) {
      this.empty.hidden = false;
      this.box.hidden = true;
      return;
    }
    this.empty.hidden = true;
    this.box.hidden = false;
    const down = this.dependents(id);
    const flag = concept.review_flag
      ? '<p class="fel-flag">Needs review: ' +
        esc(concept.review_reason || "an upstream concept changed") + "</p>"
      : "";
    const unresolved = (concept.unresolved || []).length
      ? '<p class="fel-flag">Unresolved: ' + esc(concept.unresolved.join(", ")) + "</p>"
      : "";
    const constraints = (concept.constraints || []).length
      ? "<p class='inspect-k'>Constraints</p><p>" +
        esc(concept.constraints.join("; ")) + "</p>"
      : "";
    this.box.innerHTML =
      flag + unresolved +
      '<div class="inspect-head">' +
      "<h3>" + esc(concept.name) + "</h3>" +
      '<span class="kind-pill ' + kindClass(concept.kind) + '">' +
      esc(concept.kind) + "</span></div>" +
      '<p class="inspect-def">' + esc(concept.fel_definition) + "</p>" +
      '<div class="chip-row"><span>Depends on</span><div>' +
      this._chips(concept.dependencies, "none — a root") +
      "</div></div>" +
      '<div class="chip-row"><span>Used by</span><div>' +
      this._chips(down, "nothing yet") +
      "</div></div>" +
      constraints +
      '<p class="inspect-meta">Revision ' + esc(concept.revision) +
      " · " + esc((concept.content_sha256 || "").slice(0, 12)) +
      " · " + esc(leanLabel(concept.lean_status)) + "</p>" +
      "<details><summary>Formal parse</summary><pre>" +
      esc(JSON.stringify(concept.formal_expression, null, 2)) +
      "</pre></details>" +
      "<details><summary>Lean stub</summary><pre>" +
      esc(concept.lean_representation || "—") +
      "</pre></details>";
    const self = this;
    this.box.querySelectorAll("[data-jump]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-jump");
        self.select(id);
        if (typeof self.onSelect === "function") self.onSelect(id);
      });
    });
  };

  FelGraph.prototype.apply = function (payload) {
    this.snap = payload;
    const world = (payload && payload.world) || {};
    if (!this.selected && world.concepts && world.concepts.length) {
      this.selected = "communication";
    }
    this.draw();
    if (this.selected) this.select(this.selected);
    return payload;
  };

  global.FelGraph = FelGraph;
})(window);
