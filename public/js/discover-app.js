(function () {
  var D = window.FranklinDiscover;
  if (!D) return;

  var text = "";
  var loadedDs = null;
  var testDs = null;
  var pendingAudio = null;
  var pendingTestAudio = null;
  var trained = null;
  var lastResult = null;
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function num(v, d) {
    if (v == null || !isFinite(Number(v))) return "—";
    var n = Number(v);
    if (Math.abs(n) !== 0 && (Math.abs(n) >= 1e4 || Math.abs(n) < 1e-3)) return n.toExponential(2);
    return n.toFixed(d == null ? 3 : d);
  }

  function pill(ok, yes, no) {
    return '<span class="pill ' + (ok ? "pass" : "fail") + '">' + esc(ok ? (yes || "pass") : (no || "fail")) + "</span>";
  }

  function setMeta(msg) {
    $("fileMeta").textContent = msg;
  }

  function previewCsv(src) {
    var lines = String(src).split(/\r?\n/).filter(function (ln) { return ln.trim(); }).slice(0, 8);
    $("preview").textContent = lines.join("\n");
  }

  function allNames(ds) {
    return Object.keys(Object.assign({}, ds.obs, ds.controls || {}));
  }

  function renderRoles(ds) {
    var box = $("roles");
    if (!ds || ds.kind === "pde") {
      box.innerHTML = "";
      return;
    }
    var names = allNames(ds);
    if (!names.length) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = "<p class='note'>Mark each column. Drive columns force the model; state columns are predicted.</p>" +
      names.map(function (n) {
        var role = (ds.controls && ds.controls[n]) ? "control" : "state";
        return "<label class='role'>" + esc(n) +
          "<select data-col=\"" + esc(n) + "\">" +
          "<option value='state'" + (role === "state" ? " selected" : "") + ">state / response</option>" +
          "<option value='control'" + (role === "control" ? " selected" : "") + ">drive / input</option>" +
          "<option value='ignore'>ignore</option></select></label>";
      }).join("");
    box.querySelectorAll("select[data-col]").forEach(function (sel) {
      sel.addEventListener("change", applyRoleSelects);
    });
  }

  function applyRoleSelects() {
    if (!loadedDs) return;
    var sels = $("roles").querySelectorAll("select[data-col]");
    if (!sels.length) return;
    var roles = {};
    $("roles").querySelectorAll("select[data-col]").forEach(function (sel) {
      roles[sel.getAttribute("data-col")] = sel.value;
    });
    try {
      loadedDs = D.withRoles(loadedDs, roles);
    } catch (err) {
      renderResult(null, err.message || String(err));
    }
  }

  function setTestEnabled() {
    $("testOos").disabled = !trained;
  }

  function attachPendingAudio() {
    if (!pendingAudio || !loadedDs || loadedDs.kind === "pde") return;
    try {
      var env = D.envelopeFromSamples(pendingAudio.samples, pendingAudio.sr, loadedDs.t);
      loadedDs = D.attachControl(loadedDs, "envelope", env);
      setMeta((pendingAudio.name || "audio") + " · RMS envelope aligned to cortical time in this browser");
      renderRoles(loadedDs);
    } catch (err) {
      renderResult(null, err.message || String(err));
    }
  }

  function loadText(src, label, ds) {
    text = src;
    $("paste").value = src;
    previewCsv(src);
    if (ds) {
      loadedDs = ds;
    } else {
      try { loadedDs = D.parseCsv(src); } catch (e) { loadedDs = null; }
    }
    attachPendingAudio();
    renderRoles(loadedDs);
    trained = null;
    lastResult = null;
    setTestEnabled();
    var extra = "";
    if (loadedDs && loadedDs.controlNames && loadedDs.controlNames().length) {
      extra = " · stimulus: " + loadedDs.controlNames().join(", ");
    } else if (loadedDs) {
      extra = " · no stimulus column yet";
    }
    setMeta((label || (src.split(/\r?\n/).length - 1) + " rows in this browser") + extra);
  }

  function loadTest(src, label, ds) {
    try {
      testDs = ds || D.parseCsv(src);
    } catch (err) {
      testDs = null;
      $("testMeta").textContent = err.message || String(err);
      return;
    }
    if (pendingTestAudio && testDs && testDs.kind !== "pde") {
      try {
        var env = D.envelopeFromSamples(pendingTestAudio.samples, pendingTestAudio.sr, testDs.t);
        testDs = D.attachControl(testDs, "envelope", env);
      } catch (err) {
        $("testMeta").textContent = err.message || String(err);
      }
    }
    var n = testDs.n;
    var stim = testDs.controlNames && testDs.controlNames().length ? " · stimulus: " + testDs.controlNames().join(", ") : "";
    $("testMeta").textContent = (label || "test CSV") + " · " + n + " rows · frozen equations will be scored here" + stim;
  }

  function seriesForPlot(ds, name, start) {
    var s = ds.obs[name];
    if (ds.kind === "pde") {
      return s.slice(start).map(function (row) {
        var acc = 0;
        for (var i = 0; i < row.length; i++) acc += row[i];
        return acc / row.length;
      });
    }
    return s.slice(start);
  }

  function drawLines(canvas, seriesList, colors) {
    var ctx = canvas.getContext("2d");
    var w = canvas.width;
    var h = canvas.height;
    ctx.fillStyle = "#14161a";
    ctx.fillRect(0, 0, w, h);
    var n = 0;
    var lo = Infinity, hi = -Infinity, i, s, v;
    seriesList.forEach(function (series) {
      if (!series || series.length < 2) return;
      n = Math.max(n, series.length);
      for (i = 0; i < series.length; i++) {
        v = series[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    });
    if (n < 2 || !(hi > lo)) return;
    function x(i) { return 8 + (i / (n - 1)) * (w - 16); }
    function y(v) { return h - 10 - ((v - lo) / (hi - lo)) * (h - 20); }
    seriesList.forEach(function (series, si) {
      if (!series) return;
      ctx.beginPath();
      ctx.strokeStyle = colors[si] || "#3b82f6";
      ctx.lineWidth = 1.6;
      for (i = 0; i < series.length; i++) {
        if (i === 0) ctx.moveTo(x(i), y(series[i]));
        else ctx.lineTo(x(i), y(series[i]));
      }
      ctx.stroke();
    });
  }

  function drawSpark(result) {
    var canvas = $("spark");
    if (!result || !result.best || !result.ds) {
      drawLines(canvas, [], []);
      return;
    }
    var ds = result.ds;
    var start = result.start || 0;
    var name = ds.states()[0];
    var truth = seriesForPlot(ds, name, start);
    var pred = result.best.rollout[name] || [];
    if (ds.kind === "pde") {
      pred = pred.map(function (row) {
        var acc = 0;
        for (var i = 0; i < row.length; i++) acc += row[i];
        return acc / row.length;
      });
    }
    drawLines(canvas, [truth, pred], ["#9aa3b2", "#3b82f6"]);
  }

  function drawKernel(result) {
    var canvas = $("kernel");
    var ctx = canvas.getContext("2d");
    var w = canvas.width;
    var h = canvas.height;
    ctx.fillStyle = "#14161a";
    ctx.fillRect(0, 0, w, h);
    var k = result && result.best && result.best.kernel;
    if (!k || !k.h || k.h.length < 2) return;
    var hts = k.h;
    var lo = 0, hi = 0, i;
    for (i = 0; i < hts.length; i++) {
      if (hts[i] < lo) lo = hts[i];
      if (hts[i] > hi) hi = hts[i];
    }
    if (hi === lo) { hi = lo + 1; }
    var pad = Math.max(Math.abs(lo), Math.abs(hi)) * 0.08;
    lo -= pad; hi += pad;
    function x(i) { return 18 + (i / (hts.length - 1)) * (w - 36); }
    function y(v) { return h - 16 - ((v - lo) / (hi - lo)) * (h - 28); }
    var y0 = y(0);
    ctx.strokeStyle = "#3a414d";
    ctx.beginPath();
    ctx.moveTo(8, y0);
    ctx.lineTo(w - 8, y0);
    ctx.stroke();
    ctx.strokeStyle = "#3b82f6";
    ctx.fillStyle = "#3b82f6";
    for (i = 0; i < hts.length; i++) {
      ctx.beginPath();
      ctx.moveTo(x(i), y0);
      ctx.lineTo(x(i), y(hts[i]));
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x(i), y(hts[i]), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#6b7382";
    ctx.font = "11px ui-monospace, monospace";
    ctx.fillText((k.name || "stim") + " · peak " + Math.round((k.peak_lag_s || 0) * 1000) + " ms", 18, 16);
  }

  function renderResult(result, error) {
    var stats = $("stats");
    var eqs = $("eqs");
    var terms = $("terms");
    var alts = $("alts");
    if (error) {
      stats.innerHTML = "";
      eqs.innerHTML = '<span class="warn-line">' + esc(error) + "</span>";
      terms.innerHTML = "";
      alts.innerHTML = "";
      $("resultNote").textContent = "The engine stayed in this browser. Nothing was uploaded.";
      drawLines($("spark"), [], []);
      drawLines($("kernel"), [], []);
      return;
    }
    var best = result.best || {};
    var metrics = best.metrics || {};
    var peakMs = metrics.peak_lag_s != null ? Math.round(metrics.peak_lag_s * 1000) + " ms" : "—";
    var trainR2 = metrics.train_r2;
    var testR2 = metrics.r2;
    var testLabel = result.phase === "test" ? "test R² (frozen)" : "held-out R²";
    stats.innerHTML = [
      '<div class="stat"><div class="k">status</div><div class="v">' + esc(best.status || "—") + "</div></div>",
      '<div class="stat"><div class="k">train R²</div><div class="v">' + num(trainR2, 3) + "</div></div>",
      '<div class="stat"><div class="k">' + testLabel + '</div><div class="v">' + num(testR2, 3) + "</div></div>",
      '<div class="stat"><div class="k">OOS RMSE</div><div class="v">' + num(metrics.future_rmse, 4) + "</div></div>",
      '<div class="stat"><div class="k">peak lag</div><div class="v">' + esc(peakMs) + "</div></div>",
      '<div class="stat"><div class="k">physical validation</div><div class="v">' + pill(false, "", "false") + "</div></div>",
    ].join("");
    if ($("sparkLabel")) {
      $("sparkLabel").textContent = result.phase === "test"
        ? "Test file · grey truth, blue frozen prediction"
        : "Held-out slice of the train file · grey truth, blue prediction";
    }
    var lines = (best.equations || []).map(function (eq) { return eq.latex; });
    eqs.innerHTML = lines.length ? lines.map(esc).join("<br>") : '<span class="empty">no terms survived</span>';
    var rows = [];
    (best.equations || []).forEach(function (eq) {
      Object.keys(eq.terms || {}).forEach(function (term) {
        rows.push({ state: eq.state, term: term, coef: eq.terms[term] });
      });
    });
    rows.sort(function (a, b) { return Math.abs(b.coef) - Math.abs(a.coef); });
    terms.innerHTML = "<tr><th>state</th><th>term</th><th>coefficient</th></tr>" + rows.slice(0, 24).map(function (r) {
      return "<tr><td class='mono'>" + esc(r.state) + "</td><td class='mono'>" + esc(r.term) + "</td><td class='num'>" + num(r.coef, 4) + "</td></tr>";
    }).join("");
    var others = (result.candidates || []).slice(1, 4);
    alts.innerHTML = others.length
      ? "<p class='note'>Alternatives (same data, different structure)</p>" + others.map(function (m) {
        return "<p class='empty'>" + esc((m.equations || []).map(function (eq) { return eq.latex; }).join("  ·  ")) +
          " · posterior " + num(m.posterior, 3) + "</p>";
      }).join("")
      : "";
    $("resultNote").textContent = (result.notes || []).join(" ");
    drawSpark(result);
    drawKernel(result);
  }

  function trainFrac() {
    var v = Number($("trainFrac").value);
    if (!isFinite(v)) return 0.7;
    return Math.max(0.5, Math.min(0.9, v));
  }

  function currentRoles() {
    var roles = {};
    $("roles").querySelectorAll("select[data-col]").forEach(function (sel) {
      roles[sel.getAttribute("data-col")] = sel.value;
    });
    return roles;
  }

  function runEngine() {
    var btn = $("run");
    applyRoleSelects();
    var src = $("paste").value || text;
    if (!loadedDs && !src.trim()) {
      renderResult(null, "Load a training CSV first.");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Training…";
    setTimeout(function () {
      try {
        var ds = loadedDs || D.parseCsv(src);
        if ((!ds.controlNames || !ds.controlNames().length) && $("backend").value === "strf") {
          renderResult(null, "FIR kernel mode needs a drive column: mark a column as drive, or drop the WAV after the CSV.");
          btn.disabled = false;
          btn.textContent = "Train equations";
          return;
        }
        var result = D.discover(ds, { backend: $("backend").value, trainFrac: trainFrac() });
        trained = result;
        lastResult = result;
        setTestEnabled();
        renderResult(result);
      } catch (err) {
        trained = null;
        lastResult = null;
        setTestEnabled();
        renderResult(null, err.message || String(err));
      }
      btn.disabled = false;
      btn.textContent = "Train equations";
    }, 20);
  }

  function runTest() {
    var btn = $("testOos");
    if (!trained || !trained.model) {
      renderResult(null, "Train equations first.");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Testing…";
    setTimeout(function () {
      try {
        var ds = testDs;
        if (!ds) {
          lastResult = trained;
          renderResult(trained);
          btn.disabled = false;
          btn.textContent = "Test out of sample";
          setTestEnabled();
          return;
        }
        var roles = currentRoles();
        if (Object.keys(roles).length) {
          try { ds = D.withRoles(ds, roles); } catch (e) { /* keep parsed roles */ }
        }
        var result = D.evaluate(trained.model, ds, { scale: trained.scale });
        if (trained.best && trained.best.metrics) {
          result.best.metrics.train_r2 = trained.best.metrics.train_r2;
          result.best.metrics.train_rmse = trained.best.metrics.train_rmse;
        }
        lastResult = result;
        renderResult(result);
      } catch (err) {
        renderResult(null, err.message || String(err));
      }
      btn.disabled = false;
      btn.textContent = "Test out of sample";
      setTestEnabled();
    }, 20);
  }

  function bindDrop(el, input, onFile) {
    el.addEventListener("click", function () { input.click(); });
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
    });
    ["dragenter", "dragover"].forEach(function (ev) {
      el.addEventListener(ev, function (e) { e.preventDefault(); el.classList.add("on"); });
    });
    el.addEventListener("dragleave", function () { el.classList.remove("on"); });
    el.addEventListener("drop", function (e) {
      e.preventDefault();
      el.classList.remove("on");
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onFile(f);
    });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) onFile(input.files[0]);
    });
  }

  function readCsvFile(f) {
    if (f.size > 6e6) {
      renderResult(null, "File is too large for in-browser discovery.");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      loadText(String(reader.result || ""), f.name + " · kept in this browser");
    };
    reader.readAsText(f);
  }

  function readTestCsv(f) {
    if (f.size > 6e6) {
      renderResult(null, "Test file is too large for in-browser scoring.");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      loadTest(String(reader.result || ""), f.name + " · kept in this browser");
    };
    reader.readAsText(f);
  }

  function decodeAudio(f, which) {
    if (f.size > 2e7) {
      renderResult(null, "Audio is too large for in-browser envelope extraction.");
      return;
    }
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      renderResult(null, "This browser cannot decode audio here.");
      return;
    }
    var ctx = new Ctx();
    f.arrayBuffer().then(function (buf) { return ctx.decodeAudioData(buf); }).then(function (audio) {
      var ch = audio.getChannelData(0);
      var samples = new Array(ch.length);
      var i;
      for (i = 0; i < ch.length; i++) samples[i] = ch[i];
      var packed = { samples: samples, sr: audio.sampleRate, name: f.name };
      if (which === "test") {
        pendingTestAudio = packed;
        if (testDs) loadTest(null, f.name + " · RMS envelope on test timestamps", testDs);
        else $("testMeta").textContent = f.name + " · envelope waiting for test timestamps";
        return;
      }
      pendingAudio = packed;
      if (!loadedDs) {
        setMeta(f.name + " · envelope waiting for response timestamps");
        return;
      }
      attachPendingAudio();
    }).catch(function (err) {
      renderResult(null, "Could not decode audio: " + (err.message || err));
    });
  }

  document.querySelectorAll("[data-sample]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var name = btn.getAttribute("data-sample");
      var ds = D.plants[name](0);
      var label = ds.meta && ds.meta.domain === "driven"
        ? "sample · " + name + " (synthetic driven plant)"
        : "sample · " + name + " (synthetic Euler plant)";
      loadText(D.datasetToCsv(ds), label, ds);
      if (btn.getAttribute("data-oos")) {
        var test = D.plants[name](1);
        loadTest(D.datasetToCsv(test), "sample · " + name + " seed 1 (out of sample)", test);
      } else {
        testDs = null;
        $("testMeta").textContent = "No separate test file. Train will score the held-out slice of the training CSV.";
      }
    });
  });

  $("paste").addEventListener("input", function () {
    text = $("paste").value;
    previewCsv(text);
    try { loadedDs = text.trim() ? D.parseCsv(text) : null; } catch (e) { loadedDs = null; }
    trained = null;
    setTestEnabled();
    renderRoles(loadedDs);
    var n = text.split(/\r?\n/).filter(function (ln) { return ln.trim(); }).length;
    setMeta(n > 1 ? (n - 1) + " rows in this browser" : "No file loaded.");
  });

  $("run").addEventListener("click", runEngine);
  $("testOos").addEventListener("click", runTest);

  function showPanel(id) {
    $("panelEngine").hidden = id !== "engine";
    $("panelBench").hidden = id !== "bench";
    $("tabEngine").classList.toggle("on", id === "engine");
    $("tabBench").classList.toggle("on", id === "bench");
  }
  $("tabEngine").addEventListener("click", function () { showPanel("engine"); });
  $("tabBench").addEventListener("click", function () { showPanel("bench"); });

  function renderBench(rows) {
    $("benchTable").innerHTML = "<tr><th>case</th><th>result</th><th>status</th><th>R²</th><th>RMSE</th><th>equation</th></tr>" +
      rows.map(function (r) {
        var eq = (r.equations || []).map(function (e) { return e.latex; }).join("  ·  ");
        var ok = r.passed != null ? r.passed : r.recovered;
        return "<tr><td class='mono'>" + esc(r.name) + "</td><td>" + pill(!!ok) + "</td><td class='mono'>" +
          esc(r.status || "") + "</td><td class='num'>" + num(r.r2, 3) + "</td><td class='num'>" +
          num(r.future_rmse, 4) + "</td><td class='mono'>" + esc(eq) + "</td></tr>";
      }).join("");
  }

  function runNamed(btn, label, work) {
    btn.disabled = true;
    btn.textContent = "Running…";
    $("benchStats").innerHTML = "";
    setTimeout(function () {
      work();
      btn.disabled = false;
      btn.textContent = label;
    }, 20);
  }

  $("runSuite").addEventListener("click", function () {
    var btn = $("runSuite");
    var names = D.v01.slice();
    var rows = [];
    btn.disabled = true;
    btn.textContent = "Running…";
    function next() {
      if (!names.length) {
        var passed = rows.every(function (r) { return r.passed; });
        $("benchStats").innerHTML =
          '<div class="stat"><div class="k">v0.1 gate</div><div class="v">' + pill(passed) + "</div></div>" +
          '<div class="stat"><div class="k">physical validation</div><div class="v">' + pill(false, "", "false") + "</div></div>";
        renderBench(rows);
        btn.disabled = false;
        btn.textContent = "Run v0.1 physics suite";
        return;
      }
      var name = names.shift();
      var r = D.runBenchmark(name);
      rows.push({
        name: r.benchmark,
        passed: !!r.passed,
        status: r.best && r.best.status,
        r2: r.best && r.best.metrics && r.best.metrics.r2,
        future_rmse: r.best && r.best.metrics && r.best.metrics.future_rmse,
        equations: r.best && r.best.equations,
      });
      btn.textContent = "Running " + name + "…";
      setTimeout(next, 0);
    }
    setTimeout(next, 20);
  });

  $("runDriven").addEventListener("click", function () {
    var btn = $("runDriven");
    runNamed(btn, "Run driven-filter gate", function () {
      var suite = D.runDrivenSuite();
      $("benchStats").innerHTML =
        '<div class="stat"><div class="k">driven gate</div><div class="v">' + pill(suite.passed) + "</div></div>" +
        '<div class="stat"><div class="k">physical validation</div><div class="v">' + pill(false, "", "false") + "</div></div>";
      renderBench(suite.benchmarks);
    });
  });

  $("runRobust").addEventListener("click", function () {
    var btn = $("runRobust");
    runNamed(btn, "Run robustness sweep", function () {
      var rob = D.runRobustness();
      $("benchStats").innerHTML =
        '<div class="stat"><div class="k">clean oscillator</div><div class="v">' + pill(rob.passed) + "</div></div>" +
        '<div class="stat"><div class="k">noise / gaps</div><div class="v">reported, not required</div></div>';
      renderBench(rob.rows);
    });
  });

  bindDrop($("drop"), $("file"), readCsvFile);
  bindDrop($("dropAudio"), $("audio"), function (f) { decodeAudio(f, "train"); });
  bindDrop($("dropTest"), $("fileTest"), readTestCsv);
  bindDrop($("dropTestAudio"), $("audioTest"), function (f) { decodeAudio(f, "test"); });
  setTestEnabled();
})();
