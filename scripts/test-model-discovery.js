#!/usr/bin/env node
"use strict";

var api = require("../public/js/model-discovery.js");
var failed = [];

var suite = api.runSuite();
if (!suite.passed) failed.push("v0.1 suite");
suite.benchmarks.forEach(function (row) {
  if (!row.passed) failed.push("benchmark " + row.name);
});

var osc = api.datasetToCsv(api.plants.oscillator(0));
var lines = osc.split("\n");
lines.splice(8, 0, "0.28;NA;0.1");
var messy = lines.join("\n").replace(/,/g, ";").replace(/^t;/, "time;");
try {
  var parsed = api.parseCsv(messy);
  if (parsed.n < 4) failed.push("messy csv too short");
  var result = api.discover(parsed, { backend: "auto" });
  if (!result.ok || !result.best) failed.push("messy csv discover");
} catch (err) {
  failed.push("messy csv: " + err.message);
}

var round = api.discover(api.parseCsv(osc), { backend: "sparse_library" });
if (!round.best || !round.best.equations.length) failed.push("csv roundtrip");
if (!api.runBenchmark("oscillator").passed) failed.push("oscillator term recovery");

var drivenSuite = api.runDrivenSuite();
if (!drivenSuite.passed) failed.push("driven synthetic suite");
drivenSuite.benchmarks.forEach(function (row) {
  if (!row.passed) failed.push("driven " + row.name);
});

var drivenCsv = api.datasetToCsv(api.plants.driven_fir(0));
var parsedDriven = api.parseCsv(drivenCsv);
if (parsedDriven.controlNames().indexOf("envelope") < 0) failed.push("driven csv did not mark envelope as drive");
if (parsedDriven.states().indexOf("y") < 0) failed.push("driven csv missing y");
var driven = api.discover(parsedDriven, { backend: "auto" });
if (!driven.best || !(driven.best.metrics.r2 > 0.5)) failed.push("driven csv encoding r2");
if (!driven.best.kernel) failed.push("driven csv missing kernel");

var env = api.envelopeFromSamples([0, 1, 0, -1, 0, 1, 0], 100, [0, 0.05, 0.1, 0.15]);
if (env.length !== 4) failed.push("envelope length");

var oos = api.evaluate(
  api.discover(api.plants.driven_fir(0), { backend: "auto" }).model,
  api.plants.driven_fir(1),
  {}
);
if (!oos.frozen) failed.push("evaluate not frozen");
if (!(oos.best.metrics.r2 > 0.4)) failed.push("driven out-of-sample r2");
var trained = api.discover(api.plants.driven_fir(0), { backend: "auto" });
var coef0 = trained.best.equations[0].terms;
api.evaluate(trained.model, api.plants.driven_fir(2), {});
var still = trained.best.equations[0].terms;
if (JSON.stringify(coef0) !== JSON.stringify(still)) failed.push("evaluate mutated training coefficients");
if (!(trained.best.metrics.train_r2 > 0.5)) failed.push("train r2 missing");

if (failed.length) {
  console.error("model-discovery failed:\n - " + failed.join("\n - "));
  process.exit(1);
}
console.log("model-discovery ok: v0.1 + driven synthetic + ingest + robustness clean");
