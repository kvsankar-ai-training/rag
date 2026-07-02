# ADR-PGVECTOR: Optional PostgreSQL + pgvector persistent store

- Status: Accepted
- Decision ids: DEC-PGVECTOR, DEC-STOREASYNC, DEC-STOREINJECT
- Related: srs-rag.md FR-STORE-SELECTBACKEND, FR-STORE-CONNECT, FR-STORE-ENSURESCHEMA, FR-STORE-DIMCHECK, FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, FR-STORE-PERSISTACROSSRUNS, NFR-STORE-PARITY, NFR-DEPLOY-COMPOSE

## Context

The in-memory cosine store is rebuilt on every run, so a learner never sees a
real vector database or persistence. We want an optional backend that shows a
production-shaped vector store while keeping zero-setup defaults intact and the
core layer free of database dependencies.

pgvector is the most widely used open-source vector extension for PostgreSQL,
provisions with a single docker-compose service, and supports cosine distance
via the `<=>` operator.

## Decision

Add COMP-PGVECTORSTORE (shell) implementing IFACE-VECTORSTORE against PostgreSQL
using `pg` and the `pgvector` npm helper. Keep the in-memory store as the default
(DEC-INMEM). Select the backend from configuration through a shell factory,
COMP-STOREFACTORY, which injects the constructed store into the core pipeline so
LAYER-CORE never imports `pg` (DEC-STOREINJECT). Make IFACE-VECTORSTORE async so
a network backend can honour the same contract (DEC-STOREASYNC).

Schema: `rag_chunks(id, source, start_offset, text, embedding vector(N))` plus a
`rag_meta(embedder, dims)` singleton guard row; a `vector_cosine_ops` index
accelerates the `<=>` distance operator. On `init` the store records or
validates the active embedder/dimension, and on index build `replaceCorpus`
transactionally replaces rows so stale chunks do not linger (FR-STORE-DIMCHECK,
NFR-STORE-PARITY). Queries run `ORDER BY embedding <=> $query ASC LIMIT $topK`,
convert distance to `score = 1 - distance`, and filter by min-score; a populated
store can be queried across runs without re-indexing (FR-STORE-PERSISTACROSSRUNS).
Provision locally with a checked-in `docker-compose.yml`
(`pgvector/pgvector:pg16`).

## Consequences

- Learners can see persistence and a real vector database, opt-in only.
- Requires a reachable PostgreSQL and a matching embedder; switching embedders
  without re-indexing fails fast via the dimension guard (RISK-PGVECTOR).
- Cosine similarity is derived as `1 - (embedding <=> query)`; both backends rely
  on L2-normalised vectors from the embedder, preserving parity.
- The async seam mirrors the existing async embedder (DEC-ASYNC); no core
  component names a concrete backend.
