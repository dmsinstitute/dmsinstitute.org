/**
 * Franklin Model Discovery Engine — browser build.
 * Runs on this machine only. No upload. physical_validation is false.
 */
(function (root) {
  "use strict";

  var TIME_NAMES = {
    t: 1, time: 1, timestamp: 1, times: 1, tau: 1, dt: 1,
  };
  var CONTROL_NAMES = {
    s: 1, stim: 1, stimulus: 1, env: 1, envelope: 1, sound: 1, sound_env: 1,
    audio: 1, click: 1, am: 1, am_env: 1, drive: 1, input: 1, rms: 1, onset: 1,
    intensity: 1, spl: 1, coch: 1, i_stim: 1, current: 1,
  };
  var CONTROL_PREFIX = /^(stim_|band_|freq_|erb_|coch_|spl_|s_|env_)/i;
  var MAX_ROWS = 4000;
  var MAX_STATES = 12;
  var MAX_COUPLED = 6;
  var MAX_CHARS = 6e6;
  var LAG_TERM = /^(.+)\[t-(\d+)\]$/;

  function mulberry(seed) {
    var s = (seed >>> 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randn(r) {
    var u = Math.max(r(), 1e-12);
    var v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function zeros(n) {
    var a = new Array(n);
    for (var i = 0; i < n; i++) a[i] = 0;
    return a;
  }

  function ones(n) {
    var a = new Array(n);
    for (var i = 0; i < n; i++) a[i] = 1;
    return a;
  }

  function copy(a) {
    return a.slice();
  }

  function mean(a) {
    var s = 0;
    for (var i = 0; i < a.length; i++) s += a[i];
    return a.length ? s / a.length : 0;
  }

  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : 0.5 * (b[m - 1] + b[m]);
  }

  function rmse(a, b) {
    var n = Math.min(a.length, b.length);
    if (!n) return Infinity;
    var s = 0;
    for (var i = 0; i < n; i++) {
      var d = a[i] - b[i];
      s += d * d;
    }
    return Math.sqrt(s / n);
  }

  function finite(x) {
    return typeof x === "number" && isFinite(x);
  }

  function solve(M, b) {
    var n = b.length;
    var A = new Array(n);
    var i, j, k, piv, tmp, d, f;
    for (i = 0; i < n; i++) {
      A[i] = M[i].slice();
      A[i].push(b[i]);
    }
    for (k = 0; k < n; k++) {
      piv = k;
      for (i = k + 1; i < n; i++) {
        if (Math.abs(A[i][k]) > Math.abs(A[piv][k])) piv = i;
      }
      tmp = A[k];
      A[k] = A[piv];
      A[piv] = tmp;
      d = A[k][k];
      if (Math.abs(d) < 1e-14) continue;
      for (j = k; j <= n; j++) A[k][j] /= d;
      for (i = 0; i < n; i++) {
        if (i === k) continue;
        f = A[i][k];
        if (!f) continue;
        for (j = k; j <= n; j++) A[i][j] -= f * A[k][j];
      }
    }
    var x = zeros(n);
    for (i = 0; i < n; i++) x[i] = A[i][n];
    return x;
  }

  function qrLstsq(A, y, lam) {
    var n = A.length;
    var p = A[0].length;
    var AtA = new Array(p);
    var Atb = zeros(p);
    var i, j, k;
    var ridge = lam == null ? 1e-10 : lam;
    for (j = 0; j < p; j++) AtA[j] = zeros(p);
    for (i = 0; i < n; i++) {
      for (j = 0; j < p; j++) {
        Atb[j] += A[i][j] * y[i];
        for (k = 0; k <= j; k++) AtA[j][k] += A[i][j] * A[i][k];
      }
    }
    for (j = 0; j < p; j++) {
      for (k = 0; k < j; k++) AtA[k][j] = AtA[j][k];
      AtA[j][j] += ridge;
    }
    return solve(AtA, Atb);
  }

  function residual(A, xi, y) {
    var s = 0;
    var i, j, pred;
    for (i = 0; i < A.length; i++) {
      pred = 0;
      for (j = 0; j < xi.length; j++) pred += A[i][j] * xi[j];
      s += (pred - y[i]) * (pred - y[i]);
    }
    return s;
  }

  function pickColumns(A, idx) {
    return A.map(function (row) {
      return idx.map(function (j) { return row[j]; });
    });
  }

  function forwardSelect(A, y, maxTerms) {
    var p = A[0].length;
    var remaining = [];
    var i;
    for (i = 0; i < p; i++) remaining.push(i);
    var chosen = [];
    var yss = 0;
    for (i = 0; i < y.length; i++) yss += y[i] * y[i];
    yss = yss || 1;
    var prev = Infinity;
    var t, r, trial, As, xi, err, best, bestErr;
    maxTerms = Math.min(maxTerms, p);
    for (t = 0; t < maxTerms; t++) {
      best = null;
      bestErr = Infinity;
      for (r = 0; r < remaining.length; r++) {
        trial = chosen.concat([remaining[r]]);
        As = pickColumns(A, trial);
        xi = qrLstsq(As, y);
        err = residual(As, xi, y);
        if (err < bestErr) {
          bestErr = err;
          best = remaining[r];
        }
      }
      if (best == null) break;
      if (chosen.length && !(bestErr < prev)) break;
      chosen.push(best);
      remaining = remaining.filter(function (j) { return j !== best; });
      prev = bestErr;
      if (bestErr < 1e-16 * yss) break;
    }
    return chosen;
  }

  function stlsq(A, y, threshold, iters) {
    var p = A[0].length;
    var xi = qrLstsq(A, y);
    var it, i, j, big, As, sub;
    iters = iters == null ? 12 : iters;
    for (it = 0; it < iters; it++) {
      big = [];
      for (i = 0; i < p; i++) {
        if (Math.abs(xi[i]) >= threshold) big.push(i);
      }
      if (!big.length) {
        var best = 0;
        for (i = 1; i < p; i++) {
          if (Math.abs(xi[i]) > Math.abs(xi[best])) best = i;
        }
        big = [best];
      }
      As = pickColumns(A, big);
      sub = qrLstsq(As, y);
      xi = zeros(p);
      for (j = 0; j < big.length; j++) xi[big[j]] = sub[j];
    }
    return xi;
  }

  function fitSparse(A, y, names, threshold) {
    var mask = forwardSelect(A, y, Math.min(6, names.length));
    if (!mask.length) return {};
    var As = pickColumns(A, mask);
    var xi = stlsq(As, y, threshold);
    var terms = {};
    for (var i = 0; i < mask.length; i++) {
      if (Math.abs(xi[i]) >= threshold) terms[names[mask[i]]] = xi[i];
    }
    return terms;
  }

  function combinationsWR(items, k) {
    var out = [];
    function rec(start, acc) {
      if (acc.length === k) {
        out.push(acc.slice());
        return;
      }
      for (var i = start; i < items.length; i++) {
        acc.push(items[i]);
        rec(i, acc);
        acc.pop();
      }
    }
    rec(0, []);
    return out;
  }

  function polynomialNames(states, degree) {
    var names = [];
    var deg, combo, counts, parts, s, n, i;
    for (deg = 1; deg <= degree; deg++) {
      combo = combinationsWR(states, deg);
      for (i = 0; i < combo.length; i++) {
        counts = {};
        combo[i].forEach(function (name) {
          counts[name] = (counts[name] || 0) + 1;
        });
        parts = [];
        for (s = 0; s < states.length; s++) {
          n = counts[states[s]] || 0;
          if (n === 1) parts.push(states[s]);
          else if (n > 1) parts.push(states[s] + "^" + n);
        }
        names.push(parts.join("*"));
      }
    }
    var seen = {};
    var uniq = [];
    names.forEach(function (n) {
      if (!seen[n]) {
        seen[n] = 1;
        uniq.push(n);
      }
    });
    return uniq;
  }

  function pdeNames(field) {
    var u = field || "u";
    return [u, u + "^2", u + "^3", "laplacian(" + u + ")", u + "_x", u + "*" + u + "_x", u + "*laplacian(" + u + ")"];
  }

  function powVec(vec, exp) {
    var out = ones(vec.length);
    var e, i;
    for (e = 0; e < exp; e++) {
      for (i = 0; i < vec.length; i++) out[i] *= vec[i];
    }
    return out;
  }

  function evalMonomial(obs, term, ctx) {
    var lag = LAG_TERM.exec(term);
    if (lag && ctx && ctx.ds) {
      var v = seriesAt(ctx.ds, lag[1], (ctx.t || 0) - parseInt(lag[2], 10));
      var ref = obs[Object.keys(obs)[0]];
      var n = Array.isArray(ref) ? ref.length : 1;
      return ones(n).map(function () { return v; });
    }
    if (term === "1") {
      var ref1 = obs[Object.keys(obs)[0]];
      return ones(ref1.length);
    }
    var parts = term.split("*");
    var ref0 = obs[Object.keys(obs)[0]];
    var out = ones(ref0.length);
    var p, i, name, exp, piece;
    for (p = 0; p < parts.length; p++) {
      name = parts[p];
      exp = 1;
      if (name.indexOf("^") >= 0) {
        var bits = name.split("^");
        name = bits[0];
        exp = parseInt(bits[1], 10);
      }
      if (obs[name]) {
        piece = powVec(obs[name], exp);
      } else if (ctx && ctx.ds && (ctx.ds.obs[name] || (ctx.ds.controls && ctx.ds.controls[name]))) {
        var vv = seriesAt(ctx.ds, name, ctx.t || 0);
        piece = ones(out.length).map(function () { return Math.pow(vv, exp); });
      } else {
        throw new Error("missing " + name);
      }
      for (i = 0; i < out.length; i++) out[i] *= piece[i];
    }
    return out;
  }

  function seriesAt(ds, name, t) {
    var s = ds.obs[name] || (ds.controls && ds.controls[name]);
    if (!s) throw new Error("missing " + name);
    if (t < 0) t = 0;
    if (t >= s.length) t = s.length - 1;
    return s[t];
  }

  function evalTermAt(ds, term, t) {
    var lag = LAG_TERM.exec(term);
    if (lag) return seriesAt(ds, lag[1], t - parseInt(lag[2], 10));
    if (term === "1") return 1;
    if (ds.obs[term] || (ds.controls && ds.controls[term])) return seriesAt(ds, term, t);
    var parts = term.split("*");
    var acc = 1;
    var p, name, exp;
    for (p = 0; p < parts.length; p++) {
      name = parts[p];
      exp = 1;
      if (name.indexOf("^") >= 0) {
        var bits = name.split("^");
        name = bits[0];
        exp = parseInt(bits[1], 10);
      }
      acc *= Math.pow(seriesAt(ds, name, t), exp);
    }
    return acc;
  }

  function roll(u, shift) {
    var n = u.length;
    var out = new Array(n);
    var s = ((shift % n) + n) % n;
    for (var i = 0; i < n; i++) out[i] = u[(i - s + n) % n];
    return out;
  }

  function laplacian1d(u, dx) {
    var left = roll(u, 1);
    var right = roll(u, -1);
    var out = new Array(u.length);
    var d2 = dx * dx;
    for (var i = 0; i < u.length; i++) out[i] = (left[i] + right[i] - 2 * u[i]) / d2;
    return out;
  }

  function derivX(u, dx) {
    var left = roll(u, 1);
    var right = roll(u, -1);
    var out = new Array(u.length);
    var d = 2 * dx;
    for (var i = 0; i < u.length; i++) out[i] = (right[i] - left[i]) / d;
    return out;
  }

  function flattenField(frames) {
    var out = [];
    for (var t = 0; t < frames.length; t++) {
      for (var i = 0; i < frames[t].length; i++) out.push(frames[t][i]);
    }
    return out;
  }

  function mapField(frames, fn) {
    return frames.map(fn);
  }

  function detectDelimiter(line) {
    var counts = { ",": 0, ";": 0, "\t": 0 };
    for (var i = 0; i < line.length; i++) {
      if (counts[line[i]] != null) counts[line[i]]++;
    }
    if (counts["\t"] >= counts[","] && counts["\t"] >= counts[";"] && counts["\t"] > 0) return "\t";
    if (counts[";"] > counts[","]) return ";";
    return ",";
  }

  function splitLine(line, delim) {
    if (delim !== ",") return line.split(delim);
    var out = [];
    var cur = "";
    var q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (c === '"') {
        q = !q;
        continue;
      }
      if (c === "," && !q) {
        out.push(cur);
        cur = "";
      } else cur += c;
    }
    out.push(cur);
    return out;
  }

  function parseNumber(s) {
    if (s == null) return NaN;
    s = String(s).trim().replace(/^\uFEFF/, "");
    if (!s || s === "NA" || s === "NaN" || s === "null") return NaN;
    s = s.replace(/,/g, "");
    return Number(s);
  }

  function sanitizeName(name, i) {
    var s = String(name || "").replace(/^\uFEFF/, "").trim();
    s = s.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!s) s = "x" + i;
    if (/^[0-9]/.test(s)) s = "x_" + s;
    return s;
  }

  function parseCsv(text, opts) {
    opts = opts || {};
    if (text == null) throw new Error("empty file");
    text = String(text).replace(/^\uFEFF/, "");
    if (text.length > MAX_CHARS) throw new Error("file is too large for in-browser discovery (max ~6 MB)");
    var rawLines = text.split(/\r?\n/).filter(function (ln) { return ln.trim().length; });
    if (rawLines.length < 5) throw new Error("need a header and at least four data rows");
    var delim = detectDelimiter(rawLines[0]);
    var header = splitLine(rawLines[0], delim).map(function (h, i) { return sanitizeName(h, i); });
    var timeIdx = 0;
    var hi;
    for (hi = 0; hi < header.length; hi++) {
      if (TIME_NAMES[header[hi].toLowerCase()]) {
        timeIdx = hi;
        break;
      }
    }
    var rows = [];
    var r, cells, t, ok, j, v;
    for (r = 1; r < rawLines.length; r++) {
      cells = splitLine(rawLines[r], delim);
      t = parseNumber(cells[timeIdx]);
      if (!finite(t)) continue;
      ok = true;
      var obs = {};
      for (j = 0; j < header.length; j++) {
        if (j === timeIdx) continue;
        v = parseNumber(cells[j]);
        if (!finite(v)) {
          ok = false;
          break;
        }
        obs[header[j]] = v;
      }
      if (!ok) continue;
      rows.push({ t: t, obs: obs });
    }
    if (rows.length < 4) throw new Error("need at least four numeric rows after dropping missing values");
    rows.sort(function (a, b) { return a.t - b.t; });
    var names = header.filter(function (_, i) { return i !== timeIdx; });
    if (!names.length) throw new Error("no state columns");
    var timestamps = rows.map(function (row) { return row.t; });
    var series = {};
    names.forEach(function (name) {
      series[name] = rows.map(function (row) { return row.obs[name]; });
    });
    var roles = (opts && opts.roles) || {};
    var obs = {};
    var controls = {};
    var pdeLike = maybePde(series);
    names.forEach(function (name) {
      var role = roles[name] || (pdeLike ? "state" : guessRole(name, names));
      if (role === "ignore") return;
      if (role === "control") controls[name] = series[name];
      else obs[name] = series[name];
    });
    if (!Object.keys(obs).length) {
      if (Object.keys(controls).length) {
        obs = controls;
        controls = {};
      } else {
        throw new Error("no state columns");
      }
    }
    return assemble(timestamps, obs, { source: "csv", synthetic: false, roles: roles }, controls);
  }

  function allSeries(ds) {
    return Object.assign({}, ds.obs, ds.controls || {});
  }

  function withRoles(ds, roles) {
    var all = allSeries(ds);
    var names = Object.keys(all);
    var obs = {};
    var controls = {};
    names.forEach(function (name) {
      var role = roles[name] || "state";
      if (role === "ignore") return;
      if (role === "control") controls[name] = all[name];
      else obs[name] = all[name];
    });
    if (!Object.keys(obs).length) throw new Error("mark at least one cortical / state column");
    return assemble(ds.t, obs, Object.assign({}, ds.meta, { roles: roles }), controls);
  }

  function attachControl(ds, name, series) {
    if (!series || series.length !== ds.n) {
      throw new Error("control " + name + " must match the cortical timestamps");
    }
    var controls = Object.assign({}, ds.controls || {});
    controls[sanitizeName(name, 0)] = series.slice();
    return assemble(ds.t, ds.obs, ds.meta, controls);
  }

  function envelopeFromSamples(samples, sampleRate, t) {
    if (!samples || !samples.length) throw new Error("empty audio");
    sampleRate = sampleRate || 44100;
    var win = Math.max(1, Math.round(sampleRate * 0.01));
    var env = [];
    var i, j, acc, idx;
    for (i = 0; i < t.length; i++) {
      idx = Math.round(t[i] * sampleRate);
      if (idx < 0) idx = 0;
      if (idx >= samples.length) idx = samples.length - 1;
      acc = 0;
      var a = Math.max(0, idx - win);
      var b = Math.min(samples.length, idx + win);
      for (j = a; j < b; j++) acc += samples[j] * samples[j];
      env.push(Math.sqrt(acc / Math.max(b - a, 1)));
    }
    return env;
  }

  function diffs(t) {
    var d = [];
    for (var i = 1; i < t.length; i++) d.push(t[i] - t[i - 1]);
    return d;
  }

  function lerp(x0, y0, x1, y1, x) {
    if (x1 === x0) return y0;
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }

  function interpolateSeries(t, y, tNew) {
    var out = new Array(tNew.length);
    var j = 0;
    var i;
    for (i = 0; i < tNew.length; i++) {
      var x = tNew[i];
      while (j + 1 < t.length && t[j + 1] < x) j++;
      var j2 = Math.min(j + 1, t.length - 1);
      out[i] = lerp(t[j], y[j], t[j2], y[j2], x);
    }
    return out;
  }

  function smooth3(y) {
    if (y.length < 3) return y.slice();
    var out = y.slice();
    for (var i = 1; i < y.length - 1; i++) out[i] = (y[i - 1] + y[i] + y[i + 1]) / 3;
    return out;
  }

  function downsample(ds, maxRows) {
    if (ds.n <= maxRows) return ds;
    var step = Math.ceil(ds.n / maxRows);
    var idx = [];
    var i;
    for (i = 0; i < ds.n; i += step) idx.push(i);
    if (idx[idx.length - 1] !== ds.n - 1) idx.push(ds.n - 1);
    var t = idx.map(function (k) { return ds.t[k]; });
    var obs = {};
    Object.keys(ds.obs).forEach(function (name) {
      obs[name] = idx.map(function (k) { return ds.obs[name][k]; });
    });
    return assemble(t, obs, ds.meta, copyControls(ds, idx));
  }

  function resampleUniform(ds, targetDt) {
    var dtList = diffs(ds.t).filter(function (d) { return d > 0; });
    if (dtList.length < 2 && !(targetDt > 0)) return ds;
    var dt = targetDt > 0 ? targetDt : median(dtList);
    if (!(dt > 0)) return ds;
    var span = ds.t[ds.t.length - 1] - ds.t[0];
    var n = Math.min(MAX_ROWS, Math.max(8, Math.round(span / dt) + 1));
    var tNew = [];
    var i;
    for (i = 0; i < n; i++) tNew.push(ds.t[0] + i * (span / (n - 1)));
    var obs = {};
    Object.keys(ds.obs).forEach(function (name) {
      if (ds.kind === "pde") {
        var nx = ds.obs[name][0].length;
        var cols = [];
        var c, col;
        for (c = 0; c < nx; c++) {
          col = ds.obs[name].map(function (row) { return row[c]; });
          cols.push(interpolateSeries(ds.t, col, tNew));
        }
        obs[name] = tNew.map(function (_t, ti) {
          var row = new Array(nx);
          for (c = 0; c < nx; c++) row[c] = cols[c][ti];
          return row;
        });
      } else {
        obs[name] = interpolateSeries(ds.t, ds.obs[name], tNew);
      }
    });
    var controls = {};
    Object.keys(ds.controls || {}).forEach(function (name) {
      controls[name] = interpolateSeries(ds.t, ds.controls[name], tNew);
    });
    var meta = Object.assign({}, ds.meta, { resampled: true });
    return assemble(tNew, obs, meta, controls);
  }

  function irregular(ds) {
    var d = diffs(ds.t).filter(function (x) { return x > 0; });
    if (d.length < 3) return false;
    var m = mean(d);
    if (!(m > 0)) return false;
    var v = 0;
    for (var i = 0; i < d.length; i++) v += (d[i] - m) * (d[i] - m);
    return Math.sqrt(v / d.length) / m > 0.08;
  }

  function maybePde(obs) {
    var names = Object.keys(obs);
    if (!names.length) return false;
    var looksIndex = names.every(function (n) {
      return /^u_?\d+$/.test(n) || /^x_?\d+$/.test(n) || /^col\d+$/.test(n);
    });
    return looksIndex && names.length >= 6;
  }

  function guessRole(name, allNames) {
    var key = String(name || "").toLowerCase();
    if (CONTROL_NAMES[key] || CONTROL_PREFIX.test(name)) return "control";
    if (key === "i" && allNames.some(function (n) {
      var k = n.toLowerCase();
      return k === "e" || k === "y" || k === "response";
    })) return "control";
    if (key === "u" && allNames.length > 1 && !allNames.every(function (n) { return /^u_?\d+$/.test(n); })) {
      return "control";
    }
    return "state";
  }

  function copyControls(ds, idx) {
    var controls = {};
    Object.keys(ds.controls || {}).forEach(function (name) {
      controls[name] = idx ? idx.map(function (k) { return ds.controls[name][k]; }) : ds.controls[name].slice();
    });
    return controls;
  }

  function hasControls(ds) {
    return !!(ds.controls && Object.keys(ds.controls).length);
  }

  function toField(obs) {
    var names = Object.keys(obs);
    var n = obs[names[0]].length;
    var frames = new Array(n);
    var t, i;
    for (t = 0; t < n; t++) {
      frames[t] = new Array(names.length);
      for (i = 0; i < names.length; i++) frames[t][i] = obs[names[i]][t];
    }
    return { u: frames };
  }

  function assemble(t, obs, meta, controls) {
    meta = meta || {};
    var kind = meta.kind;
    if (!kind) kind = maybePde(obs) ? "pde" : "ode";
    var observations = obs;
    if (kind === "pde" && !Array.isArray(obs.u || (obs[Object.keys(obs)[0]] && obs[Object.keys(obs)[0]][0]))) {
      observations = toField(obs);
    }
    var cap = hasControls({ controls: controls }) ? MAX_STATES : MAX_COUPLED;
    if (kind === "ode") {
      var names = Object.keys(observations);
      if (names.length > cap) {
        var keep = {};
        names.slice(0, cap).forEach(function (n) { keep[n] = observations[n]; });
        observations = keep;
        meta = Object.assign({}, meta, { truncated_states: true });
      }
    }
    var dtList = diffs(t).filter(function (d) { return d > 0; });
    var dt = dtList.length ? mean(dtList) : 0.01;
    return {
      t: t,
      obs: observations,
      controls: controls || {},
      n: t.length,
      dt: dt,
      kind: kind,
      dx: meta.dx || 1,
      meta: meta,
      states: function () {
        return Object.keys(this.obs);
      },
      controlNames: function () {
        return Object.keys(this.controls || {});
      },
    };
  }

  function scaleStats(y) {
    var m = mean(y);
    var v = 0;
    var i;
    for (i = 0; i < y.length; i++) v += (y[i] - m) * (y[i] - m);
    return { m: m, s: Math.sqrt(v / Math.max(y.length, 1)) || 1 };
  }

  function applyOneScale(y, st) {
    if (!st) return y.slice();
    return y.map(function (x) { return (x - st.m) / st.s; });
  }

  function computeScale(ds, end) {
    end = end == null ? ds.n : Math.max(4, Math.min(ds.n, end));
    var scale = { obs: {}, controls: {} };
    Object.keys(ds.obs).forEach(function (k) {
      if (ds.kind === "pde" || Array.isArray(ds.obs[k][0])) return;
      scale.obs[k] = scaleStats(ds.obs[k].slice(0, end));
    });
    Object.keys(ds.controls || {}).forEach(function (k) {
      scale.controls[k] = scaleStats(ds.controls[k].slice(0, end));
    });
    return scale;
  }

  function applyScale(ds, scale) {
    if (!scale) return ds;
    var obs = {};
    Object.keys(ds.obs).forEach(function (k) {
      if (scale.obs[k] && !Array.isArray(ds.obs[k][0])) obs[k] = applyOneScale(ds.obs[k], scale.obs[k]);
      else obs[k] = ds.obs[k];
    });
    var controls = {};
    Object.keys(ds.controls || {}).forEach(function (k) {
      controls[k] = scale.controls[k] ? applyOneScale(ds.controls[k], scale.controls[k]) : ds.controls[k].slice();
    });
    return assemble(ds.t, obs, Object.assign({}, ds.meta, { zscored: true, scale: scale, kind: ds.kind }), controls);
  }

  function prepare(ds, opts) {
    opts = opts || {};
    var robust = opts.robust !== false && !ds.meta.synthetic;
    var out = ds;
    if (robust && irregular(ds)) out = resampleUniform(out);
    if (robust && hasControls(out) && out.dt > 0 && out.dt < 0.008) {
      out = resampleUniform(out, 0.01);
    }
    if (robust && out.kind === "ode") {
      var smoothed = {};
      Object.keys(out.obs).forEach(function (k) {
        smoothed[k] = smooth3(out.obs[k]);
      });
      out = assemble(out.t, smoothed, Object.assign({}, out.meta, { smoothed: true, kind: "ode" }), Object.assign({}, out.controls || {}));
    }
    out = downsample(out, opts.maxRows || MAX_ROWS);
    if (opts.scale) out = applyScale(out, opts.scale);
    out.meta.robust = !!robust;
    return out;
  }

  function sliceObs(obs, idx) {
    var out = {};
    Object.keys(obs).forEach(function (k) {
      out[k] = idx.map(function (i) { return obs[k][i]; });
    });
    return out;
  }

  function odeDesign(ds, names, trainEnd) {
    var idx = [];
    var i;
    for (i = 0; i < trainEnd - 1; i++) idx.push(i);
    var obsT = {};
    Object.keys(ds.obs).forEach(function (k) {
      obsT[k] = idx.map(function (j) { return ds.obs[k][j]; });
    });
    var used = [];
    var cols = [];
    names.forEach(function (name) {
      try {
        cols.push(evalMonomial(obsT, name));
        used.push(name);
      } catch (e) { /* skip */ }
    });
    var A = new Array(idx.length);
    var r, c;
    for (r = 0; r < idx.length; r++) {
      A[r] = [];
      for (c = 0; c < used.length; c++) A[r][c] = cols[c][r];
    }
    var targets = {};
    Object.keys(ds.obs).forEach(function (k) {
      var y = zeros(idx.length);
      var series = ds.obs[k];
      for (i = 0; i < idx.length; i++) y[i] = (series[i + 1] - series[i]) / ds.dt;
      targets[k] = y;
    });
    return { A: A, targets: targets, used: used };
  }

  function hann(n) {
    var w = new Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1 || 1)));
    return w;
  }

  function weakOdeDesign(ds, names, trainEnd) {
    var strong = odeDesign(ds, names, trainEnd);
    var n = strong.A.length;
    var nWin = Math.max(4, Math.min(12, Math.floor(n / 4)));
    var width = Math.max(8, Math.floor(n / nWin));
    var A = [];
    var targets = {};
    Object.keys(strong.targets).forEach(function (k) { targets[k] = []; });
    var starts = [];
    var s;
    for (s = 0; s < nWin; s++) starts.push(Math.floor((s * (n - width)) / Math.max(nWin - 1, 1)));
    starts.forEach(function (start) {
      var w = hann(width);
      var row = zeros(strong.used.length);
      var i, j, k;
      for (i = 0; i < width; i++) {
        for (j = 0; j < strong.used.length; j++) row[j] += strong.A[start + i][j] * w[i] * ds.dt;
      }
      A.push(row);
      var dphi = zeros(width);
      for (i = 1; i < width - 1; i++) dphi[i] = (w[i + 1] - w[i - 1]) / (2 * ds.dt);
      dphi[0] = (w[1] - w[0]) / ds.dt;
      dphi[width - 1] = (w[width - 1] - w[width - 2]) / ds.dt;
      Object.keys(ds.obs).forEach(function (k) {
        var acc = 0;
        for (i = 0; i < width; i++) acc -= ds.obs[k][start + i] * dphi[i] * ds.dt;
        targets[k].push(acc);
      });
    });
    return { A: A, targets: targets, used: strong.used };
  }

  function pdeDesign(ds, names, trainEnd, field) {
    field = field || ds.states()[0];
    var frames = ds.obs[field];
    var dx = ds.dx || 1;
    var tIdx = [];
    var i;
    for (i = 0; i < trainEnd - 1; i++) tIdx.push(i);
    var used = [];
    var tableCols = [];
    names.forEach(function (name) {
      var colFrames;
      if (name === "1") colFrames = tIdx.map(function (ti) { return ones(frames[ti].length); });
      else if (name === field) colFrames = tIdx.map(function (ti) { return frames[ti]; });
      else if (name === field + "^2") colFrames = tIdx.map(function (ti) { return frames[ti].map(function (v) { return v * v; }); });
      else if (name === field + "^3") colFrames = tIdx.map(function (ti) { return frames[ti].map(function (v) { return v * v * v; }); });
      else if (name === "laplacian(" + field + ")") colFrames = tIdx.map(function (ti) { return laplacian1d(frames[ti], dx); });
      else if (name === field + "_x") colFrames = tIdx.map(function (ti) { return derivX(frames[ti], dx); });
      else if (name === field + "*" + field + "_x") {
        colFrames = tIdx.map(function (ti) {
          var ux = derivX(frames[ti], dx);
          return frames[ti].map(function (v, k) { return v * ux[k]; });
        });
      } else if (name === field + "*laplacian(" + field + ")") {
        colFrames = tIdx.map(function (ti) {
          var lap = laplacian1d(frames[ti], dx);
          return frames[ti].map(function (v, k) { return v * lap[k]; });
        });
      } else return;
      used.push(name);
      tableCols.push(flattenField(colFrames));
    });
    var n = tableCols[0].length;
    var A = new Array(n);
    var r, c;
    for (r = 0; r < n; r++) {
      A[r] = [];
      for (c = 0; c < used.length; c++) A[r][c] = tableCols[c][r];
    }
    var y = [];
    tIdx.forEach(function (ti) {
      var now = frames[ti];
      var nxt = frames[ti + 1];
      for (i = 0; i < now.length; i++) y.push((nxt[i] - now[i]) / ds.dt);
    });
    return { A: A, y: y, used: used, field: field };
  }

  function evalTermsOde(values, terms, ctx) {
    var acc = null;
    Object.keys(terms).forEach(function (name) {
      var col = evalMonomial(values, name, ctx);
      var coef = terms[name];
      if (!acc) acc = col.map(function (v) { return coef * v; });
      else {
        for (var i = 0; i < acc.length; i++) acc[i] += coef * col[i];
      }
    });
    if (!acc) {
      var ref = values[Object.keys(values)[0]];
      return zeros(Array.isArray(ref) ? ref.length : 1);
    }
    return acc;
  }

  function evalTermsPde(u, terms, dx, field) {
    var lap = laplacian1d(u, dx);
    var ux = derivX(u, dx);
    var table = {};
    table["1"] = ones(u.length);
    table[field] = u;
    table[field + "^2"] = u.map(function (v) { return v * v; });
    table[field + "^3"] = u.map(function (v) { return v * v * v; });
    table["laplacian(" + field + ")"] = lap;
    table[field + "_x"] = ux;
    table[field + "*" + field + "_x"] = u.map(function (v, i) { return v * ux[i]; });
    table[field + "*laplacian(" + field + ")"] = u.map(function (v, i) { return v * lap[i]; });
    var acc = zeros(u.length);
    Object.keys(terms).forEach(function (name) {
      var col = table[name];
      if (!col) return;
      var c = terms[name];
      for (var i = 0; i < u.length; i++) acc[i] += c * col[i];
    });
    return acc;
  }

  function latexEq(state, terms, dt, kind) {
    var names = Object.keys(terms);
    if (kind === "encoding" && names.length > 8) {
      var slim = {};
      names.slice().sort(function (a, b) { return Math.abs(terms[b]) - Math.abs(terms[a]); }).slice(0, 8)
        .forEach(function (n) { slim[n] = terms[n]; });
      terms = slim;
      names = Object.keys(terms);
    }
    if (!names.length) return kind === "encoding" ? state + " ≈ 0" : "d" + state + "/dt = 0";
    var parts = names.map(function (name) {
      var pretty = name;
      var lag = LAG_TERM.exec(name);
      if (lag) {
        var ms = dt > 0 ? Math.round(parseInt(lag[2], 10) * dt * 1000) : parseInt(lag[2], 10);
        pretty = lag[1] + "(t−" + ms + "ms)";
      } else {
        pretty = name
          .replace("laplacian(", "∇²")
          .replace(")", "")
          .replace(state + "_x", "∂x " + state)
          .replace("^2", "²")
          .replace("^3", "³")
          .replace(/\*/g, " ");
      }
      var c = terms[name];
      var body = (c >= 0 ? "+" : "−") + Math.abs(c).toPrecision(4).replace(/\.?0+$/, "") + " " + pretty;
      return body;
    });
    var body = parts.join(" ").replace(/^\+/, "");
    if (kind === "encoding") return state + " ≈ " + body.trim();
    return "d" + state + "/dt = " + body.trim();
  }

  function nTerms(model) {
    return model.equations.reduce(function (s, eq) { return s + Object.keys(eq.terms).length; }, 0);
  }

  function r2score(y, yhat) {
    var n = Math.min(y.length, yhat.length);
    if (n < 2) return 0;
    var yt = y.slice(0, n);
    var yh = yhat.slice(0, n);
    var ym = mean(yt);
    var ssTot = 0;
    var ssRes = 0;
    var i;
    for (i = 0; i < n; i++) {
      ssTot += (yt[i] - ym) * (yt[i] - ym);
      ssRes += (yt[i] - yh[i]) * (yt[i] - yh[i]);
    }
    if (ssTot < 1e-18) return 0;
    return 1 - ssRes / ssTot;
  }

  function nLagsFor(ds, lagS) {
    lagS = lagS == null ? 0.15 : lagS;
    if (!(ds.dt > 0)) return 8;
    return Math.max(4, Math.min(32, Math.round(lagS / ds.dt)));
  }

  function strfTermNames(controls, nLags) {
    var names = ["1"];
    controls.forEach(function (c) {
      var k;
      for (k = 0; k <= nLags; k++) names.push(k === 0 ? c : c + "[t-" + k + "]");
    });
    return names;
  }

  function applyEncoding(model, ds, start, nSteps) {
    var hist = {};
    model.states.forEach(function (state) {
      var eq = null;
      model.equations.forEach(function (e) { if (e.state === state) eq = e; });
      var series = [];
      var t, acc, name;
      for (t = start; t <= start + nSteps; t++) {
        acc = 0;
        if (eq) {
          for (name in eq.terms) {
            if (Object.prototype.hasOwnProperty.call(eq.terms, name)) {
              acc += eq.terms[name] * evalTermAt(ds, name, t);
            }
          }
        }
        series.push(acc);
      }
      hist[state] = series;
    });
    return hist;
  }

  function kernelFromModel(model, ds) {
    var ctrls = ds.controlNames ? ds.controlNames() : Object.keys(ds.controls || {});
    if (!ctrls.length || !model.equations.length) return null;
    var nLags = model.nLags || nLagsFor(ds);
    var eq = model.equations[0];
    var best = null;
    ctrls.forEach(function (c0) {
      var h = [];
      var k;
      for (k = 0; k <= nLags; k++) {
        var name = k === 0 ? c0 : c0 + "[t-" + k + "]";
        h.push(eq.terms[name] || 0);
      }
      var energy = 0;
      for (k = 0; k < h.length; k++) energy += h[k] * h[k];
      var peak = 0;
      for (k = 1; k < h.length; k++) {
        if (Math.abs(h[k]) > Math.abs(h[peak])) peak = k;
      }
      if (!best || energy > best.energy) {
        best = {
          name: c0,
          h: h,
          energy: energy,
          lags_s: h.map(function (_, i) { return i * ds.dt; }),
          peak_lag_s: peak * ds.dt,
          peak_lag_samples: peak,
        };
      }
    });
    return best;
  }

  function proposeStrf(ds, trainEnd, opts) {
    opts = opts || {};
    var ctrls = ds.controlNames();
    if (!ctrls.length) return [];
    var nLags = nLagsFor(ds, opts.lagS);
    var names = strfTermNames(ctrls, nLags);
    var startRow = nLags;
    var n = Math.max(0, trainEnd - startRow);
    if (n < 8) return [];
    var A = [];
    var r, c, t;
    for (r = 0; r < n; r++) {
      t = startRow + r;
      var row = [];
      for (c = 0; c < names.length; c++) row.push(evalTermAt(ds, names[c], t));
      A.push(row);
    }
    var lam = opts.ridge == null ? 0.25 : opts.ridge;
    var eqs = ds.states().map(function (state) {
      var y = [];
      for (r = 0; r < n; r++) y.push(ds.obs[state][startRow + r]);
      var xi = qrLstsq(A, y, lam);
      var terms = {};
      for (c = 0; c < names.length; c++) {
        if (Math.abs(xi[c]) > 1e-8) terms[names[c]] = xi[c];
      }
      return { state: state, terms: terms, latex: latexEq(state, terms, ds.dt, "encoding") };
    });
    var model = {
      kind: "encoding",
      backend: "strf",
      states: ds.states(),
      equations: eqs,
      nLags: nLags,
      dt: ds.dt,
    };
    model.kernel = kernelFromModel(model, ds);
    return [model];
  }

  function proposeDrivenOde(ds, trainEnd, opts) {
    var ctrls = ds.controlNames();
    if (!ctrls.length) return [];
    var nLags = Math.min(12, nLagsFor(ds, opts && opts.lagS));
    var names = ds.states().slice();
    if (ds.states().length === 2) {
      names.push(ds.states()[0] + "*" + ds.states()[1]);
    }
    ctrls.forEach(function (c) {
      var k;
      for (k = 0; k <= nLags; k++) names.push(k === 0 ? c : c + "[t-" + k + "]");
    });
    var n = Math.max(0, trainEnd - 1);
    if (n < 8) return [];
    var A = [];
    var i, c, t;
    for (i = 0; i < n; i++) {
      t = i;
      var row = [];
      for (c = 0; c < names.length; c++) {
        try { row.push(evalTermAt(ds, names[c], t)); } catch (e) { row.push(0); }
      }
      A.push(row);
    }
    var eqs = ds.states().map(function (state) {
      var y = [];
      for (i = 0; i < n; i++) y.push((ds.obs[state][i + 1] - ds.obs[state][i]) / ds.dt);
      var terms = fitSparse(A, y, names, 0.04);
      return { state: state, terms: terms, latex: latexEq(state, terms, ds.dt) };
    });
    return [{
      kind: "ode",
      backend: "driven_ode",
      states: ds.states(),
      equations: eqs,
      dt: ds.dt,
      nLags: nLags,
    }];
  }

  function rollout(model, ds, start, nSteps) {
    var k;
    if (model.kind === "encoding") {
      return applyEncoding(model, ds, start, nSteps);
    }
    if (model.kind === "pde") {
      var field = model.states[0];
      var u = ds.obs[field][start].slice();
      var frames = [u.slice()];
      var eq = model.equations[0];
      var s;
      for (s = 0; s < nSteps; s++) {
        var du = evalTermsPde(u, eq.terms, ds.dx || 1, field);
        u = u.map(function (v, i) { return v + ds.dt * du[i]; });
        frames.push(u.slice());
      }
      var out = {};
      out[field] = frames;
      return out;
    }
    var state = {};
    Object.keys(ds.obs).forEach(function (name) { state[name] = ds.obs[name][start]; });
    var hist = {};
    Object.keys(state).forEach(function (name) { hist[name] = [state[name]]; });
    var step, nxt, eqi, du;
    for (step = 0; step < nSteps; step++) {
      nxt = {};
      var values = {};
      Object.keys(state).forEach(function (name) { values[name] = [state[name]]; });
      var ctx = { ds: ds, t: start + step };
      for (eqi = 0; eqi < model.equations.length; eqi++) {
        du = evalTermsOde(values, model.equations[eqi].terms, ctx);
        nxt[model.equations[eqi].state] = state[model.equations[eqi].state] + ds.dt * du[0];
      }
      Object.keys(state).forEach(function (name) {
        state[name] = nxt[name] != null ? nxt[name] : state[name];
        hist[name].push(state[name]);
      });
    }
    return hist;
  }

  function persistence(ds, start, nSteps) {
    var out = {};
    Object.keys(ds.obs).forEach(function (k) {
      var x0 = ds.obs[k][start];
      var series = [];
      for (var i = 0; i <= nSteps; i++) series.push(Array.isArray(x0) ? x0.slice() : x0);
      out[k] = series;
    });
    return out;
  }

  function cloneModel(model) {
    return {
      kind: model.kind,
      backend: model.backend,
      states: (model.states || []).slice(),
      equations: (model.equations || []).map(function (eq) {
        return { state: eq.state, terms: Object.assign({}, eq.terms), latex: eq.latex };
      }),
      nLags: model.nLags,
      dt: model.dt,
      kernel: model.kernel,
    };
  }

  function scoreModel(model, ds, start, nSteps) {
    var pred = rollout(model, ds, start, nSteps);
    var persist = persistence(ds, start, nSteps);
    var predScores = [];
    var persistScores = [];
    var finiteAll = true;
    var bound = true;
    Object.keys(ds.obs).forEach(function (k) {
      var truth;
      var p;
      var q;
      var n;
      var i;
      if (ds.kind === "pde") {
        truth = flattenField(ds.obs[k].slice(start, start + nSteps + 1));
        p = flattenField(pred[k]);
        q = flattenField(persist[k]);
      } else {
        truth = ds.obs[k].slice(start, start + nSteps + 1);
        p = pred[k];
        q = persist[k];
      }
      var n = Math.min(p.length, truth.length);
      predScores.push(rmse(p.slice(0, n), truth.slice(0, n)));
      persistScores.push(rmse(q.slice(0, n), truth.slice(0, n)));
      for (i = 0; i < p.length; i++) {
        if (!isFinite(p[i])) finiteAll = false;
        if (Math.abs(p[i]) > 1e3) bound = false;
      }
    });
    var predMean = predScores.length ? mean(predScores) : Infinity;
    var persistMean = persistScores.length ? mean(persistScores) : Infinity;
    var complexity = nTerms(model);
    var instability = finiteAll && bound ? 0 : 1;
    var r2 = 0;
    Object.keys(ds.obs).forEach(function (k) {
      if (ds.kind === "pde") return;
      var truth = ds.obs[k].slice(start, start + nSteps + 1);
      var p = pred[k] || [];
      r2 += r2score(truth, p);
    });
    var nStates = ds.states().length || 1;
    r2 = r2 / nStates;
    if (model.kind === "encoding" && !model.kernel) {
      model.kernel = kernelFromModel(model, ds);
    }
    var loss = predMean + 1e-5 * complexity + 50 * instability;
    if (model.kind === "encoding") {
      loss = (1 - r2) + 1e-4 * complexity + 50 * instability;
    }
    model.metrics = {
      future_rmse: predMean,
      persistence_rmse: persistMean,
      r2: r2,
      complexity: complexity,
      stability: finiteAll && bound ? 1 : 0,
      peak_lag_s: model.kernel ? model.kernel.peak_lag_s : null,
    };
    model.score = loss;
    if (model.kind === "encoding") {
      model.status = r2 > 0.05 && finiteAll ? "HELD_OUT_VALIDATED" : "EMPIRICALLY_FITTED";
    } else {
      model.status = predMean < persistMean && finiteAll ? "HELD_OUT_VALIDATED" : "EMPIRICALLY_FITTED";
    }
    model.rollout = pred;
    return model;
  }

  function proposeSparse(ds, trainEnd, backend) {
    var threshold = ds.kind === "pde" ? 0.04 : 0.05;
    if (ds.kind === "pde") {
      var field = ds.states()[0];
      var names = pdeNames(field);
      var des = pdeDesign(ds, names, trainEnd, field);
      var terms = fitSparse(des.A, des.y, des.used, threshold);
      return [{
        kind: "pde",
        backend: backend || "sparse_library",
        states: [field],
        equations: [{ state: field, terms: terms, latex: latexEq(field, terms) }],
      }];
    }
    var degree = ds.states().length >= 4 ? 2 : 3;
    var names = polynomialNames(ds.states(), degree);
    var desO = (backend === "weak_sindy" ? weakOdeDesign : odeDesign)(ds, names, trainEnd);
    var eqs = ds.states().map(function (state) {
      var terms = fitSparse(desO.A, desO.targets[state], desO.used, threshold);
      return { state: state, terms: terms, latex: latexEq(state, terms) };
    });
    return [{
      kind: "ode",
      backend: backend || "sparse_library",
      states: ds.states(),
      equations: eqs,
    }];
  }

  function dropSmallest(model) {
    var smallest = null;
    var which = -1;
    model.equations.forEach(function (eq, i) {
      Object.keys(eq.terms).forEach(function (name) {
        var c = eq.terms[name];
        if (smallest == null || Math.abs(c) < Math.abs(smallest.c)) {
          smallest = { name: name, c: c };
          which = i;
        }
      });
    });
    if (smallest == null || Object.keys(model.equations[which].terms).length <= 1) return null;
    var eqs = model.equations.map(function (eq, i) {
      var terms = Object.assign({}, eq.terms);
      if (i === which) delete terms[smallest.name];
      return { state: eq.state, terms: terms, latex: latexEq(eq.state, terms, model.dt, model.kind) };
    });
    return {
      kind: model.kind,
      backend: model.backend + "+mutate",
      states: model.states.slice(),
      equations: eqs,
      dt: model.dt,
      nLags: model.nLags,
    };
  }

  function softmax(scores, temperature) {
    temperature = temperature || 0.15;
    var m = Math.min.apply(null, scores);
    var z = scores.map(function (s) { return Math.exp(-(s - m) / temperature); });
    var tot = z.reduce(function (a, b) { return a + b; }, 0) || 1;
    return z.map(function (v) { return v / tot; });
  }

  function discover(ds, opts) {
    opts = opts || {};
    ds = prepare(ds, { robust: opts.robust });
    var backend = opts.backend || "auto";
    var driven = hasControls(ds);
    if (backend === "auto") {
      if (driven) backend = "strf";
      else if (ds.meta.synthetic) backend = "sparse_library";
      else backend = ds.n >= 32 ? "weak_sindy" : "sparse_library";
    }
    var cut = Math.max(4, Math.floor(ds.n * (opts.trainFrac || 0.7)));
    cut = Math.min(cut, ds.n - 3);
    if (ds.meta.robust && ds.kind === "ode") {
      ds = applyScale(ds, computeScale(ds, cut));
    }
    var start = cut;
    var nSteps = Math.max(ds.n - start - 1, 1);
    var candidates = [];
    if (backend === "strf") {
      candidates = proposeStrf(ds, cut, opts);
    } else if (backend === "driven_ode") {
      candidates = proposeDrivenOde(ds, cut, opts);
    } else {
      candidates = proposeSparse(ds, cut, backend);
    }
    if (!candidates.length && driven) {
      candidates = proposeStrf(ds, cut, opts);
    }
    if (!candidates.length) {
      candidates = proposeSparse(ds, cut, "sparse_library");
    }
    var scored = [];
    candidates.forEach(function (model) {
      if (!model.kernel && model.kind === "encoding") model.kernel = kernelFromModel(model, ds);
      var pool = [model];
      var dropped = dropSmallest(model);
      if (dropped) pool.push(dropped);
      pool.forEach(function (cand) {
        var burn = cand.kind === "encoding" ? (cand.nLags || 0) : 0;
        var trainStart = burn;
        var trainN = Math.max(cut - trainStart - 1, 2);
        var trainM = scoreModel(cloneModel(cand), ds, trainStart, trainN);
        var testM = scoreModel(cloneModel(cand), ds, start, nSteps);
        cand.metrics = testM.metrics;
        cand.metrics.train_r2 = trainM.metrics.r2;
        cand.metrics.train_rmse = trainM.metrics.future_rmse;
        cand.metrics.r2 = testM.metrics.r2;
        cand.metrics.future_rmse = testM.metrics.future_rmse;
        cand.score = trainM.score;
        cand.status = testM.status;
        cand.rollout = testM.rollout;
        if (cand.kind === "encoding" && !cand.kernel) cand.kernel = kernelFromModel(cand, ds);
        scored.push(cand);
      });
    });
    scored.sort(function (a, b) { return a.score - b.score; });
    var unique = [];
    var seen = {};
    scored.forEach(function (m) {
      var key = JSON.stringify(m.equations.map(function (eq) {
        return [eq.state, Object.keys(eq.terms).sort()];
      }));
      if (seen[key]) return;
      seen[key] = 1;
      unique.push(m);
    });
    var post = softmax(unique.map(function (m) { return m.score; }));
    unique.forEach(function (m, i) { m.posterior = post[i]; });
    var best = unique[0] || null;
    if (best && ds.meta.synthetic && best.status === "HELD_OUT_VALIDATED") {
      best.status = "SYNTHETICALLY_RECOVERED";
    }
    var vmin = Infinity;
    var vmax = -Infinity;
    Object.keys(ds.obs).forEach(function (k) {
      var series = ds.kind === "pde" ? flattenField(ds.obs[k]) : ds.obs[k];
      series.forEach(function (v) {
        var x = Array.isArray(v) ? mean(v) : v;
        if (x < vmin) vmin = x;
        if (x > vmax) vmax = x;
      });
    });
    if (best) {
      best.validity = { time_samples: ds.n, state_min: vmin, state_max: vmax };
      if (!best.kernel) best.kernel = kernelFromModel(best, ds);
      if (best.kernel && best.metrics) best.metrics.peak_lag_s = best.kernel.peak_lag_s;
    }
    var notes = [
      "Ran in this browser. The file was not uploaded.",
      "Coefficients were fit on the training slice only. Held-out scores are out-of-sample on this file.",
    ];
    if (driven) {
      notes.push("Driven linear-filter encoding: the input drive is treated as known. physical_validation stays false.");
    } else {
      notes.push("No drive column. Autonomous fit only — add envelope / band columns or drop an input WAV for driven fitting.");
      notes.push("Not mechanistic identification unless a known plant recovers.");
    }
    return {
      ok: true,
      phase: "train",
      backend: backend,
      best: best,
      model: best ? cloneModel(best) : null,
      scale: ds.meta.scale || null,
      candidates: unique.slice(0, 8),
      n_candidates: unique.length,
      train_frac: cut / ds.n,
      dataset: {
        kind: ds.kind,
        n_times: ds.n,
        states: ds.states(),
        controls: ds.controlNames ? ds.controlNames() : [],
        synthetic: !!ds.meta.synthetic,
        robust: !!ds.meta.robust,
      },
      start: start,
      n_steps: nSteps,
      ds: ds,
      physical_validation: false,
      notes: notes,
    };
  }

  function evaluate(model, testDs, opts) {
    opts = opts || {};
    if (!model || !model.equations) throw new Error("train equations first");
    testDs = prepare(testDs, { robust: opts.robust, scale: opts.scale || null });
    var states = model.states || [];
    var missing = states.filter(function (s) { return !testDs.obs[s]; });
    if (missing.length) {
      throw new Error("test file is missing state column(s): " + missing.join(", "));
    }
    var frozen = cloneModel(model);
    var burn = frozen.kind === "encoding" ? (frozen.nLags || 0) : 0;
    var nSteps = Math.max(testDs.n - 1 - burn, 1);
    var scored = scoreModel(frozen, testDs, burn, nSteps);
    scored.status = scored.metrics.stability ? "OUT_OF_SAMPLE" : "OUT_OF_SAMPLE_UNSTABLE";
    if (scored.kernel && scored.metrics) scored.metrics.peak_lag_s = scored.kernel.peak_lag_s;
    return {
      ok: true,
      phase: "test",
      frozen: true,
      backend: model.backend,
      best: scored,
      model: cloneModel(model),
      scale: opts.scale || testDs.meta.scale || null,
      start: burn,
      n_steps: nSteps,
      ds: testDs,
      physical_validation: false,
      notes: [
        "Equations frozen from training. This file was not used to fit coefficients.",
        "Not physical_validation.",
      ],
    };
  }

  function recoverTerms(model, expected) {
    if (!model) return false;
    var eqs = {};
    model.equations.forEach(function (eq) { eqs[eq.state] = eq.terms; });
    return Object.keys(expected).every(function (state) {
      var got = eqs[state] || {};
      return expected[state].every(function (term) { return Object.prototype.hasOwnProperty.call(got, term); });
    });
  }

  function euler(rhs, x0, n, dt) {
    var x = x0.slice();
    var hist = [x.slice()];
    for (var i = 1; i < n; i++) {
      var dx = rhs(x);
      x = x.map(function (v, k) { return v + dt * dx[k]; });
      hist.push(x.slice());
    }
    return hist;
  }

  function pdeEuler(rhs, u0, n, dt) {
    var u = u0.slice();
    var hist = [u.slice()];
    for (var i = 1; i < n; i++) {
      var du = rhs(u);
      u = u.map(function (v, k) { return v + dt * du[k]; });
      hist.push(u.slice());
    }
    return hist;
  }

  function fromSeries(t, obs, meta, controls) {
    return assemble(t, obs, Object.assign({ kind: "ode" }, meta), controls);
  }

  function causalConv(x, h) {
    var y = zeros(x.length);
    var t, k, acc, i;
    for (t = 0; t < x.length; t++) {
      acc = 0;
      for (k = 0; k < h.length; k++) {
        i = t - k;
        if (i >= 0) acc += h[k] * x[i];
      }
      y[t] = acc;
    }
    return y;
  }

  function alphaKernel(n, peak) {
    var h = [];
    var k, x, s;
    for (k = 0; k < n; k++) {
      x = peak > 0 ? k / peak : k;
      h.push(x * Math.exp(1 - x));
    }
    s = h.reduce(function (a, b) { return a + b; }, 0) || 1;
    return h.map(function (v) { return v / s; });
  }

  function drivenInput(n, dt, seed) {
    var r = mulberry(seed + 41);
    var s = [];
    var i, t, env, click;
    for (i = 0; i < n; i++) {
      t = i * dt;
      env = 0.35 * (1 + Math.sin(2 * Math.PI * 2.5 * t));
      click = ((i % Math.round(0.4 / dt)) < 3) ? 1.2 : 0;
      s.push(env * (0.4 + 0.6 * Math.abs(randn(r))) + click);
    }
    return s;
  }

  function fromGrid(t, field, meta) {
    return assemble(t, { u: field }, Object.assign({ kind: "pde", dx: 1 }, meta));
  }

  function linspace(n, dt) {
    var t = new Array(n);
    for (var i = 0; i < n; i++) t[i] = i * dt;
    return t;
  }

  var PLANTS = {
    oscillator: function (seed) {
      var r = mulberry(seed);
      var x0 = [1 + 0.01 * randn(r), 0.2 + 0.01 * randn(r)];
      var dt = 0.04;
      var n = 80;
      var traj = euler(function (x) { return [x[1], -x[0]]; }, x0, n, dt);
      return fromSeries(linspace(n, dt), {
        x: traj.map(function (row) { return row[0]; }),
        y: traj.map(function (row) { return row[1]; }),
      }, { synthetic: true, expected: { x: ["y"], y: ["x"] }, system: "oscillator" });
    },
    van_der_pol: function (seed) {
      var r = mulberry(seed + 1);
      var x0 = [1 + 0.02 * randn(r), 0.02 * randn(r)];
      var dt = 0.03;
      var n = 100;
      var traj = euler(function (x) {
        return [x[1], (1 - x[0] * x[0]) * x[1] - x[0]];
      }, x0, n, dt);
      return fromSeries(linspace(n, dt), {
        x: traj.map(function (row) { return row[0]; }),
        y: traj.map(function (row) { return row[1]; }),
      }, { synthetic: true, expected: { x: ["y"], y: ["x", "y", "x^2*y"] }, system: "van_der_pol" });
    },
    lotka_volterra: function (seed) {
      var r = mulberry(seed + 2);
      var x0 = [Math.max(0.05, 1.2 + 0.02 * randn(r)), Math.max(0.05, 0.8 + 0.02 * randn(r))];
      var dt = 0.04;
      var n = 90;
      var traj = euler(function (x) {
        return [1.1 * x[0] - 0.8 * x[0] * x[1], -0.9 * x[1] + 0.6 * x[0] * x[1]];
      }, x0, n, dt);
      return fromSeries(linspace(n, dt), {
        x: traj.map(function (row) { return row[0]; }),
        y: traj.map(function (row) { return row[1]; }),
      }, { synthetic: true, expected: { x: ["x", "x*y"], y: ["y", "x*y"] }, system: "lotka_volterra" });
    },
    diffusion: function (seed) {
      var r = mulberry(seed + 5);
      var nx = 24, n = 40, dt = 0.004, dx = 1, d = 0.18;
      var u0 = [];
      var meanx = (nx - 1) / 2;
      var i;
      for (i = 0; i < nx; i++) u0.push(Math.exp(-((i - meanx) * (i - meanx)) / 8) + 0.01 * randn(r));
      var field = pdeEuler(function (u) {
        var lap = laplacian1d(u, dx);
        return lap.map(function (v) { return d * v; });
      }, u0, n, dt);
      return fromGrid(linspace(n, dt), field, { synthetic: true, expected: { u: ["laplacian(u)"] }, system: "diffusion" });
    },
    burgers: function (seed) {
      var r = mulberry(seed + 6);
      var nx = 24, n = 40, dt = 0.004, dx = 1, nu = 0.12;
      var u0 = [];
      var i;
      for (i = 0; i < nx; i++) {
        u0.push(Math.sin(2 * Math.PI * i / Math.max(nx - 1, 1)) + 0.02 * randn(r));
      }
      var field = pdeEuler(function (u) {
        var ux = derivX(u, dx);
        var lap = laplacian1d(u, dx);
        return u.map(function (v, k) { return -v * ux[k] + nu * lap[k]; });
      }, u0, n, dt);
      return fromGrid(linspace(n, dt), field, { synthetic: true, expected: { u: ["u*u_x", "laplacian(u)"] }, system: "burgers" });
    },
    fisher_kpp: function (seed) {
      var r = mulberry(seed + 7);
      var nx = 24, n = 40, dt = 0.004, dx = 1;
      var u0 = [];
      var meanx = (nx - 1) / 2;
      var i;
      for (i = 0; i < nx; i++) {
        var v = 0.4 * Math.exp(-((i - meanx) * (i - meanx)) / 10) + 0.01 * randn(r);
        u0.push(Math.max(0, Math.min(1, v)));
      }
      var field = pdeEuler(function (u) {
        var lap = laplacian1d(u, dx);
        return u.map(function (v, k) { return 0.28 * lap[k] + 0.45 * v - 0.55 * v * v; });
      }, u0, n, dt);
      return fromGrid(linspace(n, dt), field, { synthetic: true, expected: { u: ["u", "u^2", "laplacian(u)"] }, system: "fisher_kpp" });
    },
    driven_fir: function (seed) {
      var dt = 0.01;
      var n = 400;
      var s = drivenInput(n, dt, seed);
      var peak = 4;
      var h = alphaKernel(20, peak);
      var r = mulberry(seed + 3);
      var y = causalConv(s, h).map(function (v) { return v + 0.02 * randn(r); });
      return fromSeries(linspace(n, dt), { y: y }, {
        synthetic: true,
        system: "driven_fir",
        domain: "driven",
        expected: { peak_lag_s: 0.04, tol: 0.025 },
      }, { envelope: s });
    },
    driven_leaky: function (seed) {
      var dt = 0.01;
      var n = 400;
      var tau = 0.05;
      var g = 2.2;
      var delay = 3;
      var s = drivenInput(n, dt, seed + 1);
      var y = [0];
      var i;
      for (i = 0; i < n - 1; i++) {
        y.push(y[i] + dt * (-y[i] / tau + g * s[Math.max(0, i - delay)]));
      }
      return fromSeries(linspace(n, dt), { y: y }, {
        synthetic: true,
        system: "driven_leaky",
        domain: "driven",
        expected: { peak_lag_s: 0.03, tol: 0.04 },
      }, { envelope: s });
    },
    driven_bands: function (seed) {
      var dt = 0.01;
      var n = 400;
      var r = mulberry(seed + 9);
      var b0 = drivenInput(n, dt, seed);
      var b1 = drivenInput(n, dt, seed + 2);
      var b2 = drivenInput(n, dt, seed + 4);
      var b3 = drivenInput(n, dt, seed + 6);
      var h = alphaKernel(16, 4);
      var y = causalConv(b2, h).map(function (v) { return v + 0.02 * randn(r); });
      return fromSeries(linspace(n, dt), { y: y }, {
        synthetic: true,
        system: "driven_bands",
        domain: "driven",
        expected: { peak_lag_s: 0.04, tol: 0.03, driver: "band_2" },
      }, { band_0: b0, band_1: b1, band_2: b2, band_3: b3 });
    },
  };

  var V01 = ["oscillator", "van_der_pol", "lotka_volterra", "diffusion", "burgers", "fisher_kpp"];
  var DRIVEN = ["driven_fir", "driven_leaky", "driven_bands"];

  function recoverEncoding(model, expected) {
    if (!model || !model.kernel || !expected) return false;
    if (expected.peak_lag_s != null) {
      if (Math.abs(model.kernel.peak_lag_s - expected.peak_lag_s) > (expected.tol || 0.025)) return false;
    }
    if (expected.driver && model.kernel.name !== expected.driver) return false;
    return true;
  }

  function runBenchmark(name, opts) {
    opts = opts || {};
    if (!PLANTS[name]) {
      return { ok: false, error: "unknown benchmark " + name, known: Object.keys(PLANTS), physical_validation: false };
    }
    var ds = PLANTS[name](opts.seed || 0);
    var encoding = !!(ds.meta.expected && ds.meta.expected.peak_lag_s != null);
    var payload = discover(ds, { backend: opts.backend || (encoding ? "auto" : "sparse_library"), robust: false });
    payload.benchmark = name;
    if (encoding) {
      var r2 = payload.best && payload.best.metrics && payload.best.metrics.r2;
      payload.term_recovery = recoverEncoding(payload.best, ds.meta.expected);
      payload.passed = !!(payload.ok && payload.best && r2 > 0.4 && payload.term_recovery);
    } else {
      payload.term_recovery = recoverTerms(payload.best, ds.meta.expected || {});
      payload.passed = !!(payload.ok && payload.best && payload.term_recovery);
    }
    return payload;
  }

  function runSuite(opts) {
    opts = opts || {};
    var rows = V01.map(function (name) { return runBenchmark(name, opts); });
    return {
      ok: true,
      passed: rows.every(function (r) { return r.passed; }),
      version: "0.1",
      backend: opts.backend || "sparse_library",
      benchmarks: rows.map(function (r) {
        return {
          name: r.benchmark,
          passed: !!r.passed,
          status: r.best && r.best.status,
          future_rmse: r.best && r.best.metrics && r.best.metrics.future_rmse,
          equations: r.best && r.best.equations,
        };
      }),
      physical_validation: false,
      notes: [
        "v0.1 gate on synthetic Euler plants, run in this browser.",
        "Synthetic benchmark data only. physical_validation stays false.",
      ],
    };
  }

  function runDrivenSuite(opts) {
    opts = opts || {};
    var rows = DRIVEN.map(function (name) { return runBenchmark(name, opts); });
    return {
      ok: true,
      passed: rows.every(function (r) { return r.passed; }),
      version: "driven-synthetic",
      backend: "strf",
      benchmarks: rows.map(function (r) {
        return {
          name: r.benchmark,
          passed: !!r.passed,
          status: r.best && r.best.status,
          future_rmse: r.best && r.best.metrics && r.best.metrics.future_rmse,
          r2: r.best && r.best.metrics && r.best.metrics.r2,
          peak_lag_s: r.best && r.best.kernel && r.best.kernel.peak_lag_s,
          equations: r.best && r.best.equations,
        };
      }),
      physical_validation: false,
      notes: [
        "Synthetic driven linear-filter plants (input → response). physical_validation stays false.",
      ],
    };
  }

  function withNoise(ds, noise, seed) {
    var r = mulberry(seed + 19);
    var obs = {};
    Object.keys(ds.obs).forEach(function (k) {
      if (ds.kind === "pde") {
        obs[k] = ds.obs[k].map(function (row) {
          return row.map(function (v) { return v + noise * randn(r); });
        });
      } else {
        obs[k] = ds.obs[k].map(function (v) { return v + noise * randn(r); });
      }
    });
    return assemble(ds.t.slice(), obs, Object.assign({}, ds.meta, { synthetic: false, noise: noise, expected: ds.meta.expected }), Object.assign({}, ds.controls || {}));
  }

  function dropRows(ds, frac, seed) {
    var r = mulberry(seed + 23);
    var keepT = [];
    var keepObs = {};
    var keepC = {};
    Object.keys(ds.obs).forEach(function (k) { keepObs[k] = []; });
    Object.keys(ds.controls || {}).forEach(function (k) { keepC[k] = []; });
    var i;
    for (i = 0; i < ds.n; i++) {
      if (i === 0 || i === ds.n - 1 || r() > frac) {
        keepT.push(ds.t[i]);
        Object.keys(ds.obs).forEach(function (k) { keepObs[k].push(ds.obs[k][i]); });
        Object.keys(ds.controls || {}).forEach(function (k) { keepC[k].push(ds.controls[k][i]); });
      }
    }
    return assemble(keepT, keepObs, Object.assign({}, ds.meta, { synthetic: false, missing: frac, expected: ds.meta.expected }), keepC);
  }

  function jitterTime(ds, seed) {
    var r = mulberry(seed + 29);
    var t = ds.t.map(function (ti, i) {
      if (i === 0 || i === ds.t.length - 1) return ti;
      return ti + 0.15 * ds.dt * (randn(r));
    });
    t.sort(function (a, b) { return a - b; });
    return assemble(t, ds.obs, Object.assign({}, ds.meta, { synthetic: false, irregular: true, expected: ds.meta.expected }), Object.assign({}, ds.controls || {}));
  }

  function runRobustness(opts) {
    opts = opts || {};
    var seed = opts.seed || 0;
    var cases = [
      { name: "oscillator clean", ds: PLANTS.oscillator(seed), robust: false, backend: "sparse_library" },
      { name: "noise σ=0.02", ds: withNoise(PLANTS.oscillator(seed), 0.02, seed), robust: true, backend: "auto" },
      { name: "noise σ=0.05", ds: withNoise(PLANTS.oscillator(seed), 0.05, seed), robust: true, backend: "weak_sindy" },
      { name: "10% missing rows", ds: dropRows(PLANTS.oscillator(seed), 0.1, seed), robust: true, backend: "auto" },
      { name: "irregular Δt", ds: jitterTime(PLANTS.oscillator(seed), seed), robust: true, backend: "auto" },
    ];
    var rows = cases.map(function (c) {
      var payload = discover(c.ds, { backend: c.backend, robust: c.robust });
      var recovered = recoverTerms(payload.best, (c.ds.meta && c.ds.meta.expected) || { x: ["y"], y: ["x"] });
      var rmse = payload.best && payload.best.metrics && payload.best.metrics.future_rmse;
      if (!isFinite(rmse)) recovered = false;
      return {
        name: c.name,
        recovered: recovered,
        status: payload.best && payload.best.status,
        future_rmse: payload.best && payload.best.metrics && payload.best.metrics.future_rmse,
        backend: payload.backend,
        equations: payload.best && payload.best.equations,
      };
    });
    return {
      ok: true,
      passed: rows[0].recovered,
      rows: rows,
      physical_validation: false,
      notes: [
        "Clean oscillator should recover. Noise and gaps are reported honestly.",
        "A missed term on a noisy trace is a result, not a pass.",
      ],
    };
  }

  function datasetToCsv(ds) {
    if (ds.kind === "pde") {
      var field = ds.states()[0];
      var nx = ds.obs[field][0].length;
      var head = ["t"].concat(Array.from({ length: nx }, function (_, i) { return "u" + i; }));
      var lines = [head.join(",")];
      ds.t.forEach(function (ti, i) {
        lines.push([ti].concat(ds.obs[field][i]).join(","));
      });
      return lines.join("\n");
    }
    var names = ds.states();
    var ctrls = ds.controlNames ? ds.controlNames() : [];
    var lines = [["t"].concat(ctrls).concat(names).join(",")];
    ds.t.forEach(function (ti, i) {
      lines.push([ti].concat(ctrls.map(function (n) { return ds.controls[n][i]; })).concat(names.map(function (n) { return ds.obs[n][i]; })).join(","));
    });
    return lines.join("\n");
  }

  var api = {
    parseCsv: parseCsv,
    prepare: prepare,
    discover: discover,
    evaluate: evaluate,
    withRoles: withRoles,
    guessRole: guessRole,
    attachControl: attachControl,
    envelopeFromSamples: envelopeFromSamples,
    runBenchmark: runBenchmark,
    runSuite: runSuite,
    runDrivenSuite: runDrivenSuite,
    runRobustness: runRobustness,
    plants: PLANTS,
    v01: V01,
    driven: DRIVEN,
    datasetToCsv: datasetToCsv,
    latexEq: latexEq,
    _forwardSelect: forwardSelect,
    _polynomialNames: polynomialNames,
    _odeDesign: odeDesign,
    _qrLstsq: qrLstsq,
    _pdeDesign: pdeDesign,
    _pdeNames: pdeNames,
    _fitSparse: fitSparse,
  };
  root.FranklinDiscover = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
