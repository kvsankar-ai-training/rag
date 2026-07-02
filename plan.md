# Work Plan: RAG Teaching Extension v3.0 Delta

- Parent specification: srs-rag.md (v3.0)
- Parent design: design.md (v2.0)
- Work Scope: Feature/component
- Plan Type: Implementation
- Implementation Readiness: Code-ready

## Overview

Goal: implement the v3.0 delta on the existing offline-first RAG teaching
extension — an agent-invocable Pi search tool that replaces auto-injection,
offline PDF-to-Markdown conversion, and an optional persistent pgvector backend
behind an async store seam — as small, tests-first pull requests. Stack:
TypeScript on Node.js 18+, vitest for tests, `tsc --noEmit` for type-checking,
npm scripts for build/run. Branching model: short-lived branches off `master`,
one branch per PR, squash-merge; no hosted CI exists, so each PR's gate is
`npm run build` plus `npm test` run locally and green before merge. Git
worktrees are recommended for the independent Wave A branches. Done-definition
per PR: Red/Green TDD complete, all new and existing vitest tests green, type
check clean, touched docs updated, and the PR's cited requirements verified by a
concrete oracle.

Already-shipped baseline behavior (loading, chunking, caching, in-memory
retrieval, deterministic and OpenAI embedders, CLI query) is not re-implemented;
its spec/design IDs are held by `WORK-BASELINE-REGRESSION`, a lightweight
alignment item that annotates existing tests with their design `TEST-`/`AT-`
identifiers in leading docstrings and fills any missing baseline obligation.

## Strategy

Every implementation PR follows Red/Green/Refactor TDD: write failing tests
first (Red), add the minimal code to pass (Green), then refactor with tests
green. Each PR changes at most 300 LOC of production plus test code and owns one
focused concern. PRs are ordered so each merges green with no dependency on a
later PR; the async store seam and config keys land before the store factory,
which lands before the agent tool and the pgvector backend, which land before
docker-compose and documentation.

Store selection uses dependency injection: shell entry points build the concrete
store through a factory and inject it into the core pipeline, so `LAYER-CORE`
never imports `pg`, `unpdf`, or Pi SDK transport, preserving the offline default
path. New third-party dependencies are introduced only in the PR that first
needs them: `unpdf` in the PDF PR and `pg` plus `pgvector` in the pgvector PR.
The Pi tool parameter schema uses the TypeBox `Type` builder provided by the Pi
host, so no `typebox` dependency is added. LOC estimates count hand-written
source and test lines; machine-generated `package-lock.json` changes are
excluded because they are not human-reviewed logic.

Logging strategy: the extension and CLI emit human-readable console diagnostics
(index counts, PDF skip reasons, store connection failures, dimension-mismatch
messages); there is no telemetry backend, matching the teaching scope. Error
handling strategy: configuration, store connection, dimension mismatch, tool
input, and PDF extraction each map to a clear message and a safe outcome rather
than a crash. Build artifact strategy: the only build output is type-checked
JavaScript run through `tsx`; the only deployment artifact is a docker-compose
service for pgvector. Documentation strategy: README and `docs/rag-teaching.html`
are updated in a dedicated PR after the behavior they describe merges.

## Milestones

### MILE-STORE-PLUGGABLE
Async vector-store seam, configuration keys, store factory, and the optional
pgvector backend with local docker-compose provisioning.

### MILE-AGENT-TOOL
Agent-invocable Pi search tool replacing auto-injection, with hit and stats
rendering.

### MILE-PDF-INGEST
Offline PDF-to-Markdown conversion wired into the CLI.

### MILE-RELEASE-DOCS
Documentation refresh and baseline test alignment closing out the release.

## Pull Requests / Child Work Items

### PR-STORE-ASYNCSEAM — async vector-store interface and in-memory store
- Milestone: MILE-STORE-PLUGGABLE.
- Scope: make `IFACE-VECTORSTORE` async and add `init`, `replaceCorpus`, and
  awaited `upsert`/`query`; update the in-memory cosine store and the pipeline
  to await the store. Preserves ranking, top-k, min-score, and zero-vector
  behavior.
- Planned Touch Set: `src/vectorStore.ts`, `src/pipeline.ts`,
  `test/vectorStore.test.ts`, `test/pipeline.test.ts`, `test/acceptance.test.ts`
  (only to migrate direct sync-store calls to the async contract; the
  docstring-ID annotation of baseline tests stays in WORK-BASELINE-REGRESSION).
- Build/Deploy Work: None — no new dependency or artifact.
- Documentation Work: None — no user-visible surface changes; docs handled in
  the documentation PR.
- Logging/Telemetry Work: retain the existing console index-count output through
  the awaited path.
- Error Handling Work: a zero-magnitude query vector returns an empty result
  without throwing.
- Mock UI Dependency: None — no UI surface.
- Test Levels: unit (in-memory store ranking, top-k, min-score, zero-vector),
  component (pipeline index-then-query over the awaited store).
- Contract Fixtures: the `VectorStore` TypeScript interface in
  `src/vectorStore.ts` is the source of truth for both store implementations.
- Verification Oracle: returned `Hit[]` ordering and scores from `query`, and
  the reported chunk/vector counts from an index pass.
- Red: failing unit tests asserting awaited `query` returns ranked hits and an
  empty array for a zero vector (`TEST-STORE-RANKING`, `AT-RETR-RANKED`,
  `AT-RETR-ZEROVECTOR`); failing component test asserting `replaceCorpus` then
  `query` returns expected hits (`TEST-PIPELINE-BUILD`, `AT-INDEX-COUNTS`).
- Green: convert the interface and in-memory store to async, implement `init`
  and transactional-style `replaceCorpus`, and await the store in the pipeline.
- Est LOC: 220.
- COMP: COMP-STORE, COMP-PIPELINE.
- Delivers: FR-RETR-COSINESCORE, FR-RETR-EMBEDQUERY, FR-RETR-EMPTYSTORE,
  FR-RETR-MINSCORE, FR-RETR-SOURCEANDSCORE, FR-RETR-TOPK, FR-RETR-ZEROVECTOR,
  FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-INDEX-STORECHUNK,
  UC-INDEX-BUILD, NFR-PERF-INDEX100; ATs AT-RETR-RANKED, AT-RETR-MINSCORE,
  AT-RETR-ZEROVECTOR, AT-RETR-EMPTYSTORE, AT-RETR-SOURCEANDSCORE,
  AT-INDEX-COUNTS, AT-PERF-INDEX100.
- TEST: TEST-STORE-RANKING, TEST-PIPELINE-BUILD.
- Depends on: none.

### PR-CONFIG-STOREKEYS — configuration for store backend selection
- Milestone: MILE-STORE-PLUGGABLE.
- Scope: add `vectorStoreBackend` (default `memory`) and optional
  `pgConnectionString` to config resolution and validation, rejecting an unknown
  backend with a clear error.
- Planned Touch Set: `src/config.ts`, `rag.config.json`, `test/config.test.ts`.
- Build/Deploy Work: None.
- Documentation Work: None — the new keys are documented in the documentation PR.
- Logging/Telemetry Work: None — configuration is silent on success.
- Error Handling Work: an unknown `vectorStoreBackend` or unknown embedder name
  produces a descriptive configuration error.
- Mock UI Dependency: None.
- Test Levels: unit (defaults resolved, unknown backend rejected, unknown
  embedder rejected).
- Contract Fixtures: the `RagConfig` type in `src/config.ts` is the source of
  truth for config shape.
- Verification Oracle: resolved config object fields and the thrown error
  message for invalid input.
- Red: failing unit tests asserting default `memory` backend and a thrown error
  for an unknown backend (`TEST-CONFIG-DEFAULTS`, `AT-CONFIG-DEFAULTS`,
  `AT-CONFIG-UNKNOWNEMBEDDER`).
- Green: extend `resolveConfig` with the new keys, defaults, and validation.
- Est LOC: 120.
- COMP: COMP-CONFIG.
- Delivers: FR-CONFIG-DEFAULTS, UC-CONFIG-INVALID, NFR-REL-CONFIGERROR; ATs
  AT-CONFIG-DEFAULTS, AT-CONFIG-UNKNOWNEMBEDDER.
- TEST: TEST-CONFIG-DEFAULTS.
- Depends on: none.

### PR-EMBED-REGISTRYPURITY — pure core embedder registry, shell registers OpenAI
- Milestone: MILE-AGENT-TOOL.
- Scope: keep the core `embedder.ts` free of any transport import by seeding its
  registry with only the deterministic embedder, and add a shell composition
  module `src/registry.ts` that registers the OpenAI adapter; repoint the three
  entry points from the core registry to the shell registry with a one-line
  import change. Preserve name-based selection and unit-norm output.
- Planned Touch Set: `src/embedder.ts`, `src/registry.ts`,
  `src/openaiEmbedder.ts`, `src/loadEnv.ts`, `src/cli.ts`, `src/ask.ts`,
  `src/extension.ts`, `test/embedder.test.ts`, `test/openaiEmbedder.test.ts`.
- Build/Deploy Work: None.
- Documentation Work: None.
- Logging/Telemetry Work: None.
- Error Handling Work: selecting an unregistered embedder name throws a clear
  error; the OpenAI adapter surfaces a missing-key error from the shell.
- Mock UI Dependency: None.
- Test Levels: unit (deterministic determinism, unit-norm, name selection),
  component (OpenAI adapter over an injected transport double), unit (`.env`
  application in the shell).
- Contract Fixtures: the `Embedder` interface in `src/embedder.ts` is the source
  of truth; the OpenAI adapter test uses a captured embeddings-response fixture,
  not an ad-hoc payload.
- Verification Oracle: identical vectors across two deterministic runs, vector
  L2 norm equal to one, and the embedder instance returned by name.
- Red: failing unit tests that the core registry exposes only the deterministic
  embedder until the shell registers OpenAI (`TEST-EMBEDDER-DETERMINISM`,
  `TEST-OPENAI-TRANSPORT`, `TEST-LOADENV-APPLY`, `AT-EMBED-DETERMINISTIC`,
  `AT-EMBED-SELECTBYNAME`, `AT-EMBED-UNITVECTOR`).
- Green: seed the core registry with the deterministic embedder only, add the
  shell `src/registry.ts` that registers OpenAI, and repoint the entry-point
  imports at the shell registry.
- Est LOC: 180.
- COMP: COMP-EMBEDDER, COMP-OPENAI, COMP-LOADENV.
- Delivers: FR-EMBED-DETERMINISTIC, FR-EMBED-SELECTBYNAME, FR-EMBED-UNITNORM,
  FR-EMBED-VECTORIZE, UC-SWAP-CONFIGURE, NFR-DET-REPEATABLE; ATs
  AT-EMBED-DETERMINISTIC, AT-EMBED-SELECTBYNAME, AT-EMBED-UNITVECTOR.
- TEST: TEST-EMBEDDER-DETERMINISM, TEST-OPENAI-TRANSPORT, TEST-LOADENV-APPLY.
- Depends on: none.

### PR-FORMAT-TOOLHITS — hit and stats rendering
- Milestone: MILE-AGENT-TOOL.
- Scope: render retrieved hits into a stable text block and render index
  statistics, returning both the model-facing text and the structured hit array
  the extension will place in tool `details`.
- Planned Touch Set: `src/format.ts`, `test/format.test.ts`.
- Build/Deploy Work: None.
- Documentation Work: None.
- Logging/Telemetry Work: None — pure formatting.
- Error Handling Work: an empty hit list renders an explicit no-results message.
- Mock UI Dependency: None.
- Test Levels: unit (hit block formatting, stats formatting, empty-list message).
- Contract Fixtures: the `Hit` type in `src/vectorStore.ts` is the source of
  truth for rendered fields.
- Verification Oracle: exact rendered strings for a known hit set and for an
  empty set, and the structured array returned alongside the text.
- Red: failing unit tests asserting the rendered hit block includes source and
  score, and stats output includes chunk and vector counts (`TEST-FORMAT-RENDER`,
  `AT-INSPECT-STATS`).
- Green: implement the hit and stats renderers returning text plus structured
  hits.
- Est LOC: 130.
- COMP: COMP-FORMAT.
- Delivers: FR-INSPECT-STATS, FR-AGENT-TOOLHITS; AT-INSPECT-STATS.
- TEST: TEST-FORMAT-RENDER.
- Depends on: none.

### PR-PDF-CONVERT — offline PDF-to-Markdown conversion and CLI command
- Milestone: MILE-PDF-INGEST.
- Scope: add an offline converter using `unpdf` that extracts text and writes
  `outDir/<basename>.md`, overwriting atomically; treat text empty after
  trimming as a no-text PDF and skip it with a reason; expose a `convert-pdf`
  CLI command.
- Planned Touch Set: `src/pdfConvert.ts`, `src/cli.ts`, `package.json`,
  `package-lock.json`, `test/pdfConvert.test.ts`.
- Build/Deploy Work: add the `unpdf` dependency to `package.json` and lockfile.
- Documentation Work: None here — the command is documented in the documentation PR.
- Logging/Telemetry Work: console output of the written path or the skip reason
  per input file.
- Error Handling Work: a no-text PDF is skipped with a reported reason instead
  of writing an empty file; an unreadable input path produces a clear error.
- Mock UI Dependency: None.
- Test Levels: component (convert a text-bearing fixture PDF to Markdown, skip a
  no-text fixture), integration (CLI `convert-pdf` writes the expected file),
  quality (no network access during conversion).
- Contract Fixtures: two committed fixture PDFs under `test/fixtures/` (one
  text-bearing, one image-only) are the source of truth for extraction behavior.
- Verification Oracle: the written Markdown file contents for the text PDF, the
  skip result for the no-text PDF, and the absence of any outbound request.
- Red: failing tests asserting a `.md` file is written for the text fixture and
  a skip reason is returned for the no-text fixture (`TEST-PDF-EXTRACT`,
  `TEST-CLI-COMMANDS`, `AT-PDF-CONVERTMD`, `AT-PDF-SKIPNOTEXT`, `AT-PDF-OFFLINE`).
- Green: implement `convertPdf` with `unpdf`, atomic write, and the CLI command.
- Est LOC: 230.
- COMP: COMP-PDF, COMP-CLI.
- Delivers: FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT, UC-PDF-CONVERT,
  NFR-PDF-OFFLINE; ATs AT-PDF-CONVERTMD, AT-PDF-SKIPNOTEXT, AT-PDF-OFFLINE.
- TEST: TEST-PDF-EXTRACT, TEST-CLI-COMMANDS.
- Depends on: none.

### PR-STORE-FACTORY — store selection via dependency injection
- Milestone: MILE-STORE-PLUGGABLE.
- Scope: add a shell factory that builds the in-memory store by default, calls
  the store's `init` with the active embedder name and dimension, and injects it
  into the pipeline at CLI and extension entry points. The pgvector branch is a
  guarded stub that throws a clear not-yet-connected error until the pgvector backend PR lands.
- Planned Touch Set: `src/storeFactory.ts`, `src/cli.ts`, `src/extension.ts`,
  `test/storeFactory.test.ts`.
- Build/Deploy Work: None.
- Documentation Work: None.
- Logging/Telemetry Work: None on the memory path.
- Error Handling Work: a requested backend that cannot be constructed surfaces a
  descriptive error rather than a silent fallback.
- Mock UI Dependency: None.
- Test Levels: component (factory returns the in-memory store by default; a
  forced connection failure surfaces a descriptive error).
- Contract Fixtures: the `IFACE-STOREFACTORY` `createStore` signature in
  `src/storeFactory.ts` is the source of truth.
- Verification Oracle: the concrete store type returned for the default config
  and the thrown error for an unreachable backend.
- Red: failing component tests asserting default `memory` selection and a
  descriptive error on a forced connection failure (`TEST-STOREFACTORY-SELECT`,
  `AT-STORE-SELECT`, `AT-STORE-CONNECTERROR`).
- Green: implement `createStore` with backend selection, `init` wiring, and
  entry-point injection.
- Est LOC: 170.
- COMP: COMP-STOREFACTORY.
- Delivers: FR-STORE-SELECTBACKEND, UC-STORE-SELECT; ATs AT-STORE-SELECT,
  AT-STORE-CONNECTERROR.
- TEST: TEST-STOREFACTORY-SELECT.
- Depends on: PR-STORE-ASYNCSEAM, PR-CONFIG-STOREKEYS.

### PR-AGENT-SEARCHTOOL — agent-invocable Pi search tool
- Milestone: MILE-AGENT-TOOL.
- Scope: register a `rag_search` Pi tool with a TypeBox parameter schema,
  validate the query, run retrieval through the pipeline, return formatted hit
  text in `content` and structured hits in `details`, return an explicit empty
  result below min-score, and remove the `before_agent_start` auto-injection.
- Planned Touch Set: `src/extension.ts`, `test/extension.test.ts`.
- Build/Deploy Work: None — the TypeBox `Type` builder is provided by the Pi
  host per the design, so no dependency is added.
- Documentation Work: None here — behavior is documented in the documentation PR.
- Logging/Telemetry Work: console notice on index build at start and on tool
  invocation.
- Error Handling Work: a missing or non-string query throws a tool error;
  retrieval honors the abort signal; no context is injected automatically.
- Mock UI Dependency: None.
- Test Levels: component (tool registration, query validation, hits in content
  plus details, empty result below min-score, no auto-injection), contract (the
  returned `AgentToolResult` shape).
- Contract Fixtures: a Pi host double implementing `IFACE-PIHOST` in the test
  file is the source of truth for `registerTool` and result shape.
- Verification Oracle: the registered tool definition, the `AgentToolResult`
  `content` text and `details` array for a known corpus, the thrown error for an
  invalid query, and the absence of any injected message.
- Red: failing component tests asserting the tool registers, rejects an invalid
  query, returns hits in content plus details, returns an empty-result message,
  and never injects context (`TEST-EXTENSION-TOOL`, `AT-PI-REGISTER`,
  `AT-AGENT-TOOLVALIDATE`, `AT-AGENT-SEARCHHITS`, `AT-AGENT-SEARCHEMPTY`,
  `AT-AGENT-NOAUTOINJECT`).
- Green: implement `registerTool`, the validated `execute`, result mapping, and
  removal of the injection hook.
- Est LOC: 230.
- COMP: COMP-EXTENSION.
- Delivers: FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-REGISTERTOOL,
  FR-AGENT-TOOLQUERY, FR-AGENT-TOOLVALIDATE, FR-AGENT-TOOLHITS,
  FR-AGENT-TOOLEMPTY, FR-AGENT-NOAUTOINJECT, UC-AGENT-SEARCH, UC-EMPTY-NOCONTEXT;
  ATs AT-PI-REGISTER, AT-AGENT-TOOLVALIDATE, AT-AGENT-SEARCHHITS,
  AT-AGENT-SEARCHEMPTY, AT-AGENT-NOAUTOINJECT.
- TEST: TEST-EXTENSION-TOOL.
- Depends on: PR-STORE-FACTORY, PR-FORMAT-TOOLHITS, PR-EMBED-REGISTRYPURITY.

### PR-DEPLOY-COMPOSE — local pgvector provisioning
- Milestone: MILE-STORE-PLUGGABLE.
- Scope: add a `docker-compose.yml` running `pgvector/pgvector:pg16`, a config
  example connection string, and a smoke check that the service accepts a
  connection.
- Planned Touch Set: `docker-compose.yml`, `rag.config.example.json`,
  `test/deployCompose.test.ts`.
- Build/Deploy Work: the compose service is the deployment artifact; the smoke
  check is a connection dry-run.
- Documentation Work: None here — usage is documented in the documentation PR.
- Logging/Telemetry Work: None beyond the smoke check output.
- Error Handling Work: the smoke check reports a clear failure when the service
  is unreachable.
- Mock UI Dependency: None.
- Test Levels: build/deploy (compose config validates; a connection smoke check
  succeeds when the service is up and reports clearly when it is down).
- Contract Fixtures: the image tag and exposed port in `docker-compose.yml` are
  the source of truth for the smoke check.
- Verification Oracle: a successful connection to the composed service and a
  clear error message when it is absent.
- Red: a failing smoke check asserting a connection to the composed service
  (`TEST-DEPLOY-COMPOSE`, `AT-DEPLOY-COMPOSE`).
- Green: add the compose file, example config, and smoke check.
- Est LOC: 70.
- Delivers: NFR-DEPLOY-COMPOSE; AT-DEPLOY-COMPOSE.
- TEST: TEST-DEPLOY-COMPOSE.
- Depends on: PR-CONFIG-STOREKEYS.

### PR-STORE-PGVECTOR — persistent pgvector backend
- Milestone: MILE-STORE-PLUGGABLE.
- Scope: implement the pgvector backend against `IFACE-VECTORSTORE` using `pg`
  and `pgvector`: connect from the connection string, ensure schema, record and
  validate the embedder/dimension guard, `replaceCorpus` transactionally, query
  by cosine distance converted to similarity, and persist across runs. Wire the
  factory's pgvector branch to this implementation.
- Planned Touch Set: `src/pgVectorStore.ts`, `src/storeFactory.ts`,
  `package.json`, `package-lock.json`, `test/pgVectorStore.test.ts`.
- Build/Deploy Work: add the `pg` and `pgvector` dependencies.
- Documentation Work: None here — provisioning is documented in the documentation PR.
- Logging/Telemetry Work: console messages on connection, schema creation, and
  dimension-mismatch refusal.
- Error Handling Work: a connection failure and an embedder/dimension mismatch
  each raise a descriptive error before any write.
- Mock UI Dependency: None.
- Test Levels: integration (against a docker-compose Postgres: ensure schema,
  dimension guard, upsert, cosine query, persistence across a reconnect),
  integration (parity: same ranked hits as the in-memory store for identical
  L2-normalized inputs).
- Contract Fixtures: the shared `VectorStore` interface plus a fixed small
  embedding set reused by both the in-memory and pgvector parity assertions.
- Verification Oracle: rows persisted and re-queried after a reconnect, the
  refusal error on a dimension change, and hit-for-hit equality of ranked
  results between the two stores.
- Red: failing integration tests for schema/dimguard/upsert/query/persist and
  for parity with the in-memory store (`TEST-PGVECTOR-PERSIST`,
  `TEST-PGVECTOR-PARITY`, `AT-STORE-ENSURESCHEMA`, `AT-STORE-DIMCHECK`,
  `AT-STORE-UPSERTQUERY`, `AT-STORE-PERSIST`, `AT-STORE-PARITY`).
- Green: implement the pgvector store and the factory branch.
- Est LOC: 290.
- COMP: COMP-PGVECTORSTORE.
- Delivers: FR-STORE-CONNECT, FR-STORE-ENSURESCHEMA, FR-STORE-DIMCHECK,
  FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, FR-STORE-PERSISTACROSSRUNS,
  NFR-STORE-PARITY; ATs AT-STORE-ENSURESCHEMA, AT-STORE-DIMCHECK,
  AT-STORE-UPSERTQUERY, AT-STORE-PERSIST, AT-STORE-PARITY.
- TEST: TEST-PGVECTOR-PERSIST, TEST-PGVECTOR-PARITY.
- Depends on: PR-STORE-ASYNCSEAM, PR-STORE-FACTORY, PR-DEPLOY-COMPOSE.

### PR-DOCS-FEATURES — documentation refresh
- Milestone: MILE-RELEASE-DOCS.
- Scope: update README and `docs/rag-teaching.html` to document the agent search
  tool (replacing auto-injection), PDF conversion, the optional pgvector backend
  with the compose command and re-index caveat, and refreshed run instructions;
  update the sequence diagram to the tool-invocation flow.
- Planned Touch Set: `README.md`, `docs/rag-teaching.html`.
- Build/Deploy Work: None.
- Documentation Work: user run instructions, new-feature sections, and diagram
  updates.
- Logging/Telemetry Work: None.
- Error Handling Work: None.
- Mock UI Dependency: None.
- Test Levels: docs (a link/command check that documented commands match the
  package scripts and the documented feature list covers the new capabilities).
- Contract Fixtures: `package.json` scripts are the source of truth for
  documented commands.
- Verification Oracle: documented commands resolve to real npm scripts and the
  new-feature sections are present.
- Red: a failing docs check asserting the README lists the new commands and
  features (`TEST-DOC-FEATURES`, `AT-DOC-COMMANDS`, `AT-DOC-NEWFEATURES`).
- Green: write the documentation and diagram updates.
- Est LOC: 200.
- Delivers: NFR-DOC-NEWFEATURES, NFR-DOC-RUNINSTRUCTIONS; ATs AT-DOC-COMMANDS,
  AT-DOC-NEWFEATURES.
- TEST: TEST-DOC-FEATURES.
- Depends on: PR-AGENT-SEARCHTOOL, PR-PDF-CONVERT, PR-STORE-PGVECTOR, PR-DEPLOY-COMPOSE.

### WORK-BASELINE-REGRESSION — baseline test alignment
- Milestone: MILE-RELEASE-DOCS.
- Scope: annotate the existing baseline vitest tests (loading, chunking,
  caching, in-memory retrieval already covered elsewhere, CLI query) with their
  design `TEST-` and spec `AT-` identifiers in leading docstrings per the
  IDs-in-docstrings convention, and add any missing baseline obligation so every
  baseline requirement has a named executable check. No production behavior
  changes.
- Planned Touch Set: `test/acceptance.test.ts` (docstring ID annotations only;
  no production files).
- Parent IDs: srs-rag.md, design.md.
- Required child artifacts: none — existing spec/design cover this behavior.
- Dependencies: none; may run any time.
- Readiness target: Code-ready.
- Risks: low — test edits only, guarded by the existing green suite.
- Done signal: every baseline `AT-`/`TEST-` obligation listed below maps to a
  named test with an ID docstring and the full vitest suite stays green.
- Covers: FR-CHUNK-MAXSIZE, FR-CHUNK-OFFSETS, FR-CHUNK-OVERLAP,
  FR-CHUNK-OVERLAPGUARD, FR-LOAD-EMPTYCORPUS, FR-LOAD-MISSINGDIR,
  FR-LOAD-READSUPPORTED, FR-LOAD-SKIPUNSUPPORTED, FR-LOAD-STABLEID,
  FR-CACHE-CONTENTKEY, FR-CACHE-EMBEDONMISS, FR-CACHE-READPATH,
  FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE, FR-INSPECT-QUERY, UC-INSPECT-QUERY,
  NFR-PORT-OFFLINE, NFR-NODE-VERSION18, NFR-REL-EMPTYNOERROR, NFR-SEC-NOCODEEVAL,
  NFR-TEST-UNITCALLABLE; ATs AT-CHUNK-MAXSIZE, AT-CHUNK-OFFSETS, AT-CHUNK-OVERLAP,
  AT-CHUNK-OVERLAPGUARD, AT-LOAD-EMPTYCORPUS, AT-LOAD-MISSINGDIR,
  AT-LOAD-SKIPUNSUPPORTED, AT-LOAD-STABLEIDS, AT-CACHE-CONTENTKEY, AT-CACHE-REUSE,
  AT-INSPECT-QUERY, AT-NODE-VERSION18, AT-PORT-OFFLINE, AT-SEC-NOCODEEVAL,
  AT-TEST-UNITCALLABLE; COMP-LOADER, COMP-CHUNKER, COMP-CACHE, COMP-ASK; TEST
  obligations TEST-LOADER-CORPUS, TEST-CHUNKER-SPLIT, TEST-CACHE-REUSE,
  TEST-ASK-SMOKE.

## Coverage Map

Every spec `FR-`/`UC-`/`NFR-`/`AT-` and every design `COMP-`/`TEST-` maps to the
delivering PR or to `WORK-BASELINE-REGRESSION`.

### Functional Requirements
| ID | Delivered by |
| --- | --- |
| FR-AGENT-NOAUTOINJECT | PR-AGENT-SEARCHTOOL |
| FR-AGENT-REGISTERTOOL | PR-AGENT-SEARCHTOOL |
| FR-AGENT-TOOLEMPTY | PR-AGENT-SEARCHTOOL |
| FR-AGENT-TOOLHITS | PR-AGENT-SEARCHTOOL |
| FR-AGENT-TOOLQUERY | PR-AGENT-SEARCHTOOL |
| FR-AGENT-TOOLVALIDATE | PR-AGENT-SEARCHTOOL |
| FR-CACHE-CONTENTKEY | WORK-BASELINE-REGRESSION |
| FR-CACHE-EMBEDONMISS | WORK-BASELINE-REGRESSION |
| FR-CACHE-READPATH | WORK-BASELINE-REGRESSION |
| FR-CACHE-REUSEONHIT | WORK-BASELINE-REGRESSION |
| FR-CACHE-WRITEFILE | WORK-BASELINE-REGRESSION |
| FR-CHUNK-MAXSIZE | WORK-BASELINE-REGRESSION |
| FR-CHUNK-OFFSETS | WORK-BASELINE-REGRESSION |
| FR-CHUNK-OVERLAP | WORK-BASELINE-REGRESSION |
| FR-CHUNK-OVERLAPGUARD | WORK-BASELINE-REGRESSION |
| FR-CONFIG-DEFAULTS | PR-CONFIG-STOREKEYS |
| FR-EMBED-DETERMINISTIC | PR-EMBED-REGISTRYPURITY |
| FR-EMBED-SELECTBYNAME | PR-EMBED-REGISTRYPURITY |
| FR-EMBED-UNITNORM | PR-EMBED-REGISTRYPURITY |
| FR-EMBED-VECTORIZE | PR-EMBED-REGISTRYPURITY |
| FR-INDEX-BUILDONEPASS | PR-STORE-ASYNCSEAM |
| FR-INDEX-REPORTCOUNTS | PR-STORE-ASYNCSEAM |
| FR-INDEX-STORECHUNK | PR-STORE-ASYNCSEAM |
| FR-INSPECT-QUERY | WORK-BASELINE-REGRESSION |
| FR-INSPECT-STATS | PR-FORMAT-TOOLHITS |
| FR-LOAD-EMPTYCORPUS | WORK-BASELINE-REGRESSION |
| FR-LOAD-MISSINGDIR | WORK-BASELINE-REGRESSION |
| FR-LOAD-READSUPPORTED | WORK-BASELINE-REGRESSION |
| FR-LOAD-SKIPUNSUPPORTED | WORK-BASELINE-REGRESSION |
| FR-LOAD-STABLEID | WORK-BASELINE-REGRESSION |
| FR-PDF-DETECTTEXT | PR-PDF-CONVERT |
| FR-PDF-SKIPNOTEXT | PR-PDF-CONVERT |
| FR-PDF-WRITEMD | PR-PDF-CONVERT |
| FR-PI-BUILDONSTART | PR-AGENT-SEARCHTOOL |
| FR-PI-REGISTER | PR-AGENT-SEARCHTOOL |
| FR-RETR-COSINESCORE | PR-STORE-ASYNCSEAM |
| FR-RETR-EMBEDQUERY | PR-STORE-ASYNCSEAM |
| FR-RETR-EMPTYSTORE | PR-STORE-ASYNCSEAM |
| FR-RETR-MINSCORE | PR-STORE-ASYNCSEAM |
| FR-RETR-SOURCEANDSCORE | PR-STORE-ASYNCSEAM |
| FR-RETR-TOPK | PR-STORE-ASYNCSEAM |
| FR-RETR-ZEROVECTOR | PR-STORE-ASYNCSEAM |
| FR-STORE-CONNECT | PR-STORE-PGVECTOR |
| FR-STORE-DIMCHECK | PR-STORE-PGVECTOR |
| FR-STORE-ENSURESCHEMA | PR-STORE-PGVECTOR |
| FR-STORE-PERSISTACROSSRUNS | PR-STORE-PGVECTOR |
| FR-STORE-QUERYSIMILARITY | PR-STORE-PGVECTOR |
| FR-STORE-SELECTBACKEND | PR-STORE-FACTORY |
| FR-STORE-UPSERT | PR-STORE-PGVECTOR |

### Use Cases
| ID | Delivered by |
| --- | --- |
| UC-AGENT-SEARCH | PR-AGENT-SEARCHTOOL |
| UC-CONFIG-INVALID | PR-CONFIG-STOREKEYS |
| UC-EMPTY-NOCONTEXT | PR-AGENT-SEARCHTOOL |
| UC-INDEX-BUILD | PR-STORE-ASYNCSEAM |
| UC-INSPECT-QUERY | WORK-BASELINE-REGRESSION |
| UC-PDF-CONVERT | PR-PDF-CONVERT |
| UC-STORE-SELECT | PR-STORE-FACTORY |
| UC-SWAP-CONFIGURE | PR-EMBED-REGISTRYPURITY |

### Non-Functional Requirements
| ID | Delivered by |
| --- | --- |
| NFR-DEPLOY-COMPOSE | PR-DEPLOY-COMPOSE |
| NFR-DET-REPEATABLE | PR-EMBED-REGISTRYPURITY |
| NFR-DOC-NEWFEATURES | PR-DOCS-FEATURES |
| NFR-DOC-RUNINSTRUCTIONS | PR-DOCS-FEATURES |
| NFR-NODE-VERSION18 | WORK-BASELINE-REGRESSION |
| NFR-PDF-OFFLINE | PR-PDF-CONVERT |
| NFR-PERF-INDEX100 | PR-STORE-ASYNCSEAM |
| NFR-PORT-OFFLINE | WORK-BASELINE-REGRESSION |
| NFR-REL-CONFIGERROR | PR-CONFIG-STOREKEYS |
| NFR-REL-EMPTYNOERROR | WORK-BASELINE-REGRESSION |
| NFR-SEC-NOCODEEVAL | WORK-BASELINE-REGRESSION |
| NFR-STORE-PARITY | PR-STORE-PGVECTOR |
| NFR-TEST-UNITCALLABLE | WORK-BASELINE-REGRESSION |

### Acceptance Tests
| ID | Delivered by |
| --- | --- |
| AT-AGENT-NOAUTOINJECT | PR-AGENT-SEARCHTOOL |
| AT-AGENT-SEARCHEMPTY | PR-AGENT-SEARCHTOOL |
| AT-AGENT-SEARCHHITS | PR-AGENT-SEARCHTOOL |
| AT-AGENT-TOOLVALIDATE | PR-AGENT-SEARCHTOOL |
| AT-CACHE-CONTENTKEY | WORK-BASELINE-REGRESSION |
| AT-CACHE-REUSE | WORK-BASELINE-REGRESSION |
| AT-CHUNK-MAXSIZE | WORK-BASELINE-REGRESSION |
| AT-CHUNK-OFFSETS | WORK-BASELINE-REGRESSION |
| AT-CHUNK-OVERLAP | WORK-BASELINE-REGRESSION |
| AT-CHUNK-OVERLAPGUARD | WORK-BASELINE-REGRESSION |
| AT-CONFIG-DEFAULTS | PR-CONFIG-STOREKEYS |
| AT-CONFIG-UNKNOWNEMBEDDER | PR-CONFIG-STOREKEYS |
| AT-DEPLOY-COMPOSE | PR-DEPLOY-COMPOSE |
| AT-DOC-COMMANDS | PR-DOCS-FEATURES |
| AT-DOC-NEWFEATURES | PR-DOCS-FEATURES |
| AT-EMBED-DETERMINISTIC | PR-EMBED-REGISTRYPURITY |
| AT-EMBED-SELECTBYNAME | PR-EMBED-REGISTRYPURITY |
| AT-EMBED-UNITVECTOR | PR-EMBED-REGISTRYPURITY |
| AT-INDEX-COUNTS | PR-STORE-ASYNCSEAM |
| AT-INSPECT-QUERY | WORK-BASELINE-REGRESSION |
| AT-INSPECT-STATS | PR-FORMAT-TOOLHITS |
| AT-LOAD-EMPTYCORPUS | WORK-BASELINE-REGRESSION |
| AT-LOAD-MISSINGDIR | WORK-BASELINE-REGRESSION |
| AT-LOAD-SKIPUNSUPPORTED | WORK-BASELINE-REGRESSION |
| AT-LOAD-STABLEIDS | WORK-BASELINE-REGRESSION |
| AT-NODE-VERSION18 | WORK-BASELINE-REGRESSION |
| AT-PDF-CONVERTMD | PR-PDF-CONVERT |
| AT-PDF-OFFLINE | PR-PDF-CONVERT |
| AT-PDF-SKIPNOTEXT | PR-PDF-CONVERT |
| AT-PERF-INDEX100 | PR-STORE-ASYNCSEAM |
| AT-PI-REGISTER | PR-AGENT-SEARCHTOOL |
| AT-PORT-OFFLINE | WORK-BASELINE-REGRESSION |
| AT-RETR-EMPTYSTORE | PR-STORE-ASYNCSEAM |
| AT-RETR-MINSCORE | PR-STORE-ASYNCSEAM |
| AT-RETR-RANKED | PR-STORE-ASYNCSEAM |
| AT-RETR-SOURCEANDSCORE | PR-STORE-ASYNCSEAM |
| AT-RETR-ZEROVECTOR | PR-STORE-ASYNCSEAM |
| AT-SEC-NOCODEEVAL | WORK-BASELINE-REGRESSION |
| AT-STORE-CONNECTERROR | PR-STORE-FACTORY |
| AT-STORE-DIMCHECK | PR-STORE-PGVECTOR |
| AT-STORE-ENSURESCHEMA | PR-STORE-PGVECTOR |
| AT-STORE-PARITY | PR-STORE-PGVECTOR |
| AT-STORE-PERSIST | PR-STORE-PGVECTOR |
| AT-STORE-SELECT | PR-STORE-FACTORY |
| AT-STORE-UPSERTQUERY | PR-STORE-PGVECTOR |
| AT-TEST-UNITCALLABLE | WORK-BASELINE-REGRESSION |

### Components
| ID | Delivered by |
| --- | --- |
| COMP-ASK | WORK-BASELINE-REGRESSION |
| COMP-CACHE | WORK-BASELINE-REGRESSION |
| COMP-CHUNKER | WORK-BASELINE-REGRESSION |
| COMP-CLI | PR-PDF-CONVERT |
| COMP-CONFIG | PR-CONFIG-STOREKEYS |
| COMP-EMBEDDER | PR-EMBED-REGISTRYPURITY |
| COMP-EXTENSION | PR-AGENT-SEARCHTOOL |
| COMP-FORMAT | PR-FORMAT-TOOLHITS |
| COMP-LOADENV | PR-EMBED-REGISTRYPURITY |
| COMP-LOADER | WORK-BASELINE-REGRESSION |
| COMP-OPENAI | PR-EMBED-REGISTRYPURITY |
| COMP-PDF | PR-PDF-CONVERT |
| COMP-PGVECTORSTORE | PR-STORE-PGVECTOR |
| COMP-PIPELINE | PR-STORE-ASYNCSEAM |
| COMP-STORE | PR-STORE-ASYNCSEAM |
| COMP-STOREFACTORY | PR-STORE-FACTORY |

### Design Test Obligations
| ID | Delivered by |
| --- | --- |
| TEST-ASK-SMOKE | WORK-BASELINE-REGRESSION |
| TEST-CACHE-REUSE | WORK-BASELINE-REGRESSION |
| TEST-CHUNKER-SPLIT | WORK-BASELINE-REGRESSION |
| TEST-CLI-COMMANDS | PR-PDF-CONVERT |
| TEST-CONFIG-DEFAULTS | PR-CONFIG-STOREKEYS |
| TEST-DEPLOY-COMPOSE | PR-DEPLOY-COMPOSE |
| TEST-DOC-FEATURES | PR-DOCS-FEATURES |
| TEST-EMBEDDER-DETERMINISM | PR-EMBED-REGISTRYPURITY |
| TEST-EXTENSION-TOOL | PR-AGENT-SEARCHTOOL |
| TEST-FORMAT-RENDER | PR-FORMAT-TOOLHITS |
| TEST-LOADENV-APPLY | PR-EMBED-REGISTRYPURITY |
| TEST-LOADER-CORPUS | WORK-BASELINE-REGRESSION |
| TEST-OPENAI-TRANSPORT | PR-EMBED-REGISTRYPURITY |
| TEST-PDF-EXTRACT | PR-PDF-CONVERT |
| TEST-PGVECTOR-PARITY | PR-STORE-PGVECTOR |
| TEST-PGVECTOR-PERSIST | PR-STORE-PGVECTOR |
| TEST-PIPELINE-BUILD | PR-STORE-ASYNCSEAM |
| TEST-STORE-RANKING | PR-STORE-ASYNCSEAM |
| TEST-STOREFACTORY-SELECT | PR-STORE-FACTORY |

## Sequencing & Risks

Merge order follows the document order; every PR depends only on earlier PRs.
Build capability (dependency additions) is introduced in the PR that first needs
each library, before the code that uses it. Documentation merges after the
behavior it documents.

Parallel waves:

- **Wave A (no dependencies, parallelizable):** PR-STORE-ASYNCSEAM,
  PR-CONFIG-STOREKEYS, PR-EMBED-REGISTRYPURITY, PR-FORMAT-TOOLHITS,
  PR-PDF-CONVERT, WORK-BASELINE-REGRESSION. Most touch disjoint files
  (`vectorStore`/`pipeline`, `config`, `format`, and test docstrings), but
  PR-EMBED-REGISTRYPURITY and PR-PDF-CONVERT both edit `src/cli.ts` (an import
  switch versus a new command, in different regions), so coordinate those two
  edits or merge PR-EMBED-REGISTRYPURITY first rather than running them in fully
  independent worktrees.
- **Wave B:** PR-STORE-FACTORY (needs the async seam and config keys) and
  PR-DEPLOY-COMPOSE (needs the config keys for the example connection string).
  PR-STORE-FACTORY edits `cli.ts` and `extension.ts`; sequence it before the
  agent-tool PR that also edits `extension.ts` to avoid a conflict.
- **Wave C (parallelizable after Wave B):** PR-AGENT-SEARCHTOOL and
  PR-STORE-PGVECTOR. PR-STORE-PGVECTOR runs its integration tests against the
  Postgres provisioned by PR-DEPLOY-COMPOSE. The two PRs touch different files
  (`extension.ts` versus `pgVectorStore.ts` plus the factory's pgvector branch);
  both may use separate worktrees, with the factory branch merged carefully
  since PR-STORE-FACTORY and PR-STORE-PGVECTOR both touch `storeFactory.ts`.
- **Wave D:** PR-DOCS-FEATURES (needs the three feature PRs and the compose
  provisioning it documents).

Critical path: PR-STORE-ASYNCSEAM → PR-STORE-FACTORY → PR-STORE-PGVECTOR →
PR-DOCS-FEATURES, with PR-DEPLOY-COMPOSE feeding PR-STORE-PGVECTOR from Wave B.

Likely conflict files: `src/storeFactory.ts` (PR-STORE-FACTORY and
PR-STORE-PGVECTOR), `src/extension.ts` (PR-EMBED-REGISTRYPURITY,
PR-STORE-FACTORY, and PR-AGENT-SEARCHTOOL), `src/cli.ts`
(PR-EMBED-REGISTRYPURITY, PR-PDF-CONVERT, and PR-STORE-FACTORY), and
`package.json`/`package-lock.json` (PR-PDF-CONVERT and PR-STORE-PGVECTOR add
dependencies); stagger these merges.

Rollback per PR: each PR is a single squash-merge revertable in isolation; the
pgvector path is behind the `vectorStoreBackend` config, so reverting
PR-STORE-PGVECTOR or PR-DEPLOY-COMPOSE leaves the default in-memory path intact.
The agent tool fully replaces auto-injection, so reverting PR-AGENT-SEARCHTOOL
restores the prior injection behavior in one step.

Risks: the pgvector integration tests run against the docker-compose Postgres
provisioned by PR-DEPLOY-COMPOSE, which merges first in Wave B; when the service
is absent on a local machine the tests skip, with parity asserted against the
in-memory store; `unpdf` extraction fidelity varies by PDF, mitigated by the
text-only scope and the no-text skip path; the agent may not call the search
tool now that injection is removed, mitigated by the tool description and the
explicit empty-result path.
