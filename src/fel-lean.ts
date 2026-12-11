/**
 * FEL Lean-English kernel.
 *
 * Lean 4 is not on this Worker. This is the analogous split: an LLM or a
 * human may propose a definition, a proof, or a consequence; this kernel
 * decides whether it checks. Unfolding is definitional equality. `sorry`
 * never closes. Instance tests are syntactic support, not a model of
 * English negation.
 *
 * Not physical_validation. Not Lean 4.
 */
import {
  extractDepends,
  leftoverTokens,
  lookup,
  type Dictionary,
  type Sense,
} from "./fel-dictionary";

export const KERNEL_SCHEMA = "dms.institute.fel_lean_english.v1";

export type NormalForm = {
  senses: string[];
  leftovers: string[];
};

export type ProofStep =
  | { rule: "unfold"; id: string }
  | { rule: "rfl" }
  | { rule: "sorry"; note?: string }
  | { rule: "instance" };

export type ProofGoal =
  | { kind: "defeq"; left: string; right: string }
  | { kind: "instance"; id: string; case: string; expects: "match" | "not_match" }
  | { kind: "wf"; text: string };

export type Proof = {
  name?: string;
  goal: ProofGoal;
  steps: ProofStep[];
};

export type KernelDiagnostic = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  id: string;
};

export type Obligation = {
  id: string;
  kind: "defeq" | "instance" | "wf" | "cycle";
  statement: string;
  status: "closed" | "supported" | "open" | "sorry" | "failed";
  lean: string;
  note?: string;
};

export type KernelResult = {
  schema: string;
  ok: boolean;
  closed: boolean;
  sorry: boolean;
  goal: ProofGoal;
  nf_left?: NormalForm;
  nf_right?: NormalForm;
  diagnostics: KernelDiagnostic[];
  lean: string;
  physical_validation: false;
  lean4: false;
};

export type KernelReport = {
  schema: string;
  ok: boolean;
  closed: number;
  supported: number;
  open: number;
  failed: number;
  obligations: Obligation[];
  lean: string;
  physical_validation: false;
  lean4: false;
  note: string;
};

function sortNf(nf: NormalForm): NormalForm {
  return {
    senses: [...nf.senses].sort(),
    leftovers: [...nf.leftovers].sort(),
  };
}

function nfEqual(a: NormalForm, b: NormalForm): boolean {
  const left = sortNf(a);
  const right = sortNf(b);
  return (
    left.senses.join("\0") === right.senses.join("\0") &&
    left.leftovers.join("\0") === right.leftovers.join("\0")
  );
}

function senseByFocus(dictionary: Dictionary, raw: string): Sense | Sense[] | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const byId = dictionary.entries.find((row) => row.id === text);
  if (byId) return byId;
  const hits = lookup(dictionary, text);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return hits;
  return null;
}

export function nfOf(dictionary: Dictionary, raw: string): {
  nf: NormalForm;
  ambiguous?: Sense[];
  error?: string;
} {
  const focus = senseByFocus(dictionary, raw);
  if (Array.isArray(focus)) {
    return {
      nf: { senses: [], leftovers: [] },
      ambiguous: focus,
      error: `ambiguous term “${raw}”; senses ${focus.map((row) => row.id).join(", ")}`,
    };
  }
  if (focus) {
    return { nf: { senses: [focus.id], leftovers: [] } };
  }
  return {
    nf: {
      senses: extractDepends(raw, dictionary.entries, ""),
      leftovers: leftoverTokens(raw, dictionary.entries, ""),
    },
  };
}

export function unfoldOnce(dictionary: Dictionary, nf: NormalForm, id: string): {
  nf: NormalForm;
  ok: boolean;
  error?: string;
} {
  const sense = dictionary.entries.find((row) => row.id === id);
  if (!sense) return { nf, ok: false, error: `${id} is not in the environment` };
  if (!nf.senses.includes(id)) {
    return { nf, ok: false, error: `${id} is not in the current normal form` };
  }
  if (sense.primitive) {
    return { nf, ok: false, error: `${id} is primitive and has no unfolding` };
  }
  const nextSenses = nf.senses.filter((item) => item !== id);
  for (const dep of sense.depends_on) {
    if (!nextSenses.includes(dep)) nextSenses.push(dep);
  }
  const extras = leftoverTokens(sense.definition, dictionary.entries, sense.id);
  const leftovers = [...nf.leftovers];
  for (const token of extras) {
    if (!leftovers.includes(token)) leftovers.push(token);
  }
  return { nf: sortNf({ senses: nextSenses, leftovers }), ok: true };
}

export function syntacticInstance(
  dictionary: Dictionary,
  id: string,
  caseText: string,
  expects: "match" | "not_match",
): { status: Obligation["status"]; note: string } {
  const sense = dictionary.entries.find((row) => row.id === id);
  if (!sense) return { status: "failed", note: `${id} is not in the environment` };
  if (sense.primitive || !sense.depends_on.length) {
    return { status: "open", note: "primitives and empty dependencies cannot be instance-checked" };
  }
  const found = extractDepends(caseText, dictionary.entries, "");
  const present = sense.depends_on.filter((dep) => found.includes(dep));
  const missing = sense.depends_on.filter((dep) => !found.includes(dep));
  const negated = /\b(not|never|without|no|n't)\b/i.test(caseText);
  if (expects === "match") {
    if (!missing.length) return { status: "supported", note: "all definitional dependencies occur in the case" };
    return { status: "open", note: `missing ${missing.join(", ")}` };
  }
  if (missing.length) {
    return { status: "supported", note: `case does not contain ${missing.join(", ")}` };
  }
  if (negated) {
    return {
      status: "open",
      note: "the case mentions the definitional dependencies and also a negation; the kernel does not interpret English negation",
    };
  }
  return {
    status: "open",
    note: `all dependencies of ${id} occur in the case, so not_match is not syntactically supported`,
  };
}

function printDefeq(left: string, right: string): string {
  return `${left} ≡ ${right}`;
}

export function printProof(proof: Proof, result?: KernelResult): string {
  const name = proof.name || "anon";
  let goal = "";
  if (proof.goal.kind === "defeq") goal = printDefeq(proof.goal.left, proof.goal.right);
  else if (proof.goal.kind === "wf") goal = `wf ${JSON.stringify(proof.goal.text)}`;
  else {
    goal = `${JSON.stringify(proof.goal.case)} ${proof.goal.expects === "match" ? "instanceof" : "not instanceof"} ${proof.goal.id}`;
  }
  const steps = proof.steps.length
    ? proof.steps
        .map((step) => {
          if (step.rule === "unfold") return `  unfold ${step.id}`;
          if (step.rule === "sorry") return `  sorry${step.note ? ` -- ${step.note}` : ""}`;
          if (step.rule === "instance") return "  instance";
          return "  rfl";
        })
        .join("\n")
    : "  sorry";
  const footer = result
    ? `\n-- kernel ${result.ok && result.closed ? "closed" : result.sorry ? "sorry" : "open"}`
    : "";
  return `theorem ${name} : ${goal} := by\n${steps}${footer}`;
}

export function parseLeanEnglish(text: string): { ok: boolean; proof?: Proof; error?: string } {
  const src = String(text || "").replace(/\r/g, "").trim();
  if (!src) return { ok: false, error: "empty proof" };
  const header = src.match(/^theorem\s+(\S+)\s*:\s*([\s\S]*?):=\s*by\b/i);
  if (!header) return { ok: false, error: "expected `theorem name : goal := by`" };
  const name = header[1];
  const goalText = header[2].trim();
  const body = src.slice(header[0].length);
  const steps: ProofStep[] = [];
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("--")) continue;
    const unfold = line.match(/^unfold\s+(\S+)$/i);
    if (unfold) {
      steps.push({ rule: "unfold", id: unfold[1] });
      continue;
    }
    if (/^(rfl|refl)$/i.test(line)) {
      steps.push({ rule: "rfl" });
      continue;
    }
    if (/^instance$/i.test(line)) {
      steps.push({ rule: "instance" });
      continue;
    }
    const sorry = line.match(/^sorry(?:\s+--\s*(.*))?$/i);
    if (sorry) {
      steps.push({ rule: "sorry", note: sorry[1] });
      continue;
    }
    return { ok: false, error: `unknown tactic: ${line}` };
  }
  const defeq = goalText.match(/^(\S+)\s*≡\s*([\s\S]+)$/);
  if (defeq) {
    return {
      ok: true,
      proof: { name, goal: { kind: "defeq", left: defeq[1].trim(), right: defeq[2].trim() }, steps },
    };
  }
  const inst = goalText.match(/^("(?:\\.|[^"])*")\s+(instanceof|not\s+instanceof)\s+(\S+)$/i);
  if (inst) {
    return {
      ok: true,
      proof: {
        name,
        goal: {
          kind: "instance",
          case: JSON.parse(inst[1]),
          expects: /not/i.test(inst[2]) ? "not_match" : "match",
          id: inst[3],
        },
        steps,
      },
    };
  }
  const wf = goalText.match(/^wf\s+("(?:\\.|[^"])*")$/i);
  if (wf) {
    return { ok: true, proof: { name, goal: { kind: "wf", text: JSON.parse(wf[1]) }, steps } };
  }
  return { ok: false, error: `could not parse goal: ${goalText}` };
}

export function checkProof(dictionary: Dictionary, proof: Proof): KernelResult {
  const diagnostics: KernelDiagnostic[] = [];
  const push = (severity: KernelDiagnostic["severity"], code: string, message: string, id = "") => {
    diagnostics.push({ severity, code, message, id });
  };
  let sorry = false;
  let closed = false;

  if (proof.goal.kind === "wf") {
    const resolved = nfOf(dictionary, proof.goal.text);
    if (resolved.error) push("error", "ambiguous", resolved.error);
    const leftovers = resolved.nf.leftovers;
    if (leftovers.length) {
      push(
        "warning",
        "undef",
        `undefined tokens: ${leftovers.join(", ")}`,
      );
    }
    closed = !resolved.error && leftovers.length === 0;
    if (proof.steps.some((step) => step.rule === "sorry")) sorry = true;
    const result: KernelResult = {
      schema: KERNEL_SCHEMA,
      ok: closed && !sorry,
      closed: closed && !sorry,
      sorry,
      goal: proof.goal,
      nf_left: resolved.nf,
      diagnostics,
      lean: printProof(proof),
      physical_validation: false,
      lean4: false,
    };
    result.lean = printProof(proof, result);
    return result;
  }

  if (proof.goal.kind === "instance") {
    if (proof.steps.some((step) => step.rule === "sorry")) sorry = true;
    const inst = syntacticInstance(dictionary, proof.goal.id, proof.goal.case, proof.goal.expects);
    if (inst.status === "failed") push("error", "instance", inst.note, proof.goal.id);
    else if (inst.status === "open") push("info", "instance-open", inst.note, proof.goal.id);
    closed = inst.status === "supported" && !sorry;
    const result: KernelResult = {
      schema: KERNEL_SCHEMA,
      ok: inst.status !== "failed" && !sorry,
      closed,
      sorry,
      goal: proof.goal,
      diagnostics,
      lean: "",
      physical_validation: false,
      lean4: false,
    };
    result.lean = printProof(proof, result);
    return result;
  }

  const left0 = nfOf(dictionary, proof.goal.left);
  const right0 = nfOf(dictionary, proof.goal.right);
  if (left0.error) push("error", "ambiguous", left0.error, proof.goal.left);
  if (right0.error) push("error", "ambiguous", right0.error, proof.goal.right);
  let left = left0.nf;
  let right = right0.nf;
  let seenRfl = false;

  for (const step of proof.steps) {
    if (step.rule === "sorry") {
      sorry = true;
      push("error", "sorry", step.note || "sorry does not close a goal", "");
      continue;
    }
    if (step.rule === "instance") {
      push("error", "tactic", "instance does not apply to a defeq goal", "");
      continue;
    }
    if (step.rule === "unfold") {
      const inLeft = left.senses.includes(step.id);
      const inRight = right.senses.includes(step.id);
      if (!inLeft && !inRight) {
        push("error", "unfold", `${step.id} is not in either side`, step.id);
        continue;
      }
      if (inLeft) {
        const next = unfoldOnce(dictionary, left, step.id);
        if (!next.ok) push("error", "unfold", next.error || "unfold failed", step.id);
        else left = next.nf;
      }
      if (inRight) {
        const next = unfoldOnce(dictionary, right, step.id);
        if (!next.ok) push("error", "unfold", next.error || "unfold failed", step.id);
        else right = next.nf;
      }
      continue;
    }
    if (step.rule === "rfl") {
      seenRfl = true;
      if (!nfEqual(left, right)) {
        push(
          "error",
          "rfl",
          `normal forms differ: {${sortNf(left).senses.join(", ")}} vs {${sortNf(right).senses.join(", ")}}`,
        );
      }
    }
  }

  closed = seenRfl && nfEqual(left, right) && !sorry && !diagnostics.some((row) => row.severity === "error");
  if (!seenRfl && !sorry) push("info", "open", "no rfl; goal is still open", "");

  const result: KernelResult = {
    schema: KERNEL_SCHEMA,
    ok: !diagnostics.some((row) => row.severity === "error"),
    closed,
    sorry,
    goal: proof.goal,
    nf_left: sortNf(left),
    nf_right: sortNf(right),
    diagnostics,
    lean: "",
    physical_validation: false,
    lean4: false,
  };
  result.lean = printProof(proof, result);
  return result;
}

export function autoProofFor(dictionary: Dictionary, sense: Sense): Proof {
  return {
    name: `${sense.id.replace(/[^a-z0-9_]+/g, "_")}_def`,
    goal: { kind: "defeq", left: sense.id, right: sense.definition || sense.term },
    steps: sense.primitive ? [{ rule: "rfl" }] : [{ rule: "unfold", id: sense.id }, { rule: "rfl" }],
  };
}

export function kernelReport(dictionary: Dictionary): KernelReport {
  const obligations: Obligation[] = [];
  for (const diag of dictionary.diagnostics) {
    if (diag.code === "definitional-cycle") {
      obligations.push({
        id: diag.id,
        kind: "cycle",
        statement: diag.message,
        status: "failed",
        lean: `-- error: ${diag.message}`,
      });
    }
  }
  for (const sense of dictionary.entries) {
    if (sense.primitive) {
      obligations.push({
        id: `${sense.id}.prim`,
        kind: "defeq",
        statement: `${sense.id} is primitive`,
        status: "closed",
        lean: `axiom ${sense.id} : Primitive`,
      });
      continue;
    }
    const proof = autoProofFor(dictionary, sense);
    const checked = checkProof(dictionary, proof);
    obligations.push({
      id: `${sense.id}.defeq`,
      kind: "defeq",
      statement: `${sense.id} ≡ ${sense.definition}`,
      status: checked.closed ? "closed" : checked.sorry ? "sorry" : "failed",
      lean: checked.lean,
      note: checked.diagnostics.map((row) => row.message).join("; ") || undefined,
    });
    for (const test of sense.tests || []) {
      const inst = syntacticInstance(dictionary, sense.id, test.case, test.expects);
      const proofInst: Proof = {
        name: `${sense.id.replace(/[^a-z0-9_]+/g, "_")}_test`,
        goal: { kind: "instance", id: sense.id, case: test.case, expects: test.expects },
        steps: [{ rule: "instance" }],
      };
      obligations.push({
        id: `${sense.id}.test`,
        kind: "instance",
        statement: `${JSON.stringify(test.case)} ${test.expects === "match" ? "instanceof" : "not instanceof"} ${sense.id}`,
        status: inst.status,
        lean: printProof(proofInst),
        note: inst.note,
      });
    }
  }

  const closed = obligations.filter((row) => row.status === "closed").length;
  const supported = obligations.filter((row) => row.status === "supported").length;
  const open = obligations.filter((row) => row.status === "open" || row.status === "sorry").length;
  const failed = obligations.filter((row) => row.status === "failed").length;
  const lean = [
    "-- FEL Lean-English. Not Lean 4. The kernel checks unfolding; it does not run lean.",
    `namespace FEL`,
    "",
    ...obligations.map((row) => row.lean),
    "",
    "end FEL",
    "",
  ].join("\n");

  return {
    schema: KERNEL_SCHEMA,
    ok: failed === 0 && dictionary.ok,
    closed,
    supported,
    open,
    failed,
    obligations,
    lean,
    physical_validation: false,
    lean4: false,
    note: "The LLM proposes. This kernel checks definitional unfolding. sorry does not close. Instance tests are syntactic support. English negation is not in the kernel.",
  };
}

export const LLM_INSTRUCTIONS = {
  schema: "dms.institute.fel_llm_instructions.v1",
  kernel: KERNEL_SCHEMA,
  physical_validation: false,
  lean4: false,
  rule: "An agent may propose a definition or a proof. The kernel decides whether it passes. Latent English is not FEL English.",
  forcing: {
    prompt_only: "lost_cause",
    kernel_checked: "the_forcing_function",
    why: "Current LLMs cannot be relied on to keep an assigned meaning under load. They revert to ordinary usage. FEL meaning is used only when the model retrieves the sense and the kernel checks the claim. That is the Lean split, applied to English.",
  },
  must: [
    "GET /api/fel/definition/{term} before using a term in FEL reasoning.",
    "If a term has several senses and the sense is not determined, leave it ambiguous. Do not pick silently.",
    "When an FEL definition exists, use that definition, not ordinary usage, unless the user asks for ordinary usage.",
    "New senses POST to /api/fel/draft as status=draft. Do not mark them accepted.",
    "Do not change an accepted definition via /api/fel/draft. POST /api/fel/propose instead, or use a writer credential.",
    "Submit proofs to POST /api/fel/kernel/check. Do not assert a consequence that the kernel has not closed.",
    "sorry is allowed and must stay visible. It is not a proof.",
  ],
  must_not: [
    "Silently modify an accepted sense.",
    "Treat expansion, analogy, or chain-of-thought as a kernel result.",
    "Claim physical_validation or Lean 4.",
    "Invent a missing definition and proceed as if it were accepted.",
  ],
  tools: [
    { method: "GET", path: "/api/fel", use: "load the compiled dictionary and kernel summary" },
    { method: "GET", path: "/api/fel/definition/{term}", use: "authoritative senses" },
    { method: "GET", path: "/api/fel/expand/{id}?depth=1|3&full=true", use: "definitional unfolding as English" },
    { method: "GET", path: "/api/fel/kernel", use: "obligations" },
    { method: "POST", path: "/api/fel/check", use: "compile a proposed dictionary without writing" },
    { method: "POST", path: "/api/fel/draft", use: "add or edit draft senses only" },
    { method: "POST", path: "/api/fel/propose", use: "queue an edit to an accepted sense" },
    { method: "POST", path: "/api/fel/kernel/check", use: "check a Lean-English proof" },
    { method: "POST", path: "/api/fel/publish", use: "replace the live dictionary; writer only" },
  ],
  draft_example: {
    entries: [
      {
        term: "experimentation",
        sense: 1,
        part_of_speech: "noun",
        definition: "an action that changes a variable and observes the resulting change",
        status: "draft",
      },
    ],
  },
  proof_example: {
    name: "learning_def",
    goal: { kind: "defeq", left: "learning.1", right: "identifying causal relations" },
    steps: [{ rule: "unfold", id: "learning.1" }, { rule: "rfl" }],
  },
  proof_text_example:
    "theorem learning_def : learning.1 ≡ identifying causal relations := by\n  unfold learning.1\n  rfl",
};
