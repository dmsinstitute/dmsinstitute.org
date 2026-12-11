# dmsinstitute.org

Dynamical Motif Systems Institute directory. Static site and Worker source.

| URL | What it is |
| --- | --- |
| https://dmsinstitute.org | This site (Cloudflare Worker, Free plan) |
| https://dmsinstitute.org/contact/ | Contact (`contact@dmsinstitute.org`) |
| https://dmsinstitute.org/discover/ | Model Discovery (in-browser; files never uploaded) |
| https://dmsinstitute.org/fel/ | FEL Precision Dictionary (public lookup; compiled senses) |
| https://dmsinstitute.org/fel/llm/ | Contract for LLM agents (retrieve, draft, kernel-check) |
| https://dmsinstitute.org/fel/edit/ | FEL editor (Google-gated; **Publish** writes KV) |
| https://dmsinstitute.org/papers/write/ | Paper writer (Google-gated; Markdown + TeX; drafts stay in the browser) |
| https://dmsinstitute.org/modules/bio/ | Franklin Bio (directory; runs in a local Studio) |
| https://dmsinstitute.org/modules/nano/ | Franklin Nano |
| https://planner.dmsinstitute.org | DMS Planner |
| https://physide.org | PhysIDE / Franklin demo |

Do not point `planner.dmsinstitute.org` at this Worker. Do not make `physide.dmsinstitute.org` the primary PhysIDE host. FEL does not live under PhysIDE.

`/discover/` is public because the engine is JavaScript in the browser. CSV and WAV files are never posted to the Worker. You train equations on one file (or slice), freeze them, and test out of sample. Driven time series fit a lagged FIR / kernel model or driven ODE; `physical_validation` stays false.

The paper writer, FEL editor, and institute papers are private. Sign-in is Google; who is allowed is the `INSTITUTE_MEMBER_EMAILS` deployment setting (see [Institute members](#institute-members) below). **Save to Papers** writes the open draft into KV and lists it on `/papers/` at `/papers/{slug}/`. Check **Institute members only** to keep a paper off the public list and the public URL; only signed-in members can open it. Existing papers without that flag stay public. **Publish** on `/fel/edit/` writes dictionary senses into the same KV namespace (`fel:dictionary`) and `/fel/` compiles them. If KV is empty, `/fel/` compiles `public/fel/dictionary.json`. **Reload seed** deletes the published copy. Public papers are unpublished notes, not a journal. Browser-local drafts in the writer remain until you save.

FEL is a precision dictionary: each sense has one authoritative definition. `depends_on` is extracted from already-defined terms. Cycles are errors. Expansion substitutes definitions by depth. Agents add **draft** senses with `POST /api/fel/draft` and cannot silently change accepted definitions (`POST /api/fel/propose` queues those). Humans still edit at `/fel/edit/`. An optional `FEL_WRITE_TOKEN` bearer can publish and apply proposals.

Lean-English is a small kernel on the Worker: unfolding is definitional equality; `sorry` does not close; instance tests are syntactic support. It is **not Lean 4**. Prompting an LLM to keep FEL meanings is not a forcing function; retrieval plus the kernel is. Nothing here is `physical_validation`.

## Community Science

[`/science/`](public/science/index.html) links to the Problem Desk and
the open [science world model](https://github.com/dmsinstitute/world-model/tree/main/OpenScience_WM).
The desk is a static export from the FEL/WMFS checker. To regenerate it,
clone `world-model` next to this repo and run the following from this checkout:

```bash
python3 ../world-model/tools/wmfs.py desk ../world-model/OpenScience_WM \
  --html public/science/desk/index.html
```

Review the resulting HTML diff before committing the refreshed desk.

## Local development

Run `npm ci` and `npm run dev`. The public FEL dictionary uses its bundled
seed when local KV is empty. `npm run check` tests Model Discovery and bundles
the Worker without deploying it.

## Configure a deployment

Use a deployment-specific Wrangler config with your own Worker routes and
`PAPERS` KV namespace. The checked-in config uses a placeholder identifier.
Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and
`INSTITUTE_MEMBER_EMAILS` as Worker secrets to enable the member workflows.
The allowlist is a comma-separated list of verified Google email addresses.
An empty list grants no member access. Set `GOOGLE_REDIRECT_URI` for a
custom host and register that callback with your Google OAuth client.
