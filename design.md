# Software Design Document: RAG Teaching Extension for Pi

- Document version: 2.0
- Parent specification: srs-rag.md (v3.0)
- Implementation Readiness: **Code-ready** (no further LLD needed; the three features are sliced into per-PR work by plan.md, which passes check_plan 15/15; existing pipeline is already code-ready)
- Status: Draft for review

## Overview

This design realises the RAG teaching extension described in the parent
specification. The system ingests a small corpus, splits it into chunks,
computes embeddings, stores them in a vector store, and answers similarity
queries. It plugs into the Pi coding agent (`@earendil-works/pi-coding-agent`)
so a learner can watch a Retrieval-Augmented Generation pipeline work end to
end on a laptop, offline, with deterministic defaults.

Version 2.0 adds three capabilities on top of the offline-first baseline:

1. **Agent search tool** — instead of silently injecting retrieved context on
   every turn, the extension registers a Pi tool the agent can invoke on demand
   with a query, receiving structured hits back.
2. **PDF ingestion** — a separate, offline convert step extracts text from
   text-based PDFs and writes Markdown that the existing indexer consumes.
3. **Optional persistent vector store** — a pluggable pgvector backend keeps the
   in-memory store as the default, but lets a learner persist embeddings in
   PostgreSQL and see a real vector database in action.

The design keeps a strict **core vs. shell** split: the deterministic,
offline, side-effect-free RAG logic lives in the core; PDF parsing, PostgreSQL,
OpenAI transport, environment loading, and Pi host wiring live in the shell.

## Tech Stack

| Concern | Choice | Layer | Notes |
| --- | --- | --- | --- |
| Language / runtime | TypeScript on Node.js 18+ | both | Matches Pi's runtime; native `fetch`. |
| Test runner | vitest + `@vitest/coverage-v8` | both | Existing suite; fast, TS-native. |
| Build | `tsc --noEmit` type-check; `tsx` for CLI | both | No bundler; teaching clarity. |
| Default embedder | local deterministic (hashed bag-of-words) | core | Offline, reproducible. |
| Optional embedder | OpenAI `text-embedding-3-small` | shell | Opt-in; needs `OPENAI_API_KEY`. |
| Default vector store | in-memory cosine store | core | Zero setup; rebuilt each run. |
| Optional vector store | PostgreSQL + pgvector via `pg` and `pgvector` | shell | Opt-in; persistent; cosine `<=>`. |
| PDF extraction | `unpdf` | shell | Pure-JS, offline, no native addons, no OCR. |
| Pi tool schema | TypeBox `Type` (provided by Pi host) | shell | Declares tool parameter shape. |
| Local DB provisioning | docker-compose (`pgvector/pgvector:pg16`) | infra | One command brings up pgvector. |

The optional shell dependencies (`pg`, `pgvector`, `unpdf`) are never imported
by the core, so the default path stays fully offline and dependency-light.

## Drivers & Constraints

- **D-OFFLINE** — The default path must run with no network and no secrets
  (NFR-PORT-OFFLINE, NFR-PDF-OFFLINE).
- **D-DETERMINISM** — Default embedder and in-memory store must be reproducible
  so tests and lessons are stable (NFR-DET-REPEATABLE).
- **D-TEACHING** — Every stage must be small, legible, and inspectable; the
  learner can print stats and read hits (FR-INSPECT-STATS, FR-AGENT-TOOLHITS).
- **D-AGENTDRIVEN** — Retrieval is invoked by the agent through a tool, not
  auto-injected, so the learner sees the model choose to search
  (FR-AGENT-REGISTERTOOL, FR-AGENT-NOAUTOINJECT).
- **D-PARITY** — The optional pgvector backend must return the same ranked hits
  as the in-memory store for identical inputs (NFR-STORE-PARITY).
- **C-CORE-PURE** — Core components must not import shell modules (`pg`,
  `unpdf`, OpenAI transport); backends are injected from the shell.
- **C-NODE18** — Target Node.js 18+ (NFR-NODE-VERSION18).

## Layers

- **LAYER-CORE** — Pure, deterministic, offline RAG logic: configuration
  resolution, corpus loading, chunking, the embedder interface and default
  embedder, the vector-store interface and in-memory store, the pipeline
  orchestrator, and hit formatting. No I/O beyond reading provided file paths;
  no third-party runtime dependencies. References FR-CONFIG-DEFAULTS,
  FR-CHUNK-MAXSIZE, FR-EMBED-DETERMINISTIC, FR-RETR-COSINESCORE,
  FR-INDEX-BUILDONEPASS.
- **LAYER-SHELL** — Adapters and entry points that touch the outside world:
  OpenAI transport, environment loading, the Pi extension host wiring and tool,
  the CLI, the ask smoke script, the PDF converter, the pgvector store, and the
  store factory. References FR-EMBED-VECTORIZE, FR-AGENT-REGISTERTOOL,
  FR-PDF-DETECTTEXT, FR-STORE-SELECTBACKEND.

## Components

### COMP-CONFIG
- Layer: LAYER-CORE. Source: `src/config.ts`.
- Responsibility: Resolve and validate runtime configuration (embedder name,
  chunk size/overlap, cache path, top-k, min-score, vector-store backend and
  connection string) from `rag.config.json` and defaults.
- Requirements: FR-CONFIG-DEFAULTS, NFR-REL-CONFIGERROR, FR-STORE-SELECTBACKEND.
- Depends on: nothing (pure).

### COMP-LOADER
- Layer: LAYER-CORE. Source: `src/loader.ts`.
- Responsibility: Read Markdown/text files from the corpus directory into
  in-memory documents with stable source ids.
- Requirements: FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID.
- Depends on: file paths provided by the caller.

### COMP-CHUNKER
- Layer: LAYER-CORE. Source: `src/chunker.ts`.
- Responsibility: Split documents into overlapping chunks with recorded source
  and offset, enforcing the overlap-less-than-size guard.
- Requirements: FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP.
- Depends on: COMP-LOADER output.

### COMP-EMBEDDER
- Layer: LAYER-CORE. Source: `src/embedder.ts`.
- Responsibility: Define IFACE-EMBEDDER and host an embedder registry that, in
  the core, contains only the default deterministic embedder producing
  L2-normalised vectors. The registry exposes a registration hook so shell
  entry points can add the OpenAI embedder (COMP-OPENAI) without the core
  importing any shell transport, keeping LAYER-CORE offline (DEC-REGISTRY).
- Requirements: FR-EMBED-DETERMINISTIC, FR-EMBED-SELECTBYNAME, FR-EMBED-UNITNORM.
- Depends on: IFACE-EMBEDDER.

### COMP-CACHE
- Layer: LAYER-CORE. Source: `src/embeddingCache.ts`.
- Responsibility: Content-addressed embedding cache keyed by embedder name plus
  chunk text, avoiding recomputation across runs.
- Requirements: FR-CACHE-REUSEONHIT, FR-CACHE-CONTENTKEY.
- Depends on: IFACE-EMBCACHE, a caller-supplied path.

### COMP-STORE
- Layer: LAYER-CORE. Source: `src/vectorStore.ts`.
- Responsibility: Define IFACE-VECTORSTORE and implement the in-memory cosine
  store: upsert vectors, query top-k above min-score, and return an empty result
  for a zero-magnitude query.
- Requirements: FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE, FR-RETR-ZEROVECTOR.
- Depends on: IFACE-VECTORSTORE.

### COMP-PIPELINE
- Layer: LAYER-CORE. Source: `src/pipeline.ts`.
- Responsibility: Orchestrate load → chunk → embed (through cache) →
  `replaceCorpus` into an injected store, and answer a query by embedding it and
  querying the store. The store is supplied by the caller (dependency inversion)
  so the core never names a concrete backend; a query can run against an
  already-populated store without an index pass.
- Requirements: FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-RETR-COSINESCORE.
- Depends on: IFACE-EMBEDDER, IFACE-EMBCACHE, IFACE-VECTORSTORE, IFACE-PIPELINE.

### COMP-FORMAT
- Layer: LAYER-CORE. Source: `src/format.ts`.
- Responsibility: Render retrieved hits into a stable, human-readable text block
  and render index statistics for inspection commands.
- Requirements: FR-AGENT-TOOLHITS, FR-INSPECT-STATS.
- Depends on: pipeline result types.

### COMP-OPENAI
- Layer: LAYER-SHELL. Source: `src/openaiEmbedder.ts`.
- Responsibility: Implement IFACE-EMBEDDER by calling the OpenAI embeddings
  endpoint over `fetch`, returning L2-normalised vectors.
- Requirements: FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM.
- Depends on: IFACE-EMBEDDER, `OPENAI_API_KEY` from the environment.

### COMP-LOADENV
- Layer: LAYER-SHELL. Source: `src/loadEnv.ts`.
- Responsibility: Load `.env` values into `process.env` for the OpenAI path
  without adding a runtime dependency.
- Requirements: FR-EMBED-VECTORIZE, FR-EMBED-SELECTBYNAME.
- Depends on: DEC-REGISTRY (name-based selection).

### COMP-PDF
- Layer: LAYER-SHELL. Source: `src/pdfConvert.ts`.
- Responsibility: Extract text from text-based PDFs with `unpdf` and write
  `outDir/<basename>.md`, overwriting any existing file atomically; treat text
  that is empty after trimming as a no-text PDF and skip it with a reported
  reason; never reach the network.
- Requirements: FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT, NFR-PDF-OFFLINE.
- Depends on: `unpdf`, IFACE-PDFCONVERT.

### COMP-PGVECTORSTORE
- Layer: LAYER-SHELL. Source: `src/pgVectorStore.ts`.
- Responsibility: Implement IFACE-VECTORSTORE against PostgreSQL + pgvector:
  connect from a connection string, ensure the schema, `init` the embedder/
  dimension guard row, transactionally `replaceCorpus` on index build so stale
  rows do not linger, `upsert` vectors, `query` by cosine similarity (distance
  `<=>` converted to `score = 1 - distance`), and persist across runs. Returns
  the same ranked hits as the in-memory store for identical L2-normalised
  inputs. It is named on a non-owner line of IFACE-VECTORSTORE as an additional
  implementer; COMP-STORE remains the interface owner.
- Requirements: FR-STORE-CONNECT, FR-STORE-ENSURESCHEMA, FR-STORE-DIMCHECK,
  FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, FR-STORE-PERSISTACROSSRUNS,
  NFR-STORE-PARITY.
- Depends on: `pg`, `pgvector`, IFACE-VECTORSTORE.

### COMP-STOREFACTORY
- Layer: LAYER-SHELL. Source: `src/storeFactory.ts`.
- Responsibility: Select and construct a vector store from configuration —
  the in-memory core store by default, or COMP-PGVECTORSTORE when the pgvector
  backend is chosen — call the store's `init` with the active embedder name and
  dimension, and hand it to the pipeline. Surfaces a clear error when a
  requested backend cannot connect.
- Requirements: FR-STORE-SELECTBACKEND, FR-STORE-CONNECT.
- Depends on: IFACE-STOREFACTORY, IFACE-VECTORSTORE, COMP-STORE, COMP-PGVECTORSTORE.

### COMP-EXTENSION
- Layer: LAYER-SHELL. Source: `src/extension.ts`.
- Responsibility: Wire the extension into the Pi host: load `.env` via
  COMP-LOADENV at the Pi entry point (the Pi host does not read `.env` itself, so
  network embedders such as COMP-OPENAI would otherwise lack `OPENAI_API_KEY`),
  build the index on start, register the RAG search tool through IFACE-PIHOST,
  validate tool input, run a retrieval, and return structured hits as Pi content
  blocks (see AgentToolResult). It performs no automatic per-turn context
  injection.
- Requirements: FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-REGISTERTOOL,
  FR-AGENT-TOOLQUERY, FR-AGENT-TOOLVALIDATE, FR-AGENT-TOOLHITS,
  FR-AGENT-TOOLEMPTY, FR-AGENT-NOAUTOINJECT, FR-EMBED-VECTORIZE.
- Depends on: IFACE-PIHOST, IFACE-PIPELINE, IFACE-STOREFACTORY, COMP-FORMAT,
  COMP-LOADENV.

### COMP-CLI
- Layer: LAYER-SHELL. Source: `src/cli.ts`.
- Responsibility: Provide `index`, `query`, `convert-pdf`, and `stats` commands
  for standalone use outside Pi. `index` and `query` accept an optional
  `--corpus <dir>` flag that overrides `corpusPath` from `rag.config.json` for
  that run only, leaving the config file untouched. Also loads `.env` via
  COMP-LOADENV.
- Requirements: FR-INDEX-BUILDONEPASS, FR-INSPECT-STATS, FR-PDF-WRITEMD.
- Depends on: IFACE-PIPELINE, IFACE-STOREFACTORY, IFACE-PDFCONVERT, COMP-FORMAT,
  COMP-LOADENV.

### COMP-ASK
- Layer: LAYER-SHELL. Source: `src/ask.ts`.
- Responsibility: A minimal smoke script that exercises the pipeline end to end
  on the sample corpus for manual verification.
- Requirements: FR-INDEX-BUILDONEPASS, FR-RETR-COSINESCORE.
- Depends on: IFACE-PIPELINE.

## Interfaces

### IFACE-CONFIG
- Owner: COMP-CONFIG.
- Shape: `resolveConfig(raw: unknown): RagConfig` returning a validated config
  including `vectorStoreBackend` and optional `pgConnectionString`.
- Consumers: COMP-PIPELINE, COMP-STOREFACTORY, COMP-EXTENSION, COMP-CLI.

### IFACE-EMBEDDER
- Owner: COMP-EMBEDDER.
- Shape: `embed(texts: string[]): Promise<number[][]>` plus a registry
  `getEmbedder(name): Embedder`. Async per DEC-ASYNC. Implemented additionally by
  COMP-OPENAI as a shell adapter.
- Consumers: COMP-PIPELINE, COMP-CACHE.

### IFACE-EMBCACHE
- Owner: COMP-CACHE.
- Shape: `get(key): number[] | undefined`, `set(key, vec)`, `load()`, `save()`,
  with keys derived from embedder name plus chunk text.
- Consumers: COMP-PIPELINE.

### IFACE-VECTORSTORE
- Owner: COMP-STORE.
- Shape (async, per DEC-STOREASYNC):
  `init({ embedderName, dimensions }): Promise<void>`,
  `replaceCorpus(records): Promise<void>` (transactionally replace the full set
  so chunks removed or changed since the last index build do not linger),
  `upsert(records): Promise<void>`, and
  `query(vector, topK, minScore): Promise<Hit[]>`. `init` records or validates
  the active embedder name and dimension for the dimension guard. A
  zero-magnitude query vector yields an empty array. Scores are cosine
  similarity in `[-1, 1]`, higher is better; `minScore` filters on that
  similarity. Implemented by COMP-STORE (in-memory) and, as an additional
  backend, by COMP-PGVECTORSTORE. Making the seam async lets a network-backed
  store satisfy the same contract.
- Consumers: COMP-PIPELINE, COMP-STOREFACTORY.

### IFACE-PIPELINE
- Owner: COMP-PIPELINE.
- Shape: `index(): Promise<IndexStats>` and
  `query(text: string): Promise<Hit[]>`, constructed with an injected embedder,
  cache, and store.
- Consumers: COMP-EXTENSION, COMP-CLI, COMP-ASK.

### IFACE-STOREFACTORY
- Owner: COMP-STOREFACTORY.
- Shape: `createStore(config: RagConfig, meta: { embedderName: string,
  dimensions: number }): Promise<VectorStore>` returning the in-memory store or
  a connected pgvector store, calling the store's `init(meta)` so the backend
  knows the active embedder and dimension, and throwing a descriptive error on
  connection failure.
- Consumers: COMP-EXTENSION, COMP-CLI.

### IFACE-PDFCONVERT
- Owner: COMP-PDF.
- Shape: `convertPdf(inputPath, outDir): Promise<ConvertResult>`. The output
  Markdown path is `outDir/<inputBasename>.md`; an existing file is overwritten
  atomically (write to a temp file, then rename). `ConvertResult` reports either
  the written Markdown path, or a skip reason when the extracted text is empty
  after trimming (treated as a no-text PDF).
- Consumers: COMP-CLI.

### IFACE-PIHOST
- Owner: COMP-EXTENSION.
- Shape: the subset of the Pi host API the extension relies on. `registerTool`
  takes a `ToolDefinition` with `name` (`rag_search`), `label`, `description`,
  `parameters` (a TypeBox `Type.Object({ query: Type.String(), topK:
  Type.Optional(Type.Number()) })` schema), and
  `execute(toolCallId, params, signal, onUpdate, ctx): Promise<AgentToolResult>`.
  `execute` observes the `AbortSignal` and aborts the retrieval when cancelled,
  and throws an `Error` to signal a tool error. The host also exposes
  `registerCommand(...)` and `on("start", ...)`. The extension models this
  structurally rather than importing the SDK at runtime, preserving the offline
  default (DEC-PIAPI). Because this local mirror re-declares a vendor contract, it
  is subject to drift and MUST be kept honest by a type-conformance check and a
  real-host smoke test (RISK-PIDRIFT). The prior `before_agent_start` injection
  hook is removed (DEC-AGENTTOOL).
- Consumers: COMP-EXTENSION (as the boundary it programs against).

## Core vs. Shell / Equivalent Separation

- **Core (LAYER-CORE):** COMP-CONFIG, COMP-LOADER, COMP-CHUNKER, COMP-EMBEDDER,
  COMP-CACHE, COMP-STORE, COMP-PIPELINE, COMP-FORMAT. Pure and deterministic; no
  imports of `pg`, `unpdf`, OpenAI transport, or the Pi SDK. The pipeline
  receives its store and embedder by injection, so the core never references a
  concrete backend (C-CORE-PURE, DEC-STOREINJECT).
- **Shell (LAYER-SHELL):** COMP-OPENAI, COMP-LOADENV, COMP-PDF,
  COMP-PGVECTORSTORE, COMP-STOREFACTORY, COMP-EXTENSION, COMP-CLI, COMP-ASK.
  These own all side effects — network, filesystem writes beyond the indexer,
  PostgreSQL, PDF parsing, and Pi host wiring — and adapt them to core
  interfaces.

Dependency direction is strictly shell → core. Shell entry points build the
concrete store via COMP-STOREFACTORY and inject it into COMP-PIPELINE.

## Key Flows

### Flow: Index the corpus
1. A shell entry point (COMP-CLI or COMP-EXTENSION) resolves config
   (IFACE-CONFIG) and builds a store via IFACE-STOREFACTORY, passing the active
   embedder name and dimension so the store can `init` its dimension guard.
2. The pipeline (COMP-PIPELINE) loads (COMP-LOADER), chunks (COMP-CHUNKER), and embeds chunks,
   consulting IFACE-EMBCACHE to skip recomputation.
3. The pipeline calls `replaceCorpus` so the store reflects exactly the current
   corpus — rows for removed or changed chunks are dropped in one transaction —
   then reports counts (FR-INDEX-REPORTCOUNTS). This keeps the persistent
   backend in parity with a freshly built in-memory store (NFR-STORE-PARITY).

### Flow: Query a persisted store without re-indexing
1. When the configured backend is pgvector and already populated from a prior
   run, a shell entry point builds the store via IFACE-STOREFACTORY and queries
   it directly — no corpus load, chunk, or embed pass runs
   (FR-STORE-PERSISTACROSSRUNS).
2. `init` validates the stored embedder/dimension against the active embedder;
   a mismatch fails fast with a clear error (FR-STORE-DIMCHECK) so the learner
   re-indexes after switching embedders.

### Flow: Agent invokes the search tool
1. On start, COMP-EXTENSION registers the RAG tool via
   `IFACE-PIHOST.registerTool` with a TypeBox `{ query: string, topK?: number }`
   schema (FR-AGENT-REGISTERTOOL).
2. The agent calls the tool; `execute` validates the query is a non-empty string
   and rejects malformed input with an error (FR-AGENT-TOOLVALIDATE).
3. The extension runs `IFACE-PIPELINE.query`, gets ranked hits, and formats them
   with COMP-FORMAT.
4. It returns an `AgentToolResult` whose `content` is an **array of Pi content
   blocks** — `[{ type: "text", text }]` — holding the formatted hit text the
   model reads (Pi's host renders results by calling `content.filter(...)`, so a
   bare string is a contract violation that crashes the host), and whose
   `details` carries the raw structured hits (source id, score, text) for the TUI
   (FR-AGENT-TOOLHITS).
5. When no chunk clears min-score, the tool returns an explicit empty-result
   message rather than fabricating context (FR-AGENT-TOOLEMPTY). No automatic
   per-turn injection ever occurs (FR-AGENT-NOAUTOINJECT).

### Flow: Convert a PDF to Markdown
1. A learner runs `convert-pdf <file.pdf>` (COMP-CLI → IFACE-PDFCONVERT).
2. The converter (COMP-PDF) extracts text with `unpdf` fully offline (NFR-PDF-OFFLINE).
3. If extractable text is present after trimming, it writes
   `outDir/<basename>.md`, overwriting any existing file atomically
   (FR-PDF-WRITEMD); if the trimmed text is empty, it skips the file and reports
   the reason (FR-PDF-SKIPNOTEXT). The indexer later consumes the `.md` like any
   other corpus document.

### Flow: Query against pgvector
1. Config selects the `pgvector` backend; COMP-STOREFACTORY connects with the
   connection string (FR-STORE-CONNECT), ensures the schema
   (FR-STORE-ENSURESCHEMA), and calls `init` to record/validate the embedder and
   dimension.
2. On index, `replaceCorpus` first checks the stored embedder/dimension against
   the current embedder and refuses a mismatch with a clear error
   (FR-STORE-DIMCHECK), then transactionally replaces rows (FR-STORE-UPSERT).
3. A query embeds the text, then runs
   `SELECT ... ORDER BY embedding <=> $query ASC LIMIT $topK`, converting the
   cosine distance to a similarity `score = 1 - distance`, filtering by
   `minScore` on that similarity, and returning `Hit { source, score, text }`.
   A zero-magnitude query vector returns an empty result without querying. For
   L2-normalised vectors this yields the same ranked hits as the in-memory store
   (FR-STORE-QUERYSIMILARITY, NFR-STORE-PARITY); rows persist across process
   restarts (FR-STORE-PERSISTACROSSRUNS).

## Data Model

- **Chunk** — `{ id, source, startOffset, text }`. `source` is the stable
  document id (FR-LOAD-STABLEID); `id` combines source and offset.
- **EmbeddingRecord** — `{ id, source, startOffset, text, vector: number[] }`.
- **Hit** — `{ source, score, text }`, where `score` is cosine similarity in
  `[-1, 1]`, ordered descending and filtered by min-score.
- **AgentToolResult** — `{ content: [{ type: "text", text }], details: { hits:
  Hit[] } }`. `content` MUST be an array of Pi content blocks, not a bare string:
  the Pi host renders tool results via `content.filter(...)`, so a string throws
  `content.filter is not a function` and crashes the host. The LLM sees only
  `content`; `details` feeds the TUI. Throwing inside `execute` signals a tool
  error. This shape mirrors the SDK's `AgentToolResult`; see RISK-PIDRIFT for the
  drift control that keeps the local mirror honest.
- **Cache entry** — key = `hash(embedderName + "\n" + chunkText)`, value =
  `number[]` (FR-CACHE-CONTENTKEY).
- **pgvector schema** — table `rag_chunks(id text primary key, source text,
  start_offset int, text text, embedding vector(N))` with a companion
  `rag_meta(embedder text, dims int)` singleton row for the dimension guard; a
  cosine index (`vector_cosine_ops`) accelerates the `<=>` distance operator.
  Similarity is derived as `1 - (embedding <=> query)`; `N` equals the active
  embedder's dimension (256 deterministic / 1536 OpenAI). `replaceCorpus` runs
  as a single transaction (delete-all-then-insert for the teaching corpus) so
  the persisted set matches the current corpus exactly.

## Build, Release & Deployment

- **Build:** `npm run build` runs `tsc --noEmit`; there is no bundling step.
- **Default deployment:** none required — the extension and CLI run directly on
  Node.js 18+ with the in-memory store and deterministic embedder, offline.
- **Optional pgvector deployment:** a checked-in `docker-compose.yml` starts
  `pgvector/pgvector:pg16`; a learner runs one compose command, sets the
  connection string in `rag.config.json`, and re-indexes (NFR-DEPLOY-COMPOSE).
  The connection string is the only new operational input and carries no secret
  in the default local setup.

## Documentation

- README gains sections for the agent search tool, PDF conversion, and the
  optional pgvector backend, including the compose command and re-index caveat
  (NFR-DOC-NEWFEATURES).
- `docs/rag-teaching.html` diagrams are updated so the tool-invocation flow
  replaces the old auto-injection flow, and the pgvector and PDF paths appear.
- Material decisions are captured as ADRs under `docs/adr/`.

## Design Decisions

### DEC-OFFLINE
Default to a local deterministic embedder and in-memory store so the tutorial
runs with no network and no secrets. Rationale: reproducibility and zero setup
for learners (NFR-PORT-OFFLINE, NFR-DET-REPEATABLE).

### DEC-INMEM
Keep the in-memory cosine store as the **default** backend, rebuilt each run.
Rationale: simplest possible store for teaching; persistence is now an opt-in
alternative rather than the only option (FR-RETR-COSINESCORE, C-CORE-PURE).

### DEC-REGISTRY
Select embedders by name through a registry whose core seed holds only the
deterministic embedder; shell entry points register the OpenAI embedder into it
so the core never imports shell transport. Rationale: a learner switches
deterministic ↔ OpenAI by editing one config key while the offline default path
stays free of network code (FR-EMBED-SELECTBYNAME, NFR-PORT-OFFLINE).

### DEC-CACHE
Cache embeddings content-addressed by embedder name plus chunk text. Rationale:
avoid recomputation and paid API calls across runs (FR-CACHE-REUSEONHIT).

### DEC-ASYNC
The embedder interface is async. Rationale: accommodates network embedders
without changing the pipeline (FR-EMBED-VECTORIZE).

### DEC-PIAPI
Model the Pi host API structurally instead of importing the SDK at runtime.
Rationale: preserves the offline default and avoids coupling the core to a
specific SDK version (NFR-PORT-OFFLINE). See docs/adr/ADR-PIAPI.md.

### DEC-AGENTTOOL
Replace automatic per-turn context injection with an agent-invokable Pi tool
registered through `registerTool`. Serialise ranked hits into the result
`content` text (what the model reads) and keep raw structured hits in `details`
(for the TUI). Rationale: the learner observes the agent *choosing* to retrieve,
which is the pedagogical point of on-demand RAG; the content/details split
matches the Pi tool contract (FR-AGENT-REGISTERTOOL, FR-AGENT-TOOLHITS,
FR-AGENT-NOAUTOINJECT). See docs/adr/ADR-AGENTTOOL.md.

### DEC-PDFLIB
Use `unpdf` for PDF text extraction. Rationale: pure-JS, offline, no native
addons, no OCR — a good fit for text-based PDFs and the offline constraint; a
separate convert step writes Markdown the indexer already understands
(FR-PDF-DETECTTEXT, NFR-PDF-OFFLINE). See docs/adr/ADR-PDFLIB.md.

### DEC-PGVECTOR
Provide an optional PostgreSQL + pgvector backend using `pg` and the `pgvector`
npm helper, with cosine distance (`<=>`) and a stored embedder/dimension guard.
Rationale: lets a learner see a real vector database and persistence while the
in-memory store stays the default; pgvector is the most widely used open-source
option and needs only one docker-compose service (FR-STORE-SELECTBACKEND,
FR-STORE-DIMCHECK, NFR-STORE-PARITY). See docs/adr/ADR-PGVECTOR.md.

### DEC-STOREASYNC
Make IFACE-VECTORSTORE async. Rationale: a network-backed backend cannot honour
a synchronous contract; async mirrors the existing DEC-ASYNC embedder seam and
keeps one store interface for both backends (FR-STORE-QUERYSIMILARITY).

### DEC-STOREINJECT
Construct the concrete store in the shell (COMP-STOREFACTORY) and inject it into
the core pipeline. Rationale: keeps LAYER-CORE free of `pg` so the default path
stays offline and the layering rule (shell → core) holds (C-CORE-PURE,
FR-STORE-SELECTBACKEND).

## Test Strategy

Tests are vitest unit/acceptance tests unless noted. Each obligation names the
component(s) it exercises and the requirement or decision it discharges. Per the
plain-name convention, test titles stay in plain English and the traceability
ids live in a leading in-block comment.

### Core obligations
- **TEST-CONFIG-DEFAULTS** — Verifies COMP-CONFIG resolves defaults, rejects an
  unknown embedder, and reads the new backend/connection keys. Covers
  FR-CONFIG-DEFAULTS, NFR-REL-CONFIGERROR, FR-STORE-SELECTBACKEND.
- **TEST-LOADER-CORPUS** — Verifies COMP-LOADER reads corpus files and assigns
  stable source ids. Covers FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID.
- **TEST-CHUNKER-SPLIT** — Verifies COMP-CHUNKER splits with overlap and enforces
  the overlap-less-than-size guard. Covers FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP.
- **TEST-EMBEDDER-DETERMINISM** — Verifies COMP-EMBEDDER produces deterministic,
  L2-normalised vectors and selects by name. Covers FR-EMBED-DETERMINISTIC,
  FR-EMBED-SELECTBYNAME, FR-EMBED-UNITNORM.
- **TEST-CACHE-REUSE** — Verifies COMP-CACHE reuses vectors and keys by embedder
  name. Covers FR-CACHE-REUSEONHIT, FR-CACHE-CONTENTKEY.
- **TEST-STORE-RANKING** — Verifies COMP-STORE ranking, top-k, min-score, and the
  zero-vector empty result. Covers FR-RETR-COSINESCORE, FR-RETR-TOPK,
  FR-RETR-MINSCORE, FR-RETR-ZEROVECTOR.
- **TEST-PIPELINE-BUILD** — Verifies COMP-PIPELINE indexes end to end with an
  injected store and reports counts. Covers FR-INDEX-BUILDONEPASS,
  FR-INDEX-REPORTCOUNTS.
- **TEST-FORMAT-RENDER** — Verifies COMP-FORMAT renders hit blocks and stats.
  Covers FR-AGENT-TOOLHITS, FR-INSPECT-STATS.

### Shell obligations
- **TEST-OPENAI-TRANSPORT** — Verifies COMP-OPENAI calls the endpoint through an
  injected transport double and normalises results, with no live network. Covers
  FR-EMBED-VECTORIZE, DEC-ASYNC.
- **TEST-LOADENV-APPLY** — Verifies COMP-LOADENV applies `.env` values for the
  OpenAI path. Covers FR-EMBED-VECTORIZE, DEC-REGISTRY.
- **TEST-PDF-EXTRACT** — Verifies COMP-PDF writes Markdown for a text PDF, skips a
  no-text PDF with a reason, and never touches the network. Covers
  FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT, NFR-PDF-OFFLINE.
- **TEST-STOREFACTORY-SELECT** — Verifies COMP-STOREFACTORY returns the in-memory
  store by default and surfaces a clear error when a pgvector connection fails.
  Covers FR-STORE-SELECTBACKEND, FR-STORE-CONNECT.
- **TEST-PGVECTOR-PERSIST** — Integration (docker-compose Postgres). Verifies
  COMP-PGVECTORSTORE ensures schema, guards dimension mismatch, upserts, queries
  by cosine, and persists across runs. Covers FR-STORE-ENSURESCHEMA,
  FR-STORE-DIMCHECK, FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY,
  FR-STORE-PERSISTACROSSRUNS.
- **TEST-PGVECTOR-PARITY** — Integration. Verifies COMP-PGVECTORSTORE returns the
  same ranked hits as COMP-STORE for identical inputs. Covers NFR-STORE-PARITY.
- **TEST-EXTENSION-TOOL** — Verifies COMP-EXTENSION registers the tool, validates
  query input, returns structured hits whose `content` is a Pi content-block
  array (`[{ type: "text", text }]`, guarding against the string-vs-array
  regression) plus `details`, returns an explicit empty result below min-score,
  and never auto-injects. Covers FR-PI-REGISTER, FR-PI-BUILDONSTART,
  FR-AGENT-REGISTERTOOL, FR-AGENT-TOOLQUERY, FR-AGENT-TOOLVALIDATE,
  FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY, FR-AGENT-NOAUTOINJECT.
- **TEST-PIHOST-CONFORMANCE** — Type-only. Asserts the local `ToolDefinition` /
  `AgentToolResult` mirrors are assignable to the Pi SDK's real types, so shape
  drift fails the type-check without a runtime SDK dependency. Drift control for
  RISK-PIDRIFT (DEC-PIAPI).
- **TEST-EXTENSION-PISMOKE** — Manual/smoke. Loads `src/extension.ts` into a real
  `pi -p -e` process, invokes `rag_search`, and asserts it renders without
  crashing and resolves `OPENAI_API_KEY` from `~/.env`. Drift control for
  RISK-PIDRIFT that the FakePiHost double cannot provide.
- **TEST-CLI-COMMANDS** — Manual/smoke. Exercises COMP-CLI `index`, `query`,
  `stats`, `convert-pdf`, and the `--corpus <dir>` override (a run against an
  overridden corpus reports that corpus, config file untouched). Covers
  FR-INSPECT-STATS, FR-PDF-WRITEMD.
- **TEST-ASK-SMOKE** — Manual/smoke. Runs COMP-ASK end to end on the sample
  corpus. Covers FR-INDEX-BUILDONEPASS, FR-RETR-COSINESCORE.
- **TEST-DEPLOY-COMPOSE** — Manual. Verifies the docker-compose service brings up
  pgvector for COMP-PGVECTORSTORE. Covers NFR-DEPLOY-COMPOSE.
- **TEST-DOC-FEATURES** — Manual/docs. Verifies README and the teaching HTML
  document the new COMP-EXTENSION tool, COMP-PDF, and COMP-PGVECTORSTORE
  features. Covers NFR-DOC-NEWFEATURES.

## Risks & Trade-offs

### RISK-EMBEDQUAL
The deterministic embedder is a teaching stand-in, not a semantic model, so
recall is limited. Mitigation: offer the OpenAI embedder for realistic runs;
document the trade-off. Refs RISK-EMBEDQUAL, FR-EMBED-SELECTBYNAME.

### RISK-PIDRIFT
The extension programs against a **hand-authored structural mirror** of the Pi
host API (DEC-PIAPI) instead of importing the vendor SDK types, so the local
`IFACE-PIHOST` / `AgentToolResult` declarations can silently drift from the real
contract. This risk materialised: the tool returned `content` as a string while
the host requires an array of content blocks, and the extension omitted the
`.env` load the host does not perform itself; both defects shipped with all unit
gates green because every test ran against a self-authored `FakePiHost` double
that was never reconciled with reality. Mitigation (drift control):
1. **Type-conformance check** — a type-only test asserts the local
   `ToolDefinition` / `AgentToolResult` are assignable to the SDK's real types,
   catching shape drift (e.g. `content: string` vs content-block array) at
   compile time without adding a runtime dependency (preserves DEC-PIAPI).
2. **Real-host smoke test** — load `src/extension.ts` into an actual `pi -p -e`
   process, invoke `rag_search`, and assert it renders without crashing and that
   the env-dependent embedder path works; this exercises the boundary the fake
   cannot (TEST-EXTENSION-PISMOKE).
3. Keep the mirrored surface small and pin the tested SDK version in docs.
Do not treat passing unit tests against `FakePiHost` as verification of the Pi
contract. Verified by TEST-EXTENSION-TOOL (content-block shape + env load),
TEST-PIHOST-CONFORMANCE, and TEST-EXTENSION-PISMOKE.

### RISK-TOOLADOPTION
Because retrieval is no longer auto-injected, the agent might not call the search
tool, leaving a turn without context. Mitigation: a clear tool description and
prompt guidance nudge the agent to search; the empty-result path is explicit so
absence of hits is visible, not silent (FR-AGENT-TOOLEMPTY,
FR-AGENT-NOAUTOINJECT).

### RISK-CACHEGROWTH
The embedding cache grows with the corpus. Mitigation: content-addressed keys
avoid duplicates; the cache path is configurable and disposable (DEC-CACHE).

### RISK-PILATENCY
A large corpus can slow index build inside Pi start-up. Mitigation: cache reuse
and a small teaching corpus keep builds quick; the performance NFRs bound this path.

### RISK-SECRET
The OpenAI path needs an API key that must not be committed. Mitigation:
`.env`/env var only, `.gitignore` coverage, and no key in `rag.config.json`.

### RISK-PGVECTOR
The pgvector backend depends on a reachable PostgreSQL and on matching
embedder dimensions; a wrong connection string or a switched embedder without a
re-index would fail. Mitigation: COMP-STOREFACTORY surfaces connection errors
clearly, COMP-PGVECTORSTORE enforces the dimension guard (FR-STORE-DIMCHECK),
and docs state the re-index requirement. Verified by TEST-PGVECTOR-PERSIST.

### RISK-PDFFIDELITY
Text extraction from PDFs can drop layout or produce noisy text, and scanned
PDFs have no extractable text at all. Mitigation: scope is text-based PDFs only;
no-text PDFs are skipped with a reported reason (FR-PDF-SKIPNOTEXT); the learner
reviews the generated Markdown before indexing. Verified by TEST-PDF-EXTRACT.

## Traceability Matrix

| Requirement | Component(s) | Interface(s) | Test obligation(s) |
| --- | --- | --- | --- |
| FR-CONFIG-DEFAULTS | COMP-CONFIG | IFACE-CONFIG | TEST-CONFIG-DEFAULTS |
| NFR-REL-CONFIGERROR | COMP-CONFIG | IFACE-CONFIG | TEST-CONFIG-DEFAULTS |
| FR-LOAD-READSUPPORTED | COMP-LOADER | — | TEST-LOADER-CORPUS |
| FR-LOAD-STABLEID | COMP-LOADER | — | TEST-LOADER-CORPUS |
| FR-CHUNK-MAXSIZE | COMP-CHUNKER | — | TEST-CHUNKER-SPLIT |
| FR-CHUNK-OVERLAP | COMP-CHUNKER | — | TEST-CHUNKER-SPLIT |
| FR-EMBED-DETERMINISTIC | COMP-EMBEDDER | IFACE-EMBEDDER | TEST-EMBEDDER-DETERMINISM |
| FR-EMBED-SELECTBYNAME | COMP-EMBEDDER, COMP-LOADENV | IFACE-EMBEDDER | TEST-EMBEDDER-DETERMINISM, TEST-LOADENV-APPLY |
| FR-EMBED-UNITNORM | COMP-EMBEDDER, COMP-OPENAI | IFACE-EMBEDDER | TEST-EMBEDDER-DETERMINISM, TEST-OPENAI-TRANSPORT |
| FR-EMBED-VECTORIZE | COMP-OPENAI, COMP-LOADENV | IFACE-EMBEDDER | TEST-OPENAI-TRANSPORT, TEST-LOADENV-APPLY |
| FR-CACHE-REUSEONHIT | COMP-CACHE | IFACE-EMBCACHE | TEST-CACHE-REUSE |
| FR-CACHE-CONTENTKEY | COMP-CACHE | IFACE-EMBCACHE | TEST-CACHE-REUSE |
| FR-RETR-COSINESCORE | COMP-STORE, COMP-PIPELINE | IFACE-VECTORSTORE | TEST-STORE-RANKING, TEST-ASK-SMOKE |
| FR-RETR-TOPK | COMP-STORE | IFACE-VECTORSTORE | TEST-STORE-RANKING |
| FR-RETR-MINSCORE | COMP-STORE | IFACE-VECTORSTORE | TEST-STORE-RANKING |
| FR-RETR-ZEROVECTOR | COMP-STORE | IFACE-VECTORSTORE | TEST-STORE-RANKING |
| FR-INDEX-BUILDONEPASS | COMP-PIPELINE | IFACE-PIPELINE | TEST-PIPELINE-BUILD, TEST-ASK-SMOKE |
| FR-INDEX-REPORTCOUNTS | COMP-PIPELINE | IFACE-PIPELINE | TEST-PIPELINE-BUILD |
| FR-INSPECT-STATS | COMP-FORMAT, COMP-CLI | — | TEST-FORMAT-RENDER, TEST-CLI-COMMANDS |
| FR-PI-REGISTER | COMP-EXTENSION | IFACE-PIHOST | TEST-EXTENSION-TOOL |
| FR-PI-BUILDONSTART | COMP-EXTENSION | IFACE-PIHOST, IFACE-PIPELINE | TEST-EXTENSION-TOOL |
| FR-AGENT-REGISTERTOOL | COMP-EXTENSION | IFACE-PIHOST | TEST-EXTENSION-TOOL |
| FR-AGENT-TOOLQUERY | COMP-EXTENSION | IFACE-PIHOST, IFACE-PIPELINE | TEST-EXTENSION-TOOL |
| FR-AGENT-TOOLVALIDATE | COMP-EXTENSION | IFACE-PIHOST | TEST-EXTENSION-TOOL |
| FR-AGENT-TOOLHITS | COMP-EXTENSION, COMP-FORMAT | IFACE-PIHOST | TEST-EXTENSION-TOOL, TEST-FORMAT-RENDER |
| FR-AGENT-TOOLEMPTY | COMP-EXTENSION | IFACE-PIHOST | TEST-EXTENSION-TOOL |
| FR-AGENT-NOAUTOINJECT | COMP-EXTENSION | IFACE-PIHOST | TEST-EXTENSION-TOOL |
| FR-PDF-DETECTTEXT | COMP-PDF | IFACE-PDFCONVERT | TEST-PDF-EXTRACT |
| FR-PDF-WRITEMD | COMP-PDF, COMP-CLI | IFACE-PDFCONVERT | TEST-PDF-EXTRACT, TEST-CLI-COMMANDS |
| FR-PDF-SKIPNOTEXT | COMP-PDF | IFACE-PDFCONVERT | TEST-PDF-EXTRACT |
| FR-STORE-SELECTBACKEND | COMP-STOREFACTORY, COMP-CONFIG | IFACE-STOREFACTORY | TEST-STOREFACTORY-SELECT, TEST-CONFIG-DEFAULTS |
| FR-STORE-CONNECT | COMP-STOREFACTORY, COMP-PGVECTORSTORE | IFACE-STOREFACTORY | TEST-STOREFACTORY-SELECT, TEST-PGVECTOR-PERSIST |
| FR-STORE-ENSURESCHEMA | COMP-PGVECTORSTORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PERSIST |
| FR-STORE-DIMCHECK | COMP-PGVECTORSTORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PERSIST |
| FR-STORE-UPSERT | COMP-PGVECTORSTORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PERSIST |
| FR-STORE-QUERYSIMILARITY | COMP-PGVECTORSTORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PERSIST |
| FR-STORE-PERSISTACROSSRUNS | COMP-PGVECTORSTORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PERSIST |
| NFR-STORE-PARITY | COMP-PGVECTORSTORE, COMP-STORE | IFACE-VECTORSTORE | TEST-PGVECTOR-PARITY |
| NFR-PDF-OFFLINE | COMP-PDF | IFACE-PDFCONVERT | TEST-PDF-EXTRACT |
| NFR-DEPLOY-COMPOSE | COMP-PGVECTORSTORE | — | TEST-DEPLOY-COMPOSE |
| NFR-DOC-NEWFEATURES | COMP-EXTENSION, COMP-PDF, COMP-PGVECTORSTORE | — | TEST-DOC-FEATURES |
| NFR-PORT-OFFLINE | COMP-EMBEDDER, COMP-STORE | — | TEST-EMBEDDER-DETERMINISM, TEST-STORE-RANKING |
| NFR-DET-REPEATABLE | COMP-EMBEDDER | IFACE-EMBEDDER | TEST-EMBEDDER-DETERMINISM |
| NFR-NODE-VERSION18 | COMP-ASK | — | TEST-ASK-SMOKE |
