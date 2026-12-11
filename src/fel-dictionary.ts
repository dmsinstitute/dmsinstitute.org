/**
 * FEL Precision Dictionary: ordinary English with an authoritative sense.
 *
 * The definition is the meaning. depends_on is extracted from already-defined
 * terms in that sentence (longest match, with light inflections). Cycles are
 * errors. Expansion substitutes definitions up to a stated depth.
 *
 * Not a knowledge graph, not Core IR, not a theorem prover, not
 * physical_validation. LLM consequence-generation is not implemented here.
 */

export const SCHEMA_ID = "dms.institute.fel_dictionary.v1";

const STOP = new Set([
  "a", "an", "the", "of", "in", "on", "at", "to", "for", "from", "by", "as",
  "or", "and", "is", "are", "was", "were", "be", "been", "being", "that",
  "which", "who", "this", "these", "those", "with", "without", "into", "onto",
  "over", "under", "not", "no", "nor", "but", "if", "then", "than", "so",
  "such", "its", "it", "one", "another", "other", "using", "used", "can",
  "may", "must", "does", "do", "did",
]);

export type Status = "draft" | "accepted";

export type Diagnostic = {
  severity: "error" | "warning";
  code: string;
  message: string;
  id: string;
};

export type DefinitionTest = {
  case: string;
  expects: "match" | "not_match";
};

export type SenseInput = {
  term: string;
  sense?: number;
  part_of_speech?: string;
  definition?: string;
  primitive?: boolean;
  examples?: string[];
  counterexamples?: string[];
  tests?: DefinitionTest[];
  notes?: string;
  status?: Status;
  version?: number;
  id?: string;
};

export type Sense = {
  id: string;
  term: string;
  sense: number;
  part_of_speech: string;
  definition: string;
  primitive: boolean;
  depends_on: string[];
  examples: string[];
  counterexamples: string[];
  tests: DefinitionTest[];
  notes: string;
  status: Status;
  version: number;
  content_sha256: string;
};

export type AxiomInput = {
  id?: string;
  text?: string;
  statement?: string;
  status?: Status;
};

export type Axiom = {
  id: string;
  text: string;
  depends_on: string[];
  status: Status;
};

export type Dictionary = {
  schema_id: string;
  entries: Sense[];
  axioms: Axiom[];
  diagnostics: Diagnostic[];
  ok: boolean;
  content_sha256: string;
  physical_validation: false;
};

export type DictionarySnapshot = {
  ok: boolean;
  origin: "kv" | "seed" | "preview";
  dictionary: Dictionary;
  physical_validation: false;
  publishedAt: number | null;
  llm: "proposer";
};

function normTerm(term: string): string {
  return term
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

export function senseId(term: string, sense: number): string {
  return `${normTerm(term)}.${sense}`;
}

function displayTerm(term: string): string {
  return term.trim().toLowerCase().replace(/_/g, " ");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stable(obj[key])}`)
    .join(",")}}`;
}

function inflections(term: string): string[] {
  const space = displayTerm(term);
  const out = new Set<string>([space, space.replace(/ /g, "_")]);
  if (space.includes(" ")) {
    if (!space.endsWith("s")) out.add(`${space}s`);
    return [...out].filter((w) => w.length > 1 && !STOP.has(w));
  }
  if (space.endsWith("y") && space.length > 3 && !/[aeiou]y$/.test(space)) {
    const stem = space.slice(0, -1);
    out.add(`${stem}ies`);
    out.add(`${stem}ied`);
    out.add(`${space}ing`);
  } else if (space.endsWith("e") && space.length > 2) {
    out.add(`${space.slice(0, -1)}ing`);
    out.add(`${space}d`);
    out.add(`${space}s`);
  } else {
    out.add(`${space}ing`);
    out.add(`${space}ed`);
    out.add(`${space}s`);
  }
  return [...out].filter((w) => w.length > 1 && !STOP.has(w));
}

function wordBoundIndex(haystack: string, needle: string, from: number): number {
  const at = haystack.indexOf(needle, from);
  if (at < 0) return -1;
  const before = at === 0 ? " " : haystack[at - 1];
  const after = at + needle.length >= haystack.length ? " " : haystack[at + needle.length];
  if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) {
    return wordBoundIndex(haystack, needle, at + 1);
  }
  return at;
}

export function extractDepends(definition: string, catalog: Sense[], selfId: string): string[] {
  const text = ` ${definition.toLowerCase()} `;
  const found: string[] = [];
  const needles: { phrase: string; id: string }[] = [];
  for (const entry of catalog) {
    if (entry.id === selfId) continue;
    for (const phrase of inflections(entry.term)) {
      needles.push({ phrase, id: entry.id });
    }
  }
  needles.sort((a, b) => b.phrase.length - a.phrase.length);
  let masked = text;
  for (const needle of needles) {
    if (found.includes(needle.id)) continue;
    if (wordBoundIndex(masked, needle.phrase, 0) < 0) continue;
    found.push(needle.id);
    masked = masked.split(needle.phrase).join(" ".repeat(needle.phrase.length));
  }
  return found;
}

export function leftoverTokens(definition: string, catalog: Sense[], selfId: string): string[] {
  const found = extractDepends(definition, catalog, selfId);
  let masked = ` ${definition.toLowerCase()} `;
  const needles = catalog
    .filter((row) => row.id !== selfId && found.includes(row.id))
    .flatMap((row) => inflections(row.term))
    .sort((a, b) => b.length - a.length);
  for (const phrase of needles) {
    masked = masked.split(phrase).join(" ".repeat(phrase.length));
  }
  const tokens = masked.match(/[a-z][a-z0-9]+/g) || [];
  return [...new Set(tokens.filter((token) => token.length > 3 && !STOP.has(token)))];
}

function cycles(entries: Sense[]): string[][] {
  const index = new Map(entries.map((row) => [row.id, row.depends_on]));
  const found: string[][] = [];
  const visiting = new Set<string>();
  const seen = new Set<string>();
  const stack: string[] = [];

  const walk = (node: string) => {
    if (seen.has(node)) return;
    if (visiting.has(node)) {
      const at = stack.indexOf(node);
      if (at >= 0) found.push([...stack.slice(at), node]);
      return;
    }
    visiting.add(node);
    stack.push(node);
    for (const dep of index.get(node) || []) {
      if (index.has(dep)) walk(dep);
    }
    stack.pop();
    visiting.delete(node);
    seen.add(node);
  };
  for (const id of index.keys()) walk(id);
  return found;
}

export function impactOfChange(entries: Sense[], id: string): {
  id: string;
  dependents: string[];
  total: number;
} {
  const dependents = dependentsOf(entries, id);
  return { id, dependents, total: dependents.length };
}

export function searchDictionary(dictionary: Dictionary, query: string, limit = 48): Sense[] {
  const needle = displayTerm(query);
  if (!needle) return dictionary.entries.slice(0, limit);
  const ranked = dictionary.entries
    .map((row) => {
      let score = 0;
      if (row.id === query || row.term === needle) score = 100;
      else if (row.term.startsWith(needle) || row.id.startsWith(needle)) score = 80;
      else if (row.term.includes(needle)) score = 55;
      else if (row.definition.toLowerCase().includes(needle)) score = 25;
      else if (row.notes.toLowerCase().includes(needle)) score = 10;
      return { row, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.row.term.localeCompare(b.row.term) || a.row.sense - b.row.sense);
  return ranked.slice(0, limit).map((item) => item.row);
}

export function resolveStatement(dictionary: Dictionary, statement: string): Sense[] {
  const ids = extractDepends(statement, dictionary.entries, "");
  return ids
    .map((id) => dictionary.entries.find((row) => row.id === id))
    .filter((row): row is Sense => Boolean(row));
}

export function toStoredEntry(entry: Sense): SenseInput {
  return {
    id: entry.id,
    term: entry.term,
    sense: entry.sense,
    part_of_speech: entry.part_of_speech,
    definition: entry.definition,
    primitive: entry.primitive,
    examples: entry.examples,
    counterexamples: entry.counterexamples,
    tests: entry.tests,
    notes: entry.notes,
    status: entry.status,
    version: entry.version,
  };
}

export function dependentsOf(entries: Sense[], id: string): string[] {
  const kids: Record<string, string[]> = {};
  for (const row of entries) {
    for (const dep of row.depends_on) {
      (kids[dep] = kids[dep] || []).push(row.id);
    }
  }
  const seen: string[] = [];
  const stack = [...(kids[id] || [])];
  while (stack.length) {
    const current = stack.pop() as string;
    if (seen.includes(current)) continue;
    seen.push(current);
    stack.push(...(kids[current] || []));
  }
  return seen;
}

export function expandDefinition(
  entries: Sense[],
  id: string,
  depth: number,
): { ok: boolean; text: string; error?: string } {
  const byId = new Map(entries.map((row) => [row.id, row]));
  const root = byId.get(id);
  if (!root) return { ok: false, text: "", error: "not_found" };
  const limit = depth < 0 ? 0 : Math.min(12, depth);

  const expand = (nodeId: string, left: number, trail: string[]): string => {
    const node = byId.get(nodeId);
    if (!node) return nodeId;
    if (node.primitive || !node.definition.trim() || left <= 0) return node.definition || node.term;
    if (trail.includes(nodeId)) return node.definition;
    const nextTrail = [...trail, nodeId];
    let text = node.definition;
    const deps = [...node.depends_on].sort((a, b) => {
      const da = byId.get(a)?.term.length || 0;
      const db = byId.get(b)?.term.length || 0;
      return db - da;
    });
    for (const depId of deps) {
      const dep = byId.get(depId);
      if (!dep) continue;
      const replacement = expand(depId, left - 1, nextTrail);
      for (const phrase of inflections(dep.term)) {
        const padded = ` ${text} `;
        const at = wordBoundIndex(padded.toLowerCase(), phrase, 0);
        if (at < 0) continue;
        const start = at - 1;
        text = text.slice(0, start) + replacement + text.slice(start + phrase.length);
        break;
      }
    }
    return text;
  };

  return { ok: true, text: expand(id, limit, []) };
}

async function hashSense(sense: Omit<Sense, "content_sha256">): Promise<string> {
  return sha256Hex(
    stable({
      id: sense.id,
      term: sense.term,
      sense: sense.sense,
      definition: sense.definition,
      primitive: sense.primitive,
      depends_on: sense.depends_on,
    }),
  );
}

export async function compileDictionary(
  payload: { entries?: SenseInput[]; axioms?: AxiomInput[] },
  previous?: Dictionary | null,
): Promise<Dictionary> {
  const diagnostics: Diagnostic[] = [];
  const raw = Array.isArray(payload.entries) ? payload.entries : [];
  const seenIds = new Set<string>();
  const draft: Sense[] = [];

  for (const row of raw) {
    const term = displayTerm(String(row.term || ""));
    if (!term) {
      diagnostics.push({
        severity: "error",
        code: "missing-term",
        message: "an entry needs a term",
        id: "",
      });
      continue;
    }
    const senseNo = Math.max(1, Number(row.sense) || 1);
    const id = senseId(term, senseNo);
    if (seenIds.has(id)) {
      diagnostics.push({
        severity: "error",
        code: "duplicate-sense",
        message: `${id} is defined twice`,
        id,
      });
      continue;
    }
    seenIds.add(id);
    const primitive = Boolean(row.primitive);
    const definition = String(row.definition || "").trim();
    if (!primitive && !definition) {
      diagnostics.push({
        severity: "error",
        code: "empty-definition",
        message: `${id} has no definition and is not a primitive`,
        id,
      });
    }
    const prev = previous?.entries.find((item) => item.id === id);
    const changed = prev
      ? prev.definition !== definition || prev.primitive !== primitive || prev.term !== term
      : true;
    draft.push({
      id,
      term,
      sense: senseNo,
      part_of_speech: String(row.part_of_speech || "").trim(),
      definition,
      primitive,
      depends_on: [],
      examples: [...(row.examples || [])].map(String),
      counterexamples: [...(row.counterexamples || [])].map(String),
      tests: [...(row.tests || [])]
        .map((item) => ({
          case: String(item.case || "").trim(),
          expects: item.expects === "match" ? "match" as const : "not_match" as const,
        }))
        .filter((item) => item.case),
      notes: String(row.notes || ""),
      status: row.status === "accepted" ? "accepted" : "draft",
      version: prev && !changed ? prev.version : (prev ? prev.version + 1 : Number(row.version) || 1),
      content_sha256: "",
    });
  }

  for (const entry of draft) {
    entry.depends_on = extractDepends(entry.definition, draft, entry.id);
    const ambiguous = new Map<string, string[]>();
    for (const depId of entry.depends_on) {
      const dep = draft.find((item) => item.id === depId);
      if (!dep) continue;
      const senses = draft.filter((item) => item.term === dep.term);
      if (senses.length > 1) {
        ambiguous.set(dep.term, senses.map((item) => item.id));
      }
    }
    for (const [term, ids] of ambiguous) {
      diagnostics.push({
        severity: "warning",
        code: "ambiguous-term",
        message: `${entry.id} uses “${term}” which has senses ${ids.join(", ")}`,
        id: entry.id,
      });
    }
  }

  for (const entry of draft) {
    entry.content_sha256 = await hashSense(entry);
  }

  for (const cycle of cycles(draft)) {
    diagnostics.push({
      severity: "error",
      code: "definitional-cycle",
      message: `definitional cycle ${cycle.join(" → ")}`,
      id: cycle[0] || "",
    });
  }

  const axioms: Axiom[] = [];
  for (const row of payload.axioms || []) {
    const text = String(row.text || row.statement || "").trim();
    if (!text) continue;
    const id = String(row.id || "").trim() || `axiom.${axioms.length + 1}`;
    const stub: Sense[] = draft;
    axioms.push({
      id,
      text,
      depends_on: extractDepends(text, stub, id),
      status: row.status === "accepted" ? "accepted" : "draft",
    });
  }

  const dictionary: Dictionary = {
    schema_id: SCHEMA_ID,
    entries: draft,
    axioms,
    diagnostics,
    ok: !diagnostics.some((row) => row.severity === "error"),
    content_sha256: "",
    physical_validation: false,
  };
  dictionary.content_sha256 = await sha256Hex(
    stable({
      schema_id: dictionary.schema_id,
      entries: dictionary.entries,
      axioms: dictionary.axioms,
    }),
  );
  return dictionary;
}

export function lookup(dictionary: Dictionary, term: string, sense?: number): Sense[] {
  const key = displayTerm(term);
  const rows = dictionary.entries.filter((row) => row.term === key || row.id === term || row.id === senseId(key, sense || 1));
  if (sense) return rows.filter((row) => row.sense === sense);
  return dictionary.entries.filter((row) => row.term === key);
}

export async function snapshotOf(
  dictionary: Dictionary,
  origin: DictionarySnapshot["origin"],
  publishedAt: number | null = null,
): Promise<DictionarySnapshot> {
  return {
    ok: dictionary.ok,
    origin,
    dictionary,
    physical_validation: false,
    publishedAt,
    llm: "proposer",
  };
}
