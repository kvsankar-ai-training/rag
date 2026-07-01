# Software Design Document: RAG Teaching Extension for the Pi Coding Agent

**Document version:** 1.0
**Status:** Draft for human review
**Parent spec:** `srs-rag.md` (v2.0, VERDICT PASS)
**Scope:** Product/system (small, self-contained teaching application)
**Implementation Readiness:** Code-ready — this design documents the as-built system and is
traceable to the approved spec.

> Retrofit note: The implementation preceded this document. The design describes the system as
> built and is the basis for `plan.md`. Future behavior changes should revise this design first.

---

## Overview

The system is a Retrieval-Augmented Generation (RAG) teaching application packaged as a
TypeScript extension for the Pi coding agent. It exposes every pipeline stage — load, chunk,
embed, store, retrieve, inject — as an independently callable unit so a learner can inspect each
stage. The default path runs offline and deterministically with no third-party runtime package;
an opt-in neural embedder and a disk-backed embedding cache extend the default without changing
the core contracts. Retrieved chunks are injected into the model context on the Pi
`before_agent_start` event, and two inspection commands plus a standalone `ask` command let the
learner observe retrieval and end-to-end generation.

The design favors inspectability and testability first, determinism and offline operation on the
default path, replaceability of the embedder, and low incidental complexity. Raw retrieval
quality is not a goal.

## Tech Stack

- **Language:** TypeScript on the Node.js runtime, version 18 or later (NFR-NODE-VERSION18).
- **Execution:** `tsx` runs the TypeScript sources directly; `tsc --noEmit` type-checks.
- **Testing:** `vitest` for acceptance tests.
- **Runtime dependencies on the default path:** Node.js built-in modules only — no third-party
  package (NFR-PORT-OFFLINE).
- **Opt-in dependency:** the platform `fetch` API for the OpenAI embedder, isolated from the
  default path.

## Drivers & Constraints

- Each pipeline stage must be an independently callable, unit-testable unit (NFR-TEST-UNITCALLABLE).
- The default pipeline must issue no network request and require no third-party runtime package
  (NFR-PORT-OFFLINE), and the default embedder must be deterministic (NFR-DET-REPEATABLE).
- The embedder must be replaceable by configuration (FR-EMBED-SELECTBYNAME).
- Embedding work must be reusable across runs through a content-addressed cache (FR-CACHE-READPATH
  through FR-CACHE-WRITEFILE).
- Pi integration must not fork or modify Pi internals; the extension depends only on a local
  structural view of the host API (A-3).
- The vector store is held in memory only and is rebuilt each run (C-1).

## Layers

- **LAYER-CORE** — The pipeline stages and pure data transforms. Every unit in this layer is
  callable in a test with no Pi host and no process side effects beyond the embedding-cache file
  and corpus reads.
- **LAYER-SHELL** — Process entry points and side-effecting adapters: argument parsing, standard
  output, environment loading, child-process spawning, and Pi registration.

## Components

- **COMP-CONFIG** — Holds defaults, the configuration shape, and validation.
  - Layer: LAYER-CORE. File: `src/config.ts`.
  - Requirements: FR-CONFIG-DEFAULTS, FR-CHUNK-OVERLAPGUARD, NFR-REL-CONFIGERROR.
  - Contract: `resolveConfig(partial)` applies documented defaults; `validateConfig(config)`
    throws `ConfigError` for an invalid value such as overlap not below chunk size.
- **COMP-LOADER** — Loads supported documents, assigns stable ids, skips unsupported files,
  warns on an empty corpus, and reports a missing corpus directory.
  - Layer: LAYER-CORE. File: `src/loader.ts`.
  - Requirements: FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, FR-LOAD-SKIPUNSUPPORTED, FR-LOAD-MISSINGDIR, FR-LOAD-EMPTYCORPUS.
  - Contract: `loadCorpus(path)` returns documents, skipped paths, and warnings; throws
    `CorpusNotFoundError` when the directory is absent.
- **COMP-CHUNKER** — Splits document text into fixed-size character chunks with overlap.
  - Layer: LAYER-CORE. File: `src/chunker.ts`.
  - Requirements: FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP, FR-CHUNK-OFFSETS.
  - Contract: `chunkText(docId, text, size, overlap)` returns chunks carrying source id and
    start offset.
- **COMP-EMBEDDER** — Defines the embedder contract, the deterministic default embedder, the
  unit-normalization helper, and the name-keyed registry.
  - Layer: LAYER-CORE. File: `src/embedder.ts`.
  - Requirements: FR-EMBED-VECTORIZE, FR-EMBED-DETERMINISTIC, FR-EMBED-UNITNORM, FR-EMBED-SELECTBYNAME, NFR-DET-REPEATABLE.
  - Contract: implements IFACE-EMBEDDER with a token-hashing deterministic embedder; exposes a
    registry that selects the active embedder by name.
- **COMP-OPENAI** — An opt-in neural embedder calling the OpenAI embeddings endpoint, batched
  and unit-normalized, isolated so the default path stays offline.
  - Layer: LAYER-SHELL. File: `src/openaiEmbedder.ts`.
  - Requirements: FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM, FR-EMBED-SELECTBYNAME.
  - Depends on: IFACE-EMBEDDER.
  - Contract: lazily reads the API key; injectable transport for offline tests.
- **COMP-CACHE** — Derives content keys and stores computed vectors on disk.
  - Layer: LAYER-CORE. File: `src/embeddingCache.ts`.
  - Requirements: FR-CACHE-READPATH, FR-CACHE-CONTENTKEY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE.
  - Contract: implements IFACE-EMBCACHE with a content key derived from text, embedder name, and
    dimension count; loads tolerantly and persists when changed.
- **COMP-STORE** — Holds chunks with their vectors and ranks them by cosine similarity.
  - Layer: LAYER-CORE. File: `src/vectorStore.ts`.
  - Requirements: FR-INDEX-STORECHUNK, FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE, FR-RETR-EMPTYSTORE, FR-RETR-SOURCEANDSCORE, FR-RETR-ZEROVECTOR.
  - Contract: implements IFACE-VECTORSTORE with `add` and `search` returning top-k hits above
    the minimum score, each carrying source id and score; a zero-magnitude query yields no hits.
- **COMP-PIPELINE** — Wires loading, chunking, embedding with the cache, and storage into one
  index build, and performs query retrieval.
  - Layer: LAYER-CORE. File: `src/pipeline.ts`.
  - Requirements: FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-RETR-EMBEDQUERY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE.
  - Depends on: IFACE-CONFIG, IFACE-VECTORSTORE, IFACE-EMBEDDER, IFACE-EMBCACHE.
  - Contract: implements IFACE-PIPELINE with an asynchronous `buildIndex` and `retrieve`.
- **COMP-FORMAT** — Renders the injected context message, the statistics output, and the
  retrieval listing.
  - Layer: LAYER-CORE. File: `src/format.ts`.
  - Requirements: FR-PI-FORMATCHUNKS, FR-INSPECT-STATS.
  - Contract: pure functions over hits and configuration returning display strings.
- **COMP-EXTENSION** — The Pi adapter: builds the index once on session start, injects retrieved
  context before each turn, and registers the inspection commands.
  - Layer: LAYER-SHELL. File: `src/extension.ts`.
  - Requirements: FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-PI-RETRIEVEONEVENT, FR-PI-INJECTMESSAGE, FR-PI-SKIPWHENEMPTY, FR-INSPECT-STATS, FR-INSPECT-QUERY.
  - Depends on: IFACE-PIPELINE, IFACE-PIHOST.
  - Contract: a default factory registers handlers and commands through the host; uses
    COMP-FORMAT to render messages.
- **COMP-CLI** — The command-line entry point for index building and query inspection.
  - Layer: LAYER-SHELL. File: `src/cli.ts`.
  - Requirements: FR-INSPECT-STATS, FR-INSPECT-QUERY, NFR-DOC-RUNINSTRUCTIONS.
  - Depends on: IFACE-PIPELINE, IFACE-CONFIG.
  - Contract: parses arguments, loads configuration, and prints statistics or retrieval through
    COMP-FORMAT.
- **COMP-ASK** — The end-to-end command that retrieves context and asks Pi to generate in print
  mode with a configurable model and timeout.
  - Layer: LAYER-SHELL. File: `src/ask.ts`.
  - Requirements: FR-RETR-EMBEDQUERY, NFR-NODE-VERSION18.
  - Depends on: IFACE-PIPELINE, IFACE-CONFIG.
  - Contract: spawns the Pi print-mode child process and streams its output.
- **COMP-LOADENV** — Loads environment values from a local file and a home-directory file
  without overwriting existing variables, enabling the opt-in embedder key.
  - Layer: LAYER-SHELL. File: `src/loadEnv.ts`.
  - Requirements: FR-EMBED-SELECTBYNAME.
  - Contract: `loadDotenv()` parses and applies absent-only values.

## Interfaces

- **IFACE-CONFIG** — The resolved configuration record consumed across the pipeline.
  - Owner: COMP-CONFIG.
  - Shape: corpus path, chunk size, chunk overlap, top-k, minimum score, embedder name, and an
    optional embedding cache path.
- **IFACE-EMBEDDER** — The embedder seam.
  - Owner: COMP-EMBEDDER.
  - Shape: `embed(text)` returns a fixed-length unit-length vector synchronously or as a promise;
    an optional `embedMany(texts)` batches. Implemented by the deterministic default in
    COMP-EMBEDDER and by the neural implementation in COMP-OPENAI.
- **IFACE-EMBCACHE** — The embedding-cache seam.
  - Owner: COMP-CACHE.
  - Shape: derive a content key, read a stored vector, store a vector, and persist the file.
- **IFACE-VECTORSTORE** — The vector-store seam.
  - Owner: COMP-STORE.
  - Shape: `add(chunk, vector)` and `search(queryVector, topK, minScore)` returning ranked hits.
- **IFACE-PIPELINE** — The orchestration seam used by every shell entry point.
  - Owner: COMP-PIPELINE.
  - Shape: `buildIndex(config, registry)` returns the populated store with counts and
    diagnostics; `retrieve(store, config, embedder, query)` returns ranked hits.
- **IFACE-PIHOST** — The local structural view of the Pi host API, modeling only the registration
  and lifecycle surface the extension consumes.
  - Owner: COMP-EXTENSION.
  - Shape: register lifecycle handlers for session start and before-agent-start, and register
    named commands.

## Core vs. Shell

LAYER-CORE contains COMP-CONFIG, COMP-LOADER, COMP-CHUNKER, COMP-EMBEDDER, COMP-CACHE,
COMP-STORE, COMP-PIPELINE, and COMP-FORMAT. These hold the pipeline logic and data structures
and run without a Pi host; their only side effects are corpus reads and the embedding-cache file.
LAYER-SHELL contains COMP-EXTENSION, COMP-CLI, COMP-ASK, COMP-OPENAI, and COMP-LOADENV. These
own argument parsing, standard output, environment loading, the network transport, the
child-process spawn, and Pi registration. The split keeps the network-using embedder out of the
default pipeline so the offline guarantee in NFR-PORT-OFFLINE holds, and lets the acceptance tests
drive every core unit directly.

## Key Flows

Index build with cache:

```
caller -> pipeline.buildIndex(config, registry)
  validate config
  load corpus (missing -> report error, empty store)
  chunk each document
  if cache path set:
    derive content key per chunk
    embed only cache misses
    persist new vectors
  add chunk and vector to the store
  return store with document and chunk counts
```

Retrieval: the active embedder embeds the query; the store cosine-scores every chunk, drops
those below the minimum score, sorts by descending score with a stable identifier tie-break, and
returns the top-k hits, each carrying its source id and score; an empty store returns an empty
result without error.

Pi turn injection: on session start the extension builds the index one time; on each turn the
before-agent-start handler retrieves for the prompt and, when hits exist, returns one formatted
context message; when no hit exists it returns nothing and the turn proceeds unchanged.

End-to-end ask: the ask command builds or reuses the index, retrieves context for the query,
formats it, and spawns the Pi print-mode child process with the chosen model and timeout.

## Data Model

- Configuration record: corpus path, chunk size, chunk overlap, top-k, minimum score, embedder
  name, and an optional embedding cache path.
- Loaded document: identifier and text.
- Chunk: source document identifier, start offset, and text.
- Stored chunk: identifier, source document identifier, start offset, text, and vector.
- Search hit: identifier, source document identifier, start offset, text, and similarity score.
- Embedding cache file: a JSON object mapping each content key to a numeric vector. The content
  key combines the embedder name, the dimension count, and the chunk text, so switching the
  embedder cannot collide on stored vectors.
- Vector invariant: every stored and query vector is unit length; the store self-normalizes
  defensively during scoring.

## Design Decisions

- **DEC-OFFLINE** — The default embedder hashes tokens into a fixed number of dimensions, counts
  term frequencies, and scales to unit length. This satisfies the offline and deterministic
  drivers (NFR-PORT-OFFLINE, NFR-DET-REPEATABLE) with no dependency. The trade-off is keyword-only similarity,
  which is acceptable because retrieval quality is out of scope.
- **DEC-INMEM** — The vector store is held in memory and rebuilt each run, honoring C-1 and
  keeping the example inspectable. The trade-off of re-embedding each run is mitigated by
  DEC-CACHE.
- **DEC-PIAPI** — The extension depends on IFACE-PIHOST, a local structural interface, rather
  than importing the Pi software development kit, preserving NFR-PORT-OFFLINE and avoiding a fork. The
  trade-off is that the host shapes are tracked manually against the documented surface.
- **DEC-REGISTRY** — Embedders are selected from a name-keyed registry, and the neural embedder
  lives in its own shell component (COMP-OPENAI) so the default pipeline keeps no network code.
  This satisfies FR-EMBED-SELECTBYNAME and protects the offline scan; the trade-off is the asynchronous
  seam in DEC-ASYNC.
- **DEC-CACHE** — Embeddings are cached on disk under a content key combining embedder name,
  dimension count, and text (FR-CACHE-CONTENTKEY). This makes warm rebuilds much quicker and cannot
  collide across embedders; the trade-off is a disposable cache file excluded from version
  control.
- **DEC-ASYNC** — The embedder `embed` operation may return a value or a promise, letting a
  network embedder participate without changing call sites beyond awaiting. Retrieval became
  asynchronous; the deterministic default stays effectively synchronous.

## Test Strategy

Tests are acceptance tests in `test/acceptance.test.ts`, one scenario per spec acceptance
criterion, deterministic and offline. Doubles include recording and counting in-memory embedders
for the registry and cache behavior, an injected transport for COMP-OPENAI so no network is used,
temporary-directory corpora, and a fake Pi host that records registrations. The component-to-test
allocation is:

| Component | Test level | Acceptance tests |
|-----------|------------|------------------|
| COMP-CONFIG | Acceptance, unit | AT-CONFIG-DEFAULTS, AT-CONFIG-UNKNOWNEMBEDDER, AT-CHUNK-OVERLAPGUARD |
| COMP-LOADER | Acceptance | AT-LOAD-STABLEIDS, AT-LOAD-SKIPUNSUPPORTED, AT-LOAD-MISSINGDIR, AT-LOAD-EMPTYCORPUS |
| COMP-CHUNKER | Acceptance | AT-CHUNK-MAXSIZE, AT-CHUNK-OVERLAP, AT-CHUNK-OFFSETS |
| COMP-EMBEDDER | Acceptance | AT-EMBED-UNITVECTOR, AT-EMBED-DETERMINISTIC, AT-EMBED-SELECTBYNAME |
| COMP-OPENAI | Acceptance with transport double | AT-EMBED-UNITVECTOR, AT-EMBED-SELECTBYNAME |
| COMP-CACHE | Acceptance | AT-CACHE-REUSE, AT-CACHE-CONTENTKEY |
| COMP-STORE | Acceptance | AT-RETR-RANKED, AT-RETR-MINSCORE, AT-RETR-EMPTYSTORE, AT-RETR-SOURCEANDSCORE, AT-RETR-ZEROVECTOR |
| COMP-PIPELINE | Acceptance | AT-INDEX-COUNTS, AT-RETR-RANKED, AT-CACHE-REUSE, AT-PERF-INDEX100 |
| COMP-FORMAT | Acceptance | AT-PI-INJECTMESSAGE, AT-INSPECT-STATS |
| COMP-EXTENSION | Acceptance with fake host | AT-PI-REGISTER, AT-PI-INJECTMESSAGE, AT-PI-SKIPWHENEMPTY |
| COMP-CLI | Acceptance | AT-INSPECT-STATS, AT-INSPECT-QUERY |
| COMP-ASK | Manual and smoke | AT-NODE-VERSION18 |
| COMP-LOADENV | Acceptance | AT-EMBED-SELECTBYNAME |

The portability, determinism, security, and documentation requirements are verified by
AT-PORT-OFFLINE, AT-EMBED-DETERMINISTIC, AT-SEC-NOCODEEVAL, AT-TEST-UNITCALLABLE, and AT-DOC-COMMANDS. The gate for changes is the
installed `check_spec.py` and `check_design.py`, plus `npm test` and `npm run build`.

## Risks & Trade-offs

- **RISK-EMBEDQUAL** — The deterministic embedder mis-ranks abbreviations against full phrases,
  which can confuse a demo. Mitigated by documenting the limitation and offering the opt-in
  neural embedder through DEC-REGISTRY.
- **RISK-PIDRIFT** — The Pi host surface modeled by IFACE-PIHOST may drift from the installed Pi
  version, breaking the extension at runtime. Mitigated by a narrow surface and coverage in
  AT-PI-REGISTER, AT-PI-INJECTMESSAGE, and AT-PI-SKIPWHENEMPTY against a fake host.
- **RISK-CACHEGROWTH** — The embedding-cache file grows as content changes and keeps unused
  keys. Mitigated by treating the file as disposable and excluding it from version control;
  stale keys are simply never read.
- **RISK-PILATENCY** — The Pi print-mode child process in COMP-ASK can be slow or fail on
  authentication. Mitigated by a configurable model, a timeout, and a clear failure message.
- **RISK-SECRET** — The opt-in embedder key could leak. Mitigated by reading the key lazily,
  keeping the environment file out of version control, and never printing it.

## Traceability Matrix

| Component | Interface owned | Requirements | Decisions | Risks |
|-----------|-----------------|--------------|-----------|-------|
| COMP-CONFIG | IFACE-CONFIG | FR-CONFIG-DEFAULTS, FR-CHUNK-OVERLAPGUARD, NFR-REL-CONFIGERROR | DEC-INMEM | |
| COMP-LOADER | | FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, FR-LOAD-SKIPUNSUPPORTED, FR-LOAD-MISSINGDIR, FR-LOAD-EMPTYCORPUS | | |
| COMP-CHUNKER | | FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP, FR-CHUNK-OFFSETS | | |
| COMP-EMBEDDER | IFACE-EMBEDDER | FR-EMBED-VECTORIZE, FR-EMBED-DETERMINISTIC, FR-EMBED-UNITNORM, FR-EMBED-SELECTBYNAME, NFR-DET-REPEATABLE | DEC-OFFLINE, DEC-REGISTRY, DEC-ASYNC | RISK-EMBEDQUAL |
| COMP-OPENAI | | FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM, FR-EMBED-SELECTBYNAME | DEC-REGISTRY, DEC-ASYNC | RISK-SECRET |
| COMP-CACHE | IFACE-EMBCACHE | FR-CACHE-READPATH, FR-CACHE-CONTENTKEY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE | DEC-CACHE | RISK-CACHEGROWTH |
| COMP-STORE | IFACE-VECTORSTORE | FR-INDEX-STORECHUNK, FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE, FR-RETR-EMPTYSTORE, FR-RETR-SOURCEANDSCORE, FR-RETR-ZEROVECTOR | DEC-INMEM | |
| COMP-PIPELINE | IFACE-PIPELINE | FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-RETR-EMBEDQUERY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE | DEC-CACHE | |
| COMP-FORMAT | | FR-PI-FORMATCHUNKS, FR-INSPECT-STATS | | |
| COMP-EXTENSION | IFACE-PIHOST | FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-PI-RETRIEVEONEVENT, FR-PI-INJECTMESSAGE, FR-PI-SKIPWHENEMPTY, FR-INSPECT-STATS, FR-INSPECT-QUERY | DEC-PIAPI | RISK-PIDRIFT |
| COMP-CLI | | FR-INSPECT-STATS, FR-INSPECT-QUERY, NFR-DOC-RUNINSTRUCTIONS | | |
| COMP-ASK | | FR-RETR-EMBEDQUERY, NFR-NODE-VERSION18 | | RISK-PILATENCY |
| COMP-LOADENV | | FR-EMBED-SELECTBYNAME | DEC-REGISTRY | RISK-SECRET |
