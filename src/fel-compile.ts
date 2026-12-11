/**
 * Institute-subset FEL compiler for the public world model.
 *
 * Parses module / primitive|axiom|theorem|observation|concept blocks.
 * A plain English sentence in a block is the definition (not a DAG edge).
 * Optional `means:` is still accepted. Classifications are `a X.` / `an X.`,
 * plus `depends on` and `something …` for extra references.
 *
 * This is not the Franklin engineering Core IR, not a Lean proof, and not
 * physical_validation. Lean stubs are emitted; the toolchain is absent here.
 */

export const SCHEMA_ID = "dms.institute.fel_world.v1";

export const CONCEPT_KINDS = [
  "primitive",
  "axiom",
  "definition",
  "theorem",
  "observation",
] as const;

export type ConceptKind = (typeof CONCEPT_KINDS)[number];

export const REQUIRED_SEED = [
  "causality",
  "signal",
  "communication",
  "information",
  "specified_information",
  "problem_solving",
  "causal_relation",
  "learning",
] as const;

const SKIP_SYMBOLS = new Set([
  "is_a",
  "has",
  "has_count",
  "instance_of",
  "part_of",
  "represents",
  "times",
  "property_of",
  "approximately",
  "into",
  "to",
  "from",
  "with",
  "on",
  "in",
  "for",
  "has_port",
  "obeys",
  "has_range",
  "connects",
  "depends_on",
  "transmitted",
  "sent",
  "using",
  "toward",
  "causes",
  "enables",
  "prevents",
  "something",
  "that",
]);

const FILLER = new Set([
  "a",
  "an",
  "the",
  "of",
  "its",
  "that",
  "which",
  "is",
  "are",
  "with",
]);

const BLOCK = new RegExp(
  String.raw`^(module|primitive|axiom|theorem|observation|concept|means|constraint)\b(.*)$`,
  "i",
);

export type Diagnostic = {
  severity: "error" | "warning";
  code: string;
  message: string;
  concept_id: string;
};

export type FormalPattern = {
  text: string;
  is_a: string[];
  refs: string[];
};

export type Concept = {
  id: string;
  name: string;
  fel_definition: string;
  kind: ConceptKind;
  dependencies: string[];
  constraints: string[];
  formal_expression: {
    kind: "institute_ast";
    symbol: string;
    concept_kind: ConceptKind;
    patterns: FormalPattern[];
  };
  lean_representation: string;
  lean_status: string;
  review_flag: boolean;
  review_reason: string;
  revision: number;
  content_sha256: string;
  parse_ok: boolean;
  unresolved: string[];
  source: string;
  line: number;
  module: string;
};

export type WorldModel = {
  schema_id: string;
  id: string;
  name: string;
  source: string;
  concepts: Concept[];
  diagnostics: Diagnostic[];
  content_sha256: string;
  physical_validation: false;
  lean_status: string;
  lean_source: string;
  revision: number;
  ok: boolean;
};

export type LayoutNode = {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
  depth: number;
  review_flag: boolean;
  unresolved: string[];
};

export type Layout = {
  model: "poincare_disk";
  curvature: number;
  nodes: Record<string, LayoutNode>;
  tree_edges: { parent: string; child: string }[];
  extra_edges: { parent: string; child: string }[];
  physical_validation: false;
};

export type FelSnapshot = {
  ok: boolean;
  origin: "kv" | "seed" | "preview";
  schema: Record<string, unknown>;
  world: WorldModel;
  layout: Layout;
  lean_available: false;
  physical_validation: false;
  publishedAt: number | null;
};

type ParsedDef = {
  id: string;
  kind: ConceptKind;
  prose: string;
  constraints: string[];
  depends: string[];
  sentences: string[];
  line: number;
  module: string;
};

class ParseFailure extends Error {
  line: number;
  snippet: string;

  constructor(message: string, line = 0, snippet = "") {
    super(message);
    this.line = line;
    this.snippet = snippet;
  }

  render(): string {
    if (this.line) return `line ${this.line}: ${this.message}`;
    return this.message;
  }
}

function ident(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function title(id: string): string {
  return id
    .split("_")
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function tokenize(text: string): string[] {
  return text.match(/[A-Za-z][A-Za-z0-9_\-]*/g) || [];
}

function splitSentences(text: string): string[] {
  let body = text.trim();
  if (body.endsWith(".")) body = body.slice(0, -1);
  return body
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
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

function leanIdent(name: string): string {
  const parts = name.replace(/-/g, "_").split("_").filter(Boolean);
  let out = parts.map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join("");
  if (!out) out = "Concept";
  if (/^\d/.test(out)) out = `C${out}`;
  return out;
}

function isClassifier(text: string): boolean {
  return /^(a|an)\s+[A-Za-z][A-Za-z0-9_]*$/i.test(text.trim().replace(/\.+$/, ""));
}

function classifySentence(text: string): {
  isA: string[];
  refs: string[];
  leftover: string[];
} {
  const stripped = text.trim().replace(/\.+$/, "");
  const lowered = stripped.toLowerCase();
  const isA: string[] = [];
  const refs: string[] = [];
  const leftover: string[] = [];

  const article = lowered.match(/^(a|an)\s+(.+)$/);
  if (article) {
    const target = ident(article[2]);
    if (target) isA.push(target);
    return { isA, refs, leftover };
  }

  const tokens = tokenize(stripped);
  for (const token of tokens) {
    const word = ident(token);
    if (!word || FILLER.has(word) || SKIP_SYMBOLS.has(word)) continue;
    leftover.push(word);
  }
  refs.push(...leftover);
  return { isA, refs, leftover };
}

function parseModule(source: string): { name: string; definitions: ParsedDef[] } {
  const definitions: ParsedDef[] = [];
  let moduleName = "dms.institute.world";
  const lines = source.split(/\r?\n/);
  let pending: ParsedDef | null = null;
  let buffer: string[] = [];
  let bufferLine = 0;

  const flushSentence = (text: string, line: number) => {
    if (!pending) throw new ParseFailure("statement outside any block", line, text);
    const stripped = text.trim();
    if (!stripped) return;
    const lowered = stripped.toLowerCase();
    if (lowered.startsWith("depends on ")) {
      const names = stripped
        .slice("depends on ".length)
        .replace(/\band\b/gi, ",")
        .split(",")
        .map((part) => ident(part))
        .filter(Boolean);
      for (const name of names) {
        if (!pending.depends.includes(name)) pending.depends.push(name);
      }
      return;
    }
    if (isClassifier(stripped) || /^something\b/i.test(stripped)) {
      pending.sentences.push(stripped.replace(/\.+$/, ""));
      return;
    }
    const prose = stripped.replace(/\.+$/, "") + ".";
    pending.prose = pending.prose ? `${pending.prose} ${prose}` : prose;
  };

  const drainBuffer = () => {
    if (!buffer.length) return;
    const joined = buffer.join(" ");
    const line = bufferLine;
    buffer = [];
    for (const piece of splitSentences(joined)) flushSentence(piece, line);
  };

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const lineNo = index + 1;
    const stripped = raw.split("#", 1)[0].trim();
    if (!stripped) continue;
    const match = stripped.match(BLOCK);
    if (match) drainBuffer();
    if (match) {
      const keyword = match[1].toLowerCase();
      const rest = match[2].trim();
      if (keyword === "module") {
        moduleName = rest.replace(/:$/, "").trim() || moduleName;
        continue;
      }
      if (
        keyword === "primitive" ||
        keyword === "axiom" ||
        keyword === "theorem" ||
        keyword === "observation" ||
        keyword === "concept"
      ) {
        let head = rest;
        let inline = "";
        const colon = head.indexOf(":");
        if (colon >= 0) {
          inline = head.slice(colon + 1).trim();
          head = head.slice(0, colon).trim();
        } else {
          head = head.replace(/:$/, "").trim();
        }
        if (/^(a|an)\s+/i.test(head)) head = head.split(/\s+/).slice(1).join(" ");
        const id = ident(head);
        if (!id) throw new ParseFailure("a concept needs a name", lineNo, raw);
        const kind: ConceptKind =
          keyword === "concept" ? "definition" : (keyword as ConceptKind);
        pending = {
          id,
          kind,
          prose: inline ? `${inline.replace(/\.+$/, "")}.` : "",
          constraints: [],
          depends: [],
          sentences: [],
          line: lineNo,
          module: moduleName,
        };
        definitions.push(pending);
        continue;
      }
      if (keyword === "means" || keyword === "constraint") {
        if (!pending) {
          throw new ParseFailure(`${keyword} outside a concept block`, lineNo, raw);
        }
        const value = rest.replace(/^:\s*/, "").trim();
        if (keyword === "means") {
          pending.prose = [pending.prose, value].filter(Boolean).join(" ").trim();
        } else if (value) {
          pending.constraints.push(value.replace(/\.+$/, ""));
        }
        continue;
      }
    }
    if (!pending) throw new ParseFailure("statement outside any block", lineNo, raw);
    if (!buffer.length) bufferLine = lineNo;
    buffer.push(stripped);
    if (stripped.endsWith(";") || stripped.endsWith(".")) drainBuffer();
  }
  drainBuffer();
  return { name: moduleName, definitions };
}

async function hashConcept(concept: Omit<Concept, "content_sha256" | "lean_representation" | "lean_status"> & {
  content_sha256?: string;
  lean_representation?: string;
  lean_status?: string;
}): Promise<string> {
  return sha256Hex(
    stable({
      id: concept.id,
      kind: concept.kind,
      fel_definition: concept.fel_definition,
      dependencies: concept.dependencies,
      constraints: concept.constraints,
      formal_expression: concept.formal_expression,
    }),
  );
}

function emitLean(concept: Concept): { text: string; status: string } {
  const identName = leanIdent(concept.id);
  const header = [
    `/-- FEL \`${concept.id}\` (${concept.kind})`,
    `    ${concept.fel_definition || concept.name}`,
    `    sha256: ${concept.content_sha256.slice(0, 16)}`,
    "-/",
  ];
  const body = [`axiom ${identName} : Prop`];
  if (concept.kind === "theorem") {
    body.push("-- theorem obligation recorded; not discharged");
  } else if (concept.kind !== "primitive" && concept.kind !== "axiom") {
    for (const dep of concept.dependencies) {
      body.push(`axiom ${identName}_from_${leanIdent(dep)} : ${identName} → ${leanIdent(dep)}`);
    }
  }
  return { text: [...header, ...body].join("\n"), status: "emitted" };
}

function cycles(concepts: Concept[]): string[][] {
  const index = new Map(concepts.map((row) => [row.id, row.dependencies]));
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

function emptyWorld(source: string, name: string): WorldModel {
  return {
    schema_id: SCHEMA_ID,
    id: "dms_institute_world",
    name,
    source,
    concepts: [],
    diagnostics: [],
    content_sha256: "",
    physical_validation: false,
    lean_status: "missing_toolchain",
    lean_source: "",
    revision: 1,
    ok: false,
  };
}

function worldOk(world: WorldModel): boolean {
  return (
    !world.diagnostics.some((row) => row.severity === "error") &&
    world.concepts.every((row) => row.parse_ok && row.unresolved.length === 0)
  );
}

async function hashWorld(world: WorldModel): Promise<string> {
  return sha256Hex(
    stable({
      schema_id: world.schema_id,
      id: world.id,
      concepts: world.concepts,
    }),
  );
}

function leanFile(world: WorldModel): string {
  const order = [...world.concepts].sort((a, b) => {
    const rank = (kind: string) => (kind === "primitive" || kind === "axiom" ? 0 : 1);
    return rank(a.kind) - rank(b.kind) || a.id.localeCompare(b.id);
  });
  const lines = [
    "-- DMS Institute FEL world model. Generated; not a proof of the prose.",
    `-- world sha256: ${world.content_sha256}`,
    "namespace DMS.World",
    "",
  ];
  for (const concept of order) {
    lines.push(concept.lean_representation, "");
  }
  lines.push("end DMS.World", "");
  return lines.join("\n");
}

export async function compileSource(
  source: string,
  opts?: { name?: string; requireSeed?: boolean },
): Promise<WorldModel> {
  const name = opts?.name || "dms.institute.world";
  let parsed: { name: string; definitions: ParsedDef[] };
  try {
    parsed = parseModule(source);
  } catch (err) {
    const world = emptyWorld(source, name);
    const message = err instanceof ParseFailure ? err.render() : String(err);
    world.diagnostics.push({
      severity: "error",
      code: "parse-error",
      message,
      concept_id: "",
    });
    world.content_sha256 = await hashWorld(world);
    world.ok = false;
    return world;
  }

  const known = new Set(parsed.definitions.map((row) => row.id));
  const concepts: Concept[] = [];
  for (const def of parsed.definitions) {
    const patterns: FormalPattern[] = [];
    const isA: string[] = [];
    const others: string[] = [];
    const unresolved: string[] = [];
    for (const nameRef of def.depends) {
      if (nameRef !== def.id && known.has(nameRef) && !others.includes(nameRef)) {
        others.push(nameRef);
      } else if (nameRef !== def.id && !known.has(nameRef) && !unresolved.includes(nameRef)) {
        unresolved.push(nameRef);
      }
    }
    for (const sentence of def.sentences) {
      const classified = classifySentence(sentence);
      patterns.push({
        text: sentence,
        is_a: classified.isA,
        refs: classified.refs.filter((word) => word !== def.id),
      });
      for (const target of classified.isA) {
        if (target === def.id) continue;
        if (known.has(target)) {
          if (!isA.includes(target)) isA.push(target);
        } else if (!unresolved.includes(target)) {
          unresolved.push(target);
        }
      }
      for (const word of classified.refs) {
        if (word === def.id) continue;
        if (known.has(word)) {
          if (!isA.includes(word) && !others.includes(word)) others.push(word);
        } else if (!unresolved.includes(word)) {
          unresolved.push(word);
        }
      }
    }
    const dependencies = [...isA];
    for (const word of others) {
      if (!dependencies.includes(word)) dependencies.push(word);
    }
    const prose = def.prose.trim() || `${title(def.id)} is a ${def.kind}.`;
    const draft: Concept = {
      id: def.id,
      name: title(def.id),
      fel_definition: prose,
      kind: def.kind,
      dependencies,
      constraints: [...def.constraints],
      formal_expression: {
        kind: "institute_ast",
        symbol: def.id,
        concept_kind: def.kind,
        patterns,
      },
      lean_representation: "",
      lean_status: "missing_toolchain",
      review_flag: false,
      review_reason: "",
      revision: 1,
      content_sha256: "",
      parse_ok: true,
      unresolved,
      source: "",
      line: def.line,
      module: def.module,
    };
    draft.content_sha256 = await hashConcept(draft);
    const lean = emitLean(draft);
    draft.lean_representation = lean.text;
    draft.lean_status = "missing_toolchain";
    concepts.push(draft);
  }

  const world: WorldModel = {
    schema_id: SCHEMA_ID,
    id: "dms_institute_world",
    name: parsed.name || name,
    source,
    concepts,
    diagnostics: [],
    content_sha256: "",
    physical_validation: false,
    lean_status: "missing_toolchain",
    lean_source: "",
    revision: 1,
    ok: false,
  };

  const seen = new Set<string>();
  for (const concept of concepts) {
    if (seen.has(concept.id)) {
      world.diagnostics.push({
        severity: "error",
        code: "duplicate-concept",
        message: `${concept.id} is defined twice`,
        concept_id: concept.id,
      });
    }
    seen.add(concept.id);
    if (concept.unresolved.length) {
      world.diagnostics.push({
        severity: "error",
        code: "unresolved-reference",
        message: `${concept.id} references ${concept.unresolved.join(", ")} which are not defined in this world model`,
        concept_id: concept.id,
      });
    }
    if (concept.kind === "theorem" && !concept.dependencies.length) {
      world.diagnostics.push({
        severity: "warning",
        code: "empty-theorem",
        message: `${concept.id} is a theorem with no dependencies to discharge`,
        concept_id: concept.id,
      });
    }
  }
  for (const cycle of cycles(concepts)) {
    world.diagnostics.push({
      severity: "error",
      code: "dependency-cycle",
      message: `dependency cycle: ${cycle.join(" → ")}`,
      concept_id: cycle[0] || "",
    });
  }
  if (opts?.requireSeed) {
    const missing = REQUIRED_SEED.filter((id) => !concepts.some((row) => row.id === id));
    if (missing.length) {
      world.diagnostics.push({
        severity: "error",
        code: "missing-seed",
        message: `seed is missing required concepts: ${missing.join(", ")}`,
        concept_id: "",
      });
    }
  }

  world.content_sha256 = await hashWorld(world);
  world.lean_source = leanFile(world);
  world.ok = worldOk(world);
  return world;
}

export function hyperbolicLayout(world: WorldModel): Layout {
  const ids = world.concepts.map((row) => row.id);
  const parent: Record<string, string | null> = {};
  const children: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []]));
  const extraEdges: [string, string][] = [];
  for (const concept of world.concepts) {
    const deps = concept.dependencies.filter((dep) => dep in children);
    if (concept.kind === "primitive" || concept.kind === "axiom" || !deps.length) {
      parent[concept.id] = null;
      for (const other of deps) extraEdges.push([other, concept.id]);
    } else {
      parent[concept.id] = deps[0];
      children[deps[0]].push(concept.id);
      for (const other of deps.slice(1)) extraEdges.push([other, concept.id]);
    }
  }
  const roots = ids.filter((id) => parent[id] == null);
  const depth: Record<string, number> = {};
  for (const root of roots) depth[root] = 0;
  const queue = [...roots];
  while (queue.length) {
    const current = queue.shift() as string;
    for (const child of children[current] || []) {
      if (depth[child] == null) {
        depth[child] = depth[current] + 1;
        queue.push(child);
      }
    }
  }

  const leafWeight = (node: string): number => {
    const kids = children[node] || [];
    if (!kids.length) return 1;
    return kids.reduce((sum, kid) => sum + leafWeight(kid), 0);
  };

  const angle: Record<string, [number, number]> = {};
  if (roots.length) {
    // Equal root slices so primitives do not collapse into a wad at the origin.
    const span = 2 * Math.PI;
    const slice = span / roots.length;
    let cursor = -Math.PI;
    for (const root of roots) {
      angle[root] = [cursor, cursor + slice];
      cursor += slice;
    }
    const placed = [...roots];
    while (placed.length) {
      const node = placed.shift() as string;
      const [lo, hi] = angle[node];
      const kids = children[node] || [];
      if (!kids.length) continue;
      const mass = kids.reduce((sum, kid) => sum + leafWeight(kid), 0) || 1;
      let inner = lo;
      for (const kid of kids) {
        const width = (hi - lo) * (leafWeight(kid) / mass);
        angle[kid] = [inner, inner + width];
        inner += width;
        placed.push(kid);
      }
    }
  }

  const nodes: Record<string, LayoutNode> = {};
  for (const concept of world.concepts) {
    const d = depth[concept.id] ?? 0;
    const [lo, hi] = angle[concept.id] || [0, 0];
    const theta = 0.5 * (lo + hi);
    const inner = Math.min(0.4, 0.2 + 0.016 * Math.max(1, roots.length));
    const radius =
      d === 0 ? inner : inner + (0.9 - inner) * Math.tanh(0.7 * d);
    nodes[concept.id] = {
      id: concept.id,
      name: concept.name,
      kind: concept.kind,
      x: Math.round(radius * Math.cos(theta) * 1e6) / 1e6,
      y: Math.round(radius * Math.sin(theta) * 1e6) / 1e6,
      depth: d,
      review_flag: concept.review_flag,
      unresolved: [...concept.unresolved],
    };
  }

  return {
    model: "poincare_disk",
    curvature: 1,
    nodes,
    tree_edges: Object.entries(parent)
      .filter(([, p]) => p)
      .map(([child, p]) => ({ parent: p as string, child })),
    extra_edges: extraEdges.map(([a, b]) => ({ parent: a, child: b })),
    physical_validation: false,
  };
}

export function schema(): Record<string, unknown> {
  return {
    schema_id: SCHEMA_ID,
    concept_kind: [...CONCEPT_KINDS],
    pipeline: ["fel_source", "typed_ast", "json", "optional_lean"],
    fields: [
      "name",
      "fel_definition",
      "kind",
      "dependencies",
      "constraints",
      "formal_expression",
      "lean_representation",
    ],
    initial_hierarchy: {
      causality: ["signal", "communication"],
      information: ["specified_information", "problem_solving"],
      causal_relation: ["learning"],
    },
    physical_validation: false,
    notes: [
      "Edit FEL on /fel/edit/; Publish writes KV. The parser and checker decide.",
      "Lean is emitted as stubs; this Worker has no Lean toolchain (missing_toolchain).",
      "A world model is a theory IDE, not a fact graph and not physical_validation.",
      "The definition is a plain English sentence. It is not a DAG edge.",
    ],
  };
}

export async function snapshotOf(
  world: WorldModel,
  origin: FelSnapshot["origin"],
  publishedAt: number | null = null,
): Promise<FelSnapshot> {
  return {
    ok: world.ok,
    origin,
    schema: schema(),
    world,
    layout: hyperbolicLayout(world),
    lean_available: false,
    physical_validation: false,
    publishedAt,
  };
}
