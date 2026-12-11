/**
 * Saved manuscripts live in KV and show up under /papers/.
 * Only the Google-gated writer may write or delete. Public papers stay public.
 * Institute papers are listed and served only to the member allowlist.
 * These are still unpublished notes, not a journal.
 */
import { forbiddenPage, loginPage, oauthConfigured, verifyAuthCookie } from "./auth";
import {
  canReadPaper,
  normalizeVisibility,
  type PaperVisibility,
} from "./members";

const INDEX_KEY = "index";
const MAX_TITLE = 200;
const MAX_BODY = 400_000;
const RESERVED = new Set(["write", "api", "index", "new"]);

export type SitePaperMeta = {
  slug: string;
  title: string;
  summary: string;
  visibility: PaperVisibility;
  createdAt: number;
  updatedAt: number;
};

export type SitePaper = SitePaperMeta & { body: string };

function asMeta(row: {
  slug: string;
  title?: unknown;
  summary?: unknown;
  visibility?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}): SitePaperMeta {
  return {
    slug: row.slug,
    title: String(row.title || "Untitled draft"),
    summary: String(row.summary || "Unpublished note."),
    visibility: normalizeVisibility(row.visibility),
    createdAt: Number(row.createdAt) || 0,
    updatedAt: Number(row.updatedAt) || 0,
  };
}

function paperKey(slug: string): string {
  return `paper:${slug}`;
}

function redirectKey(slug: string): string {
  return `redirect:${slug}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}

export function normalizeSlug(raw: string): string {
  let s = String(raw || "").trim();
  try {
    if (/^https?:\/\//i.test(s)) s = new URL(s).pathname;
  } catch {
    /* keep s */
  }
  s = s.replace(/^\/+/, "").replace(/\/+$/, "");
  if (s.toLowerCase().startsWith("papers/")) s = s.slice("papers/".length);
  s = s.replace(/\/+$/, "");
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function slugify(title: string): string {
  const base = normalizeSlug(title) || "note";
  return RESERVED.has(base) ? `${base}-note` : base;
}

function summarize(body: string): string {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\$[^$\n]+\$/g, " ")
    .replace(/^#+\s+/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Unpublished note.";
  if (text.length <= 220) return text;
  return text.slice(0, 217).replace(/\s+\S*$/, "") + "…";
}

async function requireWriter(request: Request, env: Env): Promise<Response | null> {
  if (!oauthConfigured(env)) return jsonResponse({ error: "unconfigured" }, 503);
  const session = await verifyAuthCookie(env, request.headers.get("Cookie"));
  if (!session) return jsonResponse({ error: "auth" }, 401);
  return null;
}

async function readIndex(env: Env): Promise<SitePaperMeta[]> {
  const raw = await env.PAPERS.get(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row) => row && typeof (row as { slug?: unknown }).slug === "string")
      .map((row) => asMeta(row as { slug: string }));
  } catch {
    return [];
  }
}

async function writeIndex(env: Env, rows: SitePaperMeta[]): Promise<void> {
  await env.PAPERS.put(INDEX_KEY, JSON.stringify(rows));
}

async function loadPaper(env: Env, slug: string): Promise<SitePaper | null> {
  const raw = await env.PAPERS.get(paperKey(slug));
  if (!raw) return null;
  try {
    const paper = JSON.parse(raw) as SitePaper;
    if (!paper || typeof paper.body !== "string") return null;
    return { ...paper, ...asMeta(paper) };
  } catch {
    return null;
  }
}

async function uniqueSlug(env: Env, wanted: string, keep?: string): Promise<string> {
  const taken = async (slug: string): Promise<boolean> => {
    if (RESERVED.has(slug)) return true;
    if (keep && slug === keep) return false;
    const index = await readIndex(env);
    if (index.some((row) => row.slug === slug)) return true;
    return Boolean(await loadPaper(env, slug));
  };
  if (!(await taken(wanted))) return wanted;
  for (let n = 2; n < 100; n++) {
    const candidate = `${wanted.slice(0, 56)}-${n}`;
    if (!(await taken(candidate))) return candidate;
  }
  return `${wanted}-${Date.now().toString(36)}`;
}

async function setRedirect(env: Env, from: string, to: string): Promise<void> {
  if (!from || from === to || RESERVED.has(from)) return;
  await env.PAPERS.put(redirectKey(from), JSON.stringify({ slug: to }));
}

async function loadRedirect(env: Env, slug: string): Promise<string | null> {
  const raw = await env.PAPERS.get(redirectKey(slug));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { slug?: unknown };
    const to = String(parsed.slug || "").trim();
    if (!to || to === slug || RESERVED.has(to)) return null;
    return to;
  } catch {
    return null;
  }
}

async function dropRedirectsFor(env: Env, slug: string): Promise<void> {
  await env.PAPERS.delete(redirectKey(slug));
  const listed = await env.PAPERS.list({ prefix: "redirect:" });
  for (const key of listed.keys) {
    const to = await loadRedirect(env, key.name.slice("redirect:".length));
    if (to === slug) await env.PAPERS.delete(key.name);
  }
}

async function memberEmail(request: Request, env: Env): Promise<string | null> {
  const session = await verifyAuthCookie(env, request.headers.get("Cookie"));
  return session?.email || null;
}

function listingCards(rows: SitePaperMeta[]): string {
  return rows
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((row) => {
      const when = new Date(row.updatedAt).toISOString().slice(0, 10);
      const slug = escapeHtml(row.slug);
      const members =
        row.visibility === "institute"
          ? `<span class="tag members">members-only</span>`
          : "";
      return `<div class="card paper-card" data-slug="${slug}">
        <a class="card-main" href="/papers/${slug}/">
          <div class="row1"><h3>${escapeHtml(row.title)}</h3><span class="tag no">unpublished</span>${members}</div>
          <p>${escapeHtml(row.summary || "Unpublished note.")}</p>
          <p class="why">${escapeHtml(when)}</p>
        </a>
        <div class="card-actions owner-only">
          <a href="/papers/${slug}/?edit=1">Edit</a>
        </div>
      </div>`;
    })
    .join("\n");
}

function paperPage(paper: SitePaper, opts?: { isNew?: boolean }): string {
  const isNew = Boolean(opts?.isNew);
  const institute = paper.visibility === "institute";
  const payload = JSON.stringify({
    title: paper.title,
    body: paper.body,
    slug: paper.slug,
    updatedAt: paper.updatedAt,
    visibility: paper.visibility,
    isNew,
  }).replace(/</g, "\\u003c");
  const heading = isNew ? "New paper" : paper.title;
  const description = institute
    ? "Institute members only."
    : paper.summary || "Unpublished note.";
  const robots = institute
    ? `<meta name="robots" content="noindex, nofollow">\n  `
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(heading)} · DMS Institute</title>
  ${robots}<meta name="description" content="${escapeHtml(description)}">
  <link rel="stylesheet" href="/css/site.css">
  <link rel="stylesheet" href="/css/paper-writer.css">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.18.4/dist/katex.min.css" crossorigin="anonymous">
</head>
<body>
  <header class="top">
    <a class="brand" href="/">DMS Institute</a>
    <span class="ver">draft</span>
    <span class="spacer"></span>
    <nav>
      <a href="/">Home</a>
      <a href="/fel/">FEL</a>
      <a href="/papers/" aria-current="page">Papers</a>
      <a href="/contact/">Contact</a>
      <a href="https://physide.org">PhysIDE</a>
      <a href="/science/">Science</a>
      <a href="/tools/">Tools</a>
    </nav>
  </header>
  <main class="landing paper-page">
    <div class="paper-owner-bar" id="paperOwnerBar" hidden>
      <button class="btn primary" type="button" id="btnPageEdit">Edit</button>
      <a class="btn" href="/papers/new/">New</a>
      <button class="btn" type="button" id="btnPageDelete">Delete</button>
      <span class="meta" id="pageEditStatus"></span>
    </div>
    <article class="paper writer-preview" id="paperView"></article>
    <div id="paperEditor" class="paper-inline-editor" hidden>
      <div class="paper-owner-bar">
        <button class="btn primary" type="button" id="btnPageSave">Save</button>
        <button class="btn" type="button" id="btnPageCancel">Cancel</button>
        <a class="btn" href="/papers/new/">New</a>
        <button class="btn" type="button" id="btnPageDeleteEdit">Delete</button>
        <span class="meta" id="pageSaveStatus"></span>
      </div>
      <input class="title" id="pageTitle" aria-label="Title" placeholder="Title">
      <label class="slug-row">
        <span class="slug-prefix">/papers/</span>
        <input id="pageSlug" aria-label="Page name" placeholder="page-name" spellcheck="false" autocomplete="off">
        <span class="slug-suffix">/</span>
      </label>
      <label class="vis-row">
        <input type="checkbox" id="pageInstituteOnly">
        <span>Institute members only</span>
      </label>
      <div class="writer-split" id="pageSplit">
        <textarea id="pageBody" spellcheck="true" placeholder="Markdown. $x$ inline, $$…$$ displayed."></textarea>
        <div class="writer-preview" id="pagePreview"></div>
      </div>
    </div>
  </main>
  <script type="application/json" id="paperData">${payload}</script>
  <script src="https://cdn.jsdelivr.net/npm/katex@0.18.4/dist/katex.min.js" crossorigin="anonymous"></script>
  <script src="/js/md-tex.js"></script>
  <script src="/js/papers-edit.js"></script>
</body>
</html>`;
}

async function savePaper(request: Request, env: Env): Promise<Response> {
  const gated = await requireWriter(request, env);
  if (gated) return gated;
  let payload: {
    title?: unknown;
    body?: unknown;
    slug?: unknown;
    previousSlug?: unknown;
    visibility?: unknown;
  };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const title = String(payload.title || "").trim().slice(0, MAX_TITLE) || "Untitled draft";
  const body = String(payload.body || "");
  if (body.length > MAX_BODY) return jsonResponse({ error: "too_large" }, 413);
  const previous = normalizeSlug(String(payload.previousSlug || ""));
  const requested = normalizeSlug(String(payload.slug || ""));
  if (requested && RESERVED.has(requested)) {
    return jsonResponse({ error: "reserved" }, 409);
  }
  const wanted = requested || slugify(title);
  if (RESERVED.has(wanted)) return jsonResponse({ error: "reserved" }, 409);
  let keep = previous && !RESERVED.has(previous) ? previous : "";
  if (keep && !(await loadPaper(env, keep))) keep = "";
  const slug = await uniqueSlug(env, wanted, keep || undefined);
  const now = Date.now();
  const source = (keep && keep !== slug ? await loadPaper(env, keep) : null) || (await loadPaper(env, slug));
  const visibility: PaperVisibility =
    payload.visibility === undefined || payload.visibility === null || payload.visibility === ""
      ? source
        ? source.visibility
        : "public"
      : normalizeVisibility(payload.visibility);
  const paper: SitePaper = {
    slug,
    title,
    body,
    summary: summarize(body),
    visibility,
    createdAt: source?.createdAt || now,
    updatedAt: now,
  };
  await env.PAPERS.put(paperKey(slug), JSON.stringify(paper));
  await env.PAPERS.delete(redirectKey(slug));
  if (keep && keep !== slug) {
    await env.PAPERS.delete(paperKey(keep));
    await setRedirect(env, keep, slug);
  }
  const index = await readIndex(env);
  const next = index.filter((row) => row.slug !== slug && row.slug !== keep);
  next.push({
    slug: paper.slug,
    title: paper.title,
    summary: paper.summary,
    visibility: paper.visibility,
    createdAt: paper.createdAt,
    updatedAt: paper.updatedAt,
  });
  await writeIndex(env, next);
  return jsonResponse({
    ok: true,
    slug: paper.slug,
    title: paper.title,
    url: `/papers/${paper.slug}/`,
    visibility: paper.visibility,
    updatedAt: paper.updatedAt,
  });
}

async function removePaper(request: Request, env: Env, rawSlug: string): Promise<Response> {
  const gated = await requireWriter(request, env);
  if (gated) return gated;
  const slug = normalizeSlug(rawSlug);
  if (!slug || RESERVED.has(slug)) return jsonResponse({ error: "invalid_slug" }, 400);
  await env.PAPERS.delete(paperKey(slug));
  await dropRedirectsFor(env, slug);
  const index = await readIndex(env);
  await writeIndex(
    env,
    index.filter((row) => row.slug !== slug),
  );
  return jsonResponse({ ok: true, slug });
}

function paperSlugFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/papers\/([^/]+)\/?$/);
  if (!match) return null;
  const slug = decodeURIComponent(match[1]);
  if (!slug || RESERVED.has(slug) || slug === "index.html") return null;
  return slug;
}

function apiPaperSlug(pathname: string): string | null {
  const match = pathname.match(/^\/api\/papers\/([^/]+)\/?$/);
  if (!match) return null;
  const slug = decodeURIComponent(match[1]);
  return slug || null;
}

async function serveListing(request: Request, env: Env): Promise<Response> {
  const asset = await env.ASSETS.fetch(request);
  const html = await asset.text();
  const rows = await readIndex(env);
  const email = await memberEmail(request, env);
  const visible = rows.filter((row) => canReadPaper(row.visibility, email, env.INSTITUTE_MEMBER_EMAILS));
  const cards =
    listingCards(visible) ||
    (email
      ? ""
      : `<p class="mutetext">No public drafts. Sign in to see institute papers.</p>`);
  const injected = html.replace("<!--SITE_PAPERS-->", cards);
  const headers = new Headers(asset.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "private, no-store");
  headers.set("cdn-cache-control", "no-store");
  headers.set("vary", "Cookie");
  return new Response(injected, { status: asset.status, headers });
}

async function servePaper(
  request: Request,
  env: Env,
  slug: string,
): Promise<Response | null> {
  const asset = await env.ASSETS.fetch(request);
  if (asset.status === 200) return asset;
  const paper = await loadPaper(env, slug);
  if (paper) {
    const email = await memberEmail(request, env);
    if (!canReadPaper(paper.visibility, email, env.INSTITUTE_MEMBER_EMAILS)) {
      const url = new URL(request.url);
      if ((url.searchParams.get("error") || "").trim() === "forbidden") {
        return forbiddenPage();
      }
      return loginPage("", {
        next: `/papers/${slug}/`,
        reason: "institute_paper",
      });
    }
    const institute = paper.visibility === "institute";
    const headers: Record<string, string> = {
      "content-type": "text/html; charset=utf-8",
      "cache-control": institute ? "private, no-store" : "public, max-age=30",
    };
    if (institute) {
      headers["cdn-cache-control"] = "no-store";
      headers["x-robots-tag"] = "noindex, nofollow";
    }
    return new Response(paperPage(paper), {
      status: 200,
      headers,
    });
  }
  const to = await loadRedirect(env, slug);
  if (!to) return null;
  const dest = new URL(request.url);
  dest.pathname = `/papers/${to}/`;
  return Response.redirect(dest.toString(), 301);
}

export async function handlePapers(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (!env.PAPERS) return null;
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/papers" && request.method === "POST") {
    return savePaper(request, env);
  }
  const apiSlug = apiPaperSlug(path);
  if (apiSlug && request.method === "DELETE") {
    return removePaper(request, env, apiSlug);
  }
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  if (path === "/papers" || path === "/papers/" || path === "/papers/index.html") {
    return serveListing(request, env);
  }
  if (path === "/papers/new" || path === "/papers/new/") {
    return new Response(
      paperPage(
        {
          slug: "",
          title: "",
          body: "",
          summary: "",
          visibility: "public",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        { isNew: true },
      ),
      {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "private, no-store",
        },
      },
    );
  }
  const slug = paperSlugFromPath(path);
  if (!slug) return null;
  return servePaper(request, env, slug);
}
