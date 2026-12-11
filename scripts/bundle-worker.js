#!/usr/bin/env node
/**
 * Bundle public/ + src/ into a single Worker module for API deploy
 * when wrangler is not logged in on this machine.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const publicDir = path.join(root, "public");
const files = {};

function mime(rel) {
  if (rel.endsWith(".css")) return "text/css; charset=utf-8";
  if (rel.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (rel.endsWith(".svg")) return "image/svg+xml";
  if (rel.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "text/html; charset=utf-8";
}

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    if (name === "_headers") continue;
    const rel = "/" + path.relative(publicDir, full).split(path.sep).join("/");
    files[rel] = {
      body: fs.readFileSync(full, "utf8"),
      type: mime(rel),
    };
    if (name === "index.html") {
      const dirPath = rel === "/index.html" ? "/" : rel.slice(0, -"index.html".length);
      files[dirPath] = files[rel];
    }
  }
}

walk(publicDir);

const esbuildBin = path.join(root, "node_modules", "esbuild", "bin", "esbuild");
const bundledPath = "/tmp/dmsinstitute-core.js";
const esbuild = spawnSync(
  esbuildBin,
  [
    path.join(root, "src", "index.ts"),
    "--bundle",
    "--format=esm",
    "--platform=browser",
    `--outfile=${bundledPath}`,
  ],
  { encoding: "utf8" },
);
if (esbuild.status !== 0) {
  console.error(esbuild.stderr || esbuild.stdout);
  process.exit(esbuild.status || 1);
}

const core = fs
  .readFileSync(bundledPath, "utf8")
  .replace(/export\s*\{[\s\S]*as\s+default\s*\}\s*;?\s*$/, "")
  .replace(/\bvar index_default = /, "var __worker = ")
  .replace(/export default /, "const __worker = ");

const worker = `const FILES = ${JSON.stringify(files)};
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
};
const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    let path = url.pathname;
    if (path !== "/" && path.endsWith("/")) {
      const trimmed = path.slice(0, -1);
      if (FILES[path] === undefined && FILES[trimmed]) {
        url.pathname = trimmed;
        return Response.redirect(url.toString(), 301);
      }
    }
    const file = FILES[path] || FILES["/404.html"];
    const status = FILES[path] ? 200 : 404;
    return new Response(file.body, {
      status,
      headers: {
        "content-type": file.type,
        "cache-control": status === 404 ? "no-store" : "public, max-age=300",
        ...SECURITY,
      },
    });
  },
};
${core}
export default {
  async fetch(request, env, ctx) {
    return __worker.fetch(request, { ...env, ASSETS }, ctx);
  },
};
`;

const outJs = "/tmp/dmsinstitute-worker.js";
const outB64 = "/tmp/dmsinstitute-worker.b64";
fs.writeFileSync(outJs, worker);
fs.writeFileSync(outB64, Buffer.from(worker).toString("base64"));
console.log(
  JSON.stringify(
    {
      files: Object.keys(files),
      bytes: Buffer.byteLength(worker),
      b64: fs.statSync(outB64).size,
    },
    null,
    2,
  ),
);
