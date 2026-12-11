#!/usr/bin/env node
// Set papers to members-only ("institute") or public in the live PAPERS KV.
// Updates both paper:<slug> and the index, the same two records the writer updates.
//
//   node scripts/set-paper-visibility.mjs                  # list papers and their visibility
//   node scripts/set-paper-visibility.mjs institute a b    # dry run: show what would change
//   node scripts/set-paper-visibility.mjs institute a b --apply
//   node scripts/set-paper-visibility.mjs institute --all --apply
//
// Same effect as ticking "Institute members only" on each paper in the writer.
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const all = args.includes("--all");
const rest = args.filter((a) => !a.startsWith("--"));
const [target, ...slugs] = rest;

function kv(...cmd) {
  return execFileSync("npx", ["wrangler", "kv", "key", ...cmd, "--binding", "PAPERS", "--remote"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}
const get = (key) => kv("get", key);
const put = (key, value) => kv("put", key, value);

const index = JSON.parse(get("index"));
const vis = (row) => (String(row.visibility ?? "").toLowerCase() === "institute" ? "institute" : "public");

if (!target) {
  for (const row of index) console.log(`${vis(row).padEnd(9)}  ${row.slug}  (${row.title})`);
  process.exit(0);
}
if (target !== "institute" && target !== "public") {
  console.error('First argument must be "institute" or "public".');
  process.exit(1);
}
const chosen = all ? index.map((r) => r.slug) : slugs;
const unknown = chosen.filter((s) => !index.some((r) => r.slug === s));
if (unknown.length) {
  console.error(`Not in the index: ${unknown.join(", ")}`);
  process.exit(1);
}
const changing = index.filter((r) => chosen.includes(r.slug) && vis(r) !== target);
if (!changing.length) {
  console.log("Nothing to change.");
  process.exit(0);
}
for (const r of changing) console.log(`${vis(r)} -> ${target}  ${r.slug}`);
if (!apply) {
  console.log("\nDry run. Add --apply to write these changes.");
  process.exit(0);
}
for (const r of changing) {
  const paper = JSON.parse(get(`paper:${r.slug}`));
  paper.visibility = target;
  put(`paper:${r.slug}`, JSON.stringify(paper));
  r.visibility = target;
}
put("index", JSON.stringify(index));
console.log(`Updated ${changing.length} paper(s).`);
