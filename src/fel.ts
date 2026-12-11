/**
 * Precision Dictionary API. Public lookup; Google-gated write.
 * KV key fel:dictionary. Empty KV compiles public/fel/dictionary.json.
 * Not a theorem prover. Not physical_validation.
 */
import { oauthConfigured, safeEqual, verifyAuthCookie } from "./auth";
import {
  compileDictionary,
  dependentsOf,
  expandDefinition,
  impactOfChange,
  leftoverTokens,
  lookup,
  resolveStatement,
  searchDictionary,
  senseId,
  snapshotOf,
  toStoredEntry,
  type AxiomInput,
  type Dictionary,
  type SenseInput,
} from "./fel-dictionary";
import {
  checkProof,
  kernelReport,
  LLM_INSTRUCTIONS,
  parseLeanEnglish,
  type Proof,
} from "./fel-lean";

const KV_KEY = "fel:dictionary";
const KV_PROPOSALS = "fel:proposals";
const MAX_DRAFT_BYTES = 100_000;
const MAX_DRAFT_ENTRIES = 20;

type Stored = {
  entries: SenseInput[];
  axioms: AxiomInput[];
  publishedAt: number | null;
};

type Proposal = {
  id: string;
  at: number;
  note: string;
  entries: SenseInput[];
  axioms: AxiomInput[];
  status: "pending" | "applied" | "rejected";
};

function json(
  data: unknown,
  status = 200,
  opts?: { public?: boolean },
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": opts?.public ? "public, max-age=15" : "private, no-store",
  };
  if (opts?.public) headers["access-control-allow-origin"] = "*";
  return new Response(JSON.stringify(data), { status, headers });
}

function writeToken(env: Env): string {
  return (env.FEL_WRITE_TOKEN || "").trim();
}

function tokenConfigured(env: Env): boolean {
  const token = writeToken(env);
  return token.length >= 16 && token.toLowerCase() !== "unset";
}

async function requireWriter(request: Request, env: Env): Promise<Response | null> {
  const auth = request.headers.get("Authorization") || "";
  if (tokenConfigured(env) && /^bearer\s+/i.test(auth)) {
    const got = auth.replace(/^bearer\s+/i, "").trim();
    if (safeEqual(got, writeToken(env))) return null;
    return json({ error: "auth" }, 401);
  }
  if (!oauthConfigured(env)) return json({ error: "unconfigured" }, 503);
  const session = await verifyAuthCookie(env, request.headers.get("Cookie"));
  if (!session) return json({ error: "auth" }, 401);
  return null;
}

function isFelDictionaryPage(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/fel") return true;
  const match = path.match(/^\/fel\/([^/]+)(?:\/(\d+))?$/);
  if (!match) return false;
  const slug = match[1].toLowerCase();
  if (slug === "edit" || slug === "llm") return false;
  if (/\.(json|fel|js|css|html|map|txt)$/i.test(slug)) return false;
  return true;
}

async function loadSeed(env: Env, origin: string): Promise<Stored> {
  const res = await env.ASSETS.fetch(new Request(`${origin}/fel/dictionary.json`));
  if (!res.ok) return { entries: [], axioms: [], publishedAt: null };
  const data = (await res.json()) as { entries?: SenseInput[]; axioms?: AxiomInput[] };
  return {
    entries: data.entries ?? [],
    axioms: data.axioms ?? [],
    publishedAt: null,
  };
}

async function loadStored(env: Env, origin: string): Promise<{ stored: Stored; origin: "kv" | "seed" }> {
  const raw = await env.PAPERS.get(KV_KEY);
  if (!raw) return { stored: await loadSeed(env, origin), origin: "seed" };
  try {
    const parsed = JSON.parse(raw) as Stored;
    if (!Array.isArray(parsed.entries)) {
      return { stored: await loadSeed(env, origin), origin: "seed" };
    }
    return {
      stored: {
        entries: parsed.entries,
        axioms: parsed.axioms ?? [],
        publishedAt: parsed.publishedAt ?? null,
      },
      origin: "kv",
    };
  } catch {
    return { stored: await loadSeed(env, origin), origin: "seed" };
  }
}

async function compiled(
  stored: Stored,
  origin: "kv" | "seed" | "preview",
  previous?: Dictionary | null,
) {
  const dictionary = await compileDictionary(
    { entries: stored.entries, axioms: stored.axioms },
    previous,
  );
  return snapshotWithKernel(dictionary, origin, stored.publishedAt);
}

async function snapshotWithKernel(
  dictionary: Dictionary,
  origin: "kv" | "seed" | "preview",
  publishedAt: number | null,
) {
  const snap = await snapshotOf(dictionary, origin, publishedAt);
  return { ...snap, kernel: kernelReport(dictionary) };
}

function storedId(row: SenseInput): string {
  return row.id || senseId(String(row.term || ""), Math.max(1, Number(row.sense) || 1));
}

function mergeDrafts(
  current: SenseInput[],
  incoming: SenseInput[],
): { entries: SenseInput[]; refused: { id: string; reason: string }[]; applied: string[] } {
  const entries = current.map((row) => ({ ...row }));
  const refused: { id: string; reason: string }[] = [];
  const applied: string[] = [];
  for (const row of incoming) {
    const term = String(row.term || "").trim();
    if (!term) {
      refused.push({ id: "", reason: "missing term" });
      continue;
    }
    const id = senseId(term, Math.max(1, Number(row.sense) || 1));
    const idx = entries.findIndex((item) => storedId(item) === id);
    const next: SenseInput = {
      ...row,
      term,
      sense: Math.max(1, Number(row.sense) || 1),
      status: "draft",
      id,
    };
    if (idx < 0) {
      entries.push(next);
      applied.push(id);
      continue;
    }
    const prev = entries[idx];
    if (prev.status === "accepted") {
      const definitionChanged =
        String(prev.definition || "") !== String(row.definition || "") ||
        Boolean(prev.primitive) !== Boolean(row.primitive);
      if (definitionChanged) {
        refused.push({
          id,
          reason: "accepted definitions cannot be changed via draft; POST /api/fel/propose",
        });
        continue;
      }
      entries[idx] = {
        ...prev,
        notes: row.notes ?? prev.notes,
        examples: row.examples ?? prev.examples,
        counterexamples: row.counterexamples ?? prev.counterexamples,
        tests: row.tests ?? prev.tests,
      };
      applied.push(id);
      continue;
    }
    entries[idx] = { ...prev, ...next, status: "draft" };
    applied.push(id);
  }
  return { entries, refused, applied };
}

async function loadProposals(env: Env): Promise<Proposal[]> {
  const raw = await env.PAPERS.get(KV_PROPOSALS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Proposal[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function bodyTooLarge(value: unknown): boolean {
  return JSON.stringify(value).length > MAX_DRAFT_BYTES;
}

function findEntry(dictionary: Dictionary, raw: string, sense?: number) {
  const decoded = decodeURIComponent(raw);
  const byId = dictionary.entries.find((row) => row.id === decoded);
  if (byId && (sense == null || byId.sense === sense)) return [byId];
  return lookup(dictionary, decoded, sense);
}

function undefinedByEntry(dictionary: Dictionary) {
  return Object.fromEntries(
    dictionary.entries.map((row) => [
      row.id,
      leftoverTokens(row.definition, dictionary.entries, row.id),
    ]),
  );
}

export async function handleFel(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path.startsWith("/api/fel") && request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
      },
    });
  }

  if (path === "/api/fel" && (request.method === "GET" || request.method === "HEAD")) {
    const loaded = await loadStored(env, url.origin);
    return json(await compiled(loaded.stored, loaded.origin), 200, { public: true });
  }

  if (path === "/api/fel/instructions" && request.method === "GET") {
    return json(LLM_INSTRUCTIONS, 200, { public: true });
  }

  if (path === "/api/fel/kernel" && request.method === "GET") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const report = kernelReport(dictionary);
    const id = (url.searchParams.get("id") || "").trim();
    if (!id) return json(report, 200, { public: true });
    return json(
      {
        ...report,
        obligations: report.obligations.filter((row) => row.id.startsWith(id)),
      },
      200,
      { public: true },
    );
  }

  if (path === "/api/fel/kernel/check" && request.method === "POST") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const body = (await request.json().catch(() => ({}))) as {
      proof?: Proof;
      text?: string;
    };
    let proof = body.proof;
    if (!proof && body.text) {
      const parsed = parseLeanEnglish(body.text);
      if (!parsed.ok || !parsed.proof) {
        return json({ error: parsed.error || "parse" }, 400, { public: true });
      }
      proof = parsed.proof;
    }
    if (!proof) return json({ error: "proof or text required" }, 400, { public: true });
    return json(checkProof(dictionary, proof), 200, { public: true });
  }

  if (path === "/api/fel/draft" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { entries?: SenseInput[]; note?: string };
    if (bodyTooLarge(body)) return json({ error: "payload too large" }, 413, { public: true });
    const incoming = Array.isArray(body.entries) ? body.entries.slice(0, MAX_DRAFT_ENTRIES) : [];
    if (!incoming.length) return json({ error: "entries required" }, 400, { public: true });
    const loaded = await loadStored(env, url.origin);
    const previous = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const merged = mergeDrafts(loaded.stored.entries, incoming);
    if (!merged.applied.length) {
      return json({ ok: false, refused: merged.refused, applied: [] }, 409, { public: true });
    }
    const dictionary = await compileDictionary(
      { entries: merged.entries, axioms: loaded.stored.axioms },
      previous,
    );
    if (!dictionary.ok) {
      return json(
        {
          ok: false,
          refused: merged.refused,
          applied: [],
          diagnostics: dictionary.diagnostics,
          snapshot: await snapshotWithKernel(dictionary, "preview", null),
        },
        409,
        { public: true },
      );
    }
    const stored: Stored = {
      entries: dictionary.entries.map(toStoredEntry),
      axioms: loaded.stored.axioms,
      publishedAt: Date.now(),
    };
    await env.PAPERS.put(KV_KEY, JSON.stringify(stored));
    return json(
      {
        ok: true,
        applied: merged.applied,
        refused: merged.refused,
        note: body.note || "",
        snapshot: await snapshotWithKernel(dictionary, "kv", stored.publishedAt),
      },
      200,
      { public: true },
    );
  }

  if (path === "/api/fel/propose" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      entries?: SenseInput[];
      axioms?: AxiomInput[];
      note?: string;
    };
    if (bodyTooLarge(body)) return json({ error: "payload too large" }, 413, { public: true });
    const entries = Array.isArray(body.entries) ? body.entries : [];
    const axioms = Array.isArray(body.axioms) ? body.axioms : [];
    if (!entries.length && !axioms.length) {
      return json({ error: "entries or axioms required" }, 400, { public: true });
    }
    const rows = await loadProposals(env);
    const proposal: Proposal = {
      id: `p_${Date.now().toString(36)}_${rows.length}`,
      at: Date.now(),
      note: String(body.note || "").slice(0, 2000),
      entries,
      axioms,
      status: "pending",
    };
    const next = [...rows.filter((row) => row.status === "pending"), proposal].slice(-40);
    await env.PAPERS.put(KV_PROPOSALS, JSON.stringify(next));
    return json({ ok: true, proposal }, 200, { public: true });
  }

  if (path === "/api/fel/proposals" && request.method === "GET") {
    return json({ proposals: await loadProposals(env) }, 200, { public: true });
  }

  const proposalAct = path.match(/^\/api\/fel\/proposals\/([^/]+)\/(apply|reject)$/);
  if (proposalAct && request.method === "POST") {
    const denied = await requireWriter(request, env);
    if (denied) return denied;
    const rows = await loadProposals(env);
    const item = rows.find((row) => row.id === decodeURIComponent(proposalAct[1]));
    if (!item) return json({ error: "not found" }, 404);
    if (proposalAct[2] === "reject") {
      item.status = "rejected";
      await env.PAPERS.put(KV_PROPOSALS, JSON.stringify(rows));
      return json({ ok: true, proposal: item });
    }
    const loaded = await loadStored(env, url.origin);
    const previous = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const byId = new Map(loaded.stored.entries.map((row) => [storedId(row), row]));
    for (const row of item.entries) byId.set(storedId(row), row);
    const axioms = item.axioms.length ? item.axioms : loaded.stored.axioms;
    const dictionary = await compileDictionary(
      { entries: [...byId.values()], axioms },
      previous,
    );
    const stored: Stored = {
      entries: dictionary.entries.map(toStoredEntry),
      axioms: dictionary.axioms.map((row) => ({ id: row.id, text: row.text, status: row.status })),
      publishedAt: Date.now(),
    };
    await env.PAPERS.put(KV_KEY, JSON.stringify(stored));
    item.status = "applied";
    await env.PAPERS.put(KV_PROPOSALS, JSON.stringify(rows));
    const changed = dictionary.entries
      .filter((row) => {
        const prev = previous.entries.find((entry) => entry.id === row.id);
        return !prev || prev.definition !== row.definition || prev.primitive !== row.primitive;
      })
      .map((row) => impactOfChange(previous.entries, row.id));
    return json({
      ok: dictionary.ok,
      proposal: item,
      impact: changed,
      snapshot: await snapshotWithKernel(dictionary, "kv", stored.publishedAt),
    });
  }

  const searchMatch = path === "/api/fel/search";
  if (searchMatch && request.method === "GET") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const q = url.searchParams.get("q") || "";
    return json(
      {
        schema: dictionary.schema_id,
        query: q,
        entries: searchDictionary(dictionary, q),
      },
      200,
      { public: true },
    );
  }

  const defMatch = path.match(/^\/api\/fel\/definition\/([^/]+)(?:\/(\d+))?$/);
  if (defMatch && request.method === "GET") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const sense = defMatch[2] ? Number(defMatch[2]) : undefined;
    const hits = findEntry(dictionary, defMatch[1], Number.isFinite(sense) ? sense : undefined);
    if (!hits.length) return json({ error: "not found" }, 404, { public: true });
    return json(
      {
        schema: dictionary.schema_id,
        term: hits[0].term,
        ambiguous: sense == null && hits.length > 1,
        entries: hits,
        publishedAt: loaded.stored.publishedAt,
      },
      200,
      { public: true },
    );
  }

  if (defMatch && request.method === "PUT") {
    const denied = await requireWriter(request, env);
    if (denied) return denied;
    const loaded = await loadStored(env, url.origin);
    const previous = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const senseNo = defMatch[2] ? Number(defMatch[2]) : 1;
    const term = decodeURIComponent(defMatch[1]).replace(/_/g, " ");
    const body = (await request.json()) as SenseInput;
    const targetId = senseId(term, senseNo);
    const nextEntries = loaded.stored.entries.filter((row) => {
      const id = row.id || senseId(String(row.term || ""), Math.max(1, Number(row.sense) || 1));
      return id !== targetId;
    });
    nextEntries.push({
      ...body,
      term: body.term || term,
      sense: senseNo,
    });
    const dictionary = await compileDictionary(
      { entries: nextEntries, axioms: loaded.stored.axioms },
      previous,
    );
    const stored: Stored = {
      entries: dictionary.entries.map(toStoredEntry),
      axioms: loaded.stored.axioms,
      publishedAt: Date.now(),
    };
    await env.PAPERS.put(KV_KEY, JSON.stringify(stored));
    const hit = lookup(dictionary, term, senseNo)[0];
    return json({
      ok: dictionary.ok,
      impact: hit ? impactOfChange(previous.entries, hit.id) : { id: "", dependents: [], total: 0 },
      snapshot: await snapshotWithKernel(dictionary, "kv", stored.publishedAt),
    });
  }

  const expandMatch = path.match(/^\/api\/fel\/expand\/([^/]+)$/);
  if (expandMatch && request.method === "GET") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const hits = findEntry(dictionary, expandMatch[1]);
    if (!hits.length) return json({ error: "not found" }, 404, { public: true });
    const full = url.searchParams.get("full") === "true";
    const depthRaw = url.searchParams.get("depth");
    const depth = full ? 12 : depthRaw == null ? 1 : Number(depthRaw);
    const expanded = expandDefinition(dictionary.entries, hits[0].id, Number.isFinite(depth) ? depth : 1);
    return json(
      {
        id: hits[0].id,
        depth: full ? "full" : expanded.ok ? Math.min(12, Math.max(0, depth)) : depth,
        ...expanded,
      },
      200,
      { public: true },
    );
  }

  const depMatch = path.match(/^\/api\/fel\/(dependencies|dependents)\/([^/]+)$/);
  if (depMatch && request.method === "GET") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const hits = findEntry(dictionary, depMatch[2]);
    if (!hits.length) return json({ error: "not found" }, 404, { public: true });
    const entry = hits[0];
    if (depMatch[1] === "dependencies") {
      return json({ id: entry.id, depends_on: entry.depends_on }, 200, { public: true });
    }
    const dependents = dependentsOf(dictionary.entries, entry.id);
    return json(
      { id: entry.id, dependents, total: dependents.length },
      200,
      { public: true },
    );
  }

  if (path === "/api/fel/check" && request.method === "POST") {
    const loaded = await loadStored(env, url.origin);
    const previous = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const body = (await request.json()) as { entries?: SenseInput[]; axioms?: AxiomInput[] };
    const dictionary = await compileDictionary(
      { entries: body.entries ?? [], axioms: body.axioms ?? [] },
      previous,
    );
    const changed = dictionary.entries
      .filter((row) => {
        const prev = previous.entries.find((item) => item.id === row.id);
        return !prev || prev.definition !== row.definition || prev.primitive !== row.primitive;
      })
      .map((row) => impactOfChange(previous.entries, row.id));
    return json({
      ok: dictionary.ok,
      diagnostics: dictionary.diagnostics,
      undefined_terms: undefinedByEntry(dictionary),
      impact: changed,
      snapshot: await snapshotWithKernel(dictionary, "preview", null),
    }, 200, { public: true });
  }

  if (path === "/api/fel/publish" && request.method === "POST") {
    const denied = await requireWriter(request, env);
    if (denied) return denied;
    const loaded = await loadStored(env, url.origin);
    const previous = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const body = (await request.json()) as { entries?: SenseInput[]; axioms?: AxiomInput[] };
    const dictionary = await compileDictionary(
      { entries: body.entries ?? [], axioms: body.axioms ?? loaded.stored.axioms },
      previous,
    );
    const stored: Stored = {
      entries: dictionary.entries.map(toStoredEntry),
      axioms: dictionary.axioms.map((row) => ({
        id: row.id,
        text: row.text,
        status: row.status,
      })),
      publishedAt: Date.now(),
    };
    await env.PAPERS.put(KV_KEY, JSON.stringify(stored));
    const changed = dictionary.entries
      .filter((row) => {
        const prev = previous.entries.find((item) => item.id === row.id);
        return !prev || prev.definition !== row.definition || prev.primitive !== row.primitive;
      })
      .map((row) => impactOfChange(previous.entries, row.id));
    return json({
      ok: dictionary.ok,
      publishedAt: stored.publishedAt,
      diagnostics: dictionary.diagnostics,
      impact: changed,
      snapshot: await snapshotWithKernel(dictionary, "kv", stored.publishedAt),
    });
  }

  if (path === "/api/fel/reset" && request.method === "POST") {
    const denied = await requireWriter(request, env);
    if (denied) return denied;
    await env.PAPERS.delete(KV_KEY);
    const seed = await loadSeed(env, url.origin);
    return json({
      ok: true,
      reset: true,
      snapshot: await compiled(seed, "seed"),
    });
  }

  if (path === "/api/fel/infer" && request.method === "POST") {
    const loaded = await loadStored(env, url.origin);
    const dictionary = await compileDictionary({
      entries: loaded.stored.entries,
      axioms: loaded.stored.axioms,
    });
    const body = (await request.json().catch(() => ({}))) as { statement?: string; id?: string };
    const statement = String(body.statement || "").trim();
    const focus = body.id ? findEntry(dictionary, body.id)[0] : undefined;
    const resolved = statement
      ? resolveStatement(dictionary, statement)
      : focus
        ? [focus, ...focus.depends_on.map((id) => dictionary.entries.find((row) => row.id === id)!).filter(Boolean)]
        : [];
    const expansions = resolved.map((row) => ({
      id: row.id,
      definition: row.definition,
      depth1: expandDefinition(dictionary.entries, row.id, 1),
      depth3: expandDefinition(dictionary.entries, row.id, 3),
      full: expandDefinition(dictionary.entries, row.id, 12),
    }));
    const resolvedIds = new Set(resolved.map((row) => row.id));
    const axioms = dictionary.axioms.filter(
      (row) => row.depends_on.some((id) => resolvedIds.has(id)) || (focus && row.depends_on.includes(focus.id)),
    );
    return json(
      {
        llm: "proposer",
        kernel: kernelReport(dictionary),
        physical_validation: false,
        statement: statement || focus?.definition || "",
        resolved,
        expansions,
        axioms,
        undefined_terms: leftoverTokens(statement || focus?.definition || "", dictionary.entries, focus?.id || ""),
        note: "Retrieve FEL senses, then submit a proof to /api/fel/kernel/check. Expansion is not a proof.",
      },
      200,
      { public: true },
    );
  }

  if (
    (request.method === "GET" || request.method === "HEAD") &&
    isFelDictionaryPage(path)
  ) {
    return env.ASSETS.fetch(new Request(new URL("/fel/app.html", url.origin)));
  }

  return null;
}
