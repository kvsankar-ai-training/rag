# Software Requirements Specification: RAG Teaching Extension for the Pi Coding Agent

**Document version:** 3.0
**Status:** Draft for human review (revised to add agent-invoked search, PDF ingestion, and an optional pgvector backend)
**Scope:** Product/system (small, self-contained teaching application)
**Implementation Readiness:** Code-ready — the three feature-scoped capabilities have been
carried through design (design.md v2.0) and a code-ready implementation plan (plan.md,
check_plan 15/15) that slices them into per-PR work, so implementation can proceed.

> Revision note: Version 3.0 adds three capabilities to the version 2.0 baseline: (1) an
> agent-invoked Pi search tool that replaces automatic per-turn context injection, (2)
> ingestion of text-based PDF documents by converting them to Markdown, and (3) an optional
> pgvector-backed persistent vector store alongside the default in-memory store. All version
> 2.0 identifiers are preserved except the automatic-injection requirements that the search
> tool intentionally supersedes; those retirements are recorded in Assumptions & Open
> Questions. Requirement content otherwise carries forward unchanged.

---

## Mission Statement

Learners exploring Retrieval-Augmented Generation (RAG) lack a minimal, runnable example that
shows every stage of the pipeline — document chunking, embedding, vector storage, similarity
retrieval, and context injection — wired into a real coding agent. Existing demonstrations
either hide the stages behind a framework or require paid embedding services and network
access, which prevents step-by-step study and deterministic testing.

This product delivers one small teaching application that demonstrates RAG end to end, packaged
as a TypeScript extension for the Pi coding agent. Documents — plain text, Markdown, and
text-based PDF converted to Markdown — are chunked, embedded, and stored in a vector store; the
extension exposes a search tool that the Pi agent invokes on demand to embed the query, retrieve
matching chunks, and return them as structured hits for the model to use. The default path runs
offline and deterministically against an in-memory store so every stage can be inspected and
unit-tested, while the embedder and the vector store remain replaceable so a real embedding
provider or a persistent pgvector backend can be substituted through configuration.

### Glossary

| Term | Definition |
|------|------------|
| Document | One text file in the corpus, read as a UTF-8 string. |
| Corpus | The set of documents under the configured corpus directory. |
| Chunk | A contiguous substring of a document produced by the chunking stage. |
| Chunk size | The maximum number of characters in a chunk. |
| Chunk overlap | The number of characters shared between two consecutive chunks of one document. |
| Start offset | The zero-based character index in the source document where a chunk begins. |
| Embedding | A fixed-length array of numbers representing a text string. |
| Embedder | A component that converts a text string into an embedding. |
| Deterministic embedder | The default embedder, which maps text to a vector by hashing tokens into a fixed number of dimensions, counting term frequencies, then scaling the vector to unit length. |
| Vector store | The in-memory collection of chunks and their embeddings that supports similarity search. |
| Index | The populated vector store after the corpus has been loaded, chunked, and embedded. |
| Cosine similarity | The dot product of two unit-length vectors, used as the relevance score between a query and a chunk. |
| Top-k | The maximum number of highest-scoring chunks returned for a query. |
| Minimum score | A configured threshold below which a chunk is excluded from results. |
| Context injection | Making retrieved chunks available to the model, in this product by returning them from the search tool as structured hits the agent can use. |
| Content key | A digest derived from a chunk's text, the active embedder name, and the embedding dimension count, used to address a cached embedding. |
| Embedding cache | An optional file mapping content keys to previously computed embedding vectors, consulted to avoid recomputing them. |
| Text-based PDF | A PDF file that carries a machine-readable text layer, as opposed to a scanned or image-only PDF. |
| PDF conversion | The step that extracts the text layer of a text-based PDF and writes it to a Markdown file for indexing. |
| Search tool | A Pi tool, registered by the extension, that the agent invokes with a query to obtain retrieved chunks as structured hits. |
| Hit | One retrieval result carrying a chunk's text, its source document identifier, and its similarity score. |
| Vector store backend | The selected implementation of the vector store: the default in-memory store or the optional pgvector store. |
| pgvector backend | An optional persistent vector store backed by a PostgreSQL database with the `pgvector` extension, selected through configuration. |

### Default Configuration Values

| Key | Default |
|-----|---------|
| corpus path | `./corpus` |
| chunk size (characters) | 500 |
| chunk overlap (characters) | 100 |
| top-k | 3 |
| minimum score | 0.0 |
| embedder name | `deterministic` |
| embedding cache path | (none) |
| vector store backend | `memory` |
| pgvector connection string | (none) |
| PDF conversion output directory | corpus path |

### Actors

| Actor | Type | Role |
|-------|------|------|
| Learner | Primary, human | Runs the indexer, inspection commands, and the Pi session. |
| Pi coding agent | External system | Hosts the extension, registers its search tool and commands, and invokes the search tool during a turn. |
| Filesystem | External system | Supplies the corpus documents. |
| Model provider | External system | Receives the retrieved chunks that the agent supplies from the search-tool hits, through the host. |
| Node.js runtime | External system | Executes the TypeScript extension on Node.js version 18 or later. |
| PostgreSQL database | External system, optional | Hosts the `pgvector` extension and persists chunk embeddings when the pgvector backend is selected. |

---

## User Needs

- **UN-LEARN-PIPELINEEXAMPLE:** A learner needs one runnable example that demonstrates the end-to-end RAG pipeline — chunking, embedding, vector storage, and similarity retrieval.
- **UN-LEARN-INSPECTABLESTAGES:** A learner needs each pipeline stage to be independently inspectable, unit-testable, and protected by validation of its inputs.
- **UN-AGENT-ONDEMANDRETRIEVAL:** A Pi user needs the agent to retrieve corpus context on demand by invoking a search tool when it judges context is needed, instead of receiving injected context on every turn.
- **UN-OFFLINE-DETERMINISTIC:** A learner needs the default pipeline to run offline and deterministically with no third-party model or network dependency.
- **UN-SWAP-REPLACEABLEEMBEDDER:** A learner needs the embedding mechanism to be replaceable so a real embedding provider can be substituted through configuration.
- **UN-CACHE-REUSEVECTORS:** A learner needs the system to avoid recomputing chunk embeddings across runs by reusing previously computed vectors.
- **UN-PDF-CORPUS:** A learner needs to include text-based PDF documents in the corpus by converting them to Markdown before indexing.
- **UN-STORE-PERSISTENT:** A learner needs an optional persistent vector store so that indexed embeddings survive across runs and the pipeline can be studied against a real database.

---

## Non-Goals

- **Non-pgvector databases:** Vector stores other than the default in-memory store and the optional pgvector backend (for example Pinecone, Milvus, Chroma, or a bespoke on-disk index) are out of scope.
- **Production database operations:** High availability, replication, connection-pool tuning, backups, and migrations management for the pgvector backend are out of scope; the backend targets local teaching use.
- **Scanned PDFs:** Optical character recognition and image-only or scanned PDF documents are out of scope; only text-based PDFs with a machine-readable text layer are supported.
- **Formats:** Document formats other than plain text, Markdown, and text-based PDF (for example DOCX and HTML) are out of scope.
- **Retrieval strategies:** Re-ranking, query rewriting, and multi-hop retrieval strategies are out of scope.
- **Quality benchmarking:** Production-grade embedding quality and benchmarking of retrieval accuracy are out of scope.
- **Operations:** Hosting, authentication, and multi-user concurrency are out of scope.
- **Forking Pi:** Modifying Pi core internals or forking the Pi codebase is out of scope.

---

## Features

- **FEAT-LOAD-DOCUMENTS:** Loading plain-text and Markdown documents from a configured corpus directory with stable identifiers.
- **FEAT-CHUNK-FIXEDSIZE:** Fixed-size character chunking with configurable overlap and recorded offsets.
- **FEAT-EMBED-PLUGGABLE:** A pluggable embedder interface with a default offline deterministic embedder.
- **FEAT-STORE-COSINE:** An in-memory vector store using cosine similarity for indexing and retrieval.
- **FEAT-PI-EXTENSION:** A Pi extension that builds the index at session start and registers the agent-invoked search tool with the host.
- **FEAT-AGENT-SEARCHTOOL:** An agent-invoked Pi search tool that retrieves corpus chunks on demand and returns them as structured hits, replacing automatic per-turn context injection.
- **FEAT-PDF-CONVERT:** A conversion command that turns text-based PDF files into Markdown documents for indexing.
- **FEAT-STORE-PGVECTOR:** An optional pgvector-backed persistent vector store selectable through configuration.
- **FEAT-INSPECT-COMMANDS:** Inspection commands that print index statistics and per-query retrieval results.
- **FEAT-CACHE-CONTENTADDRESSED:** An optional content-addressed embedding cache that avoids redundant embedding work.

---

## Use Cases

- **UC-INDEX-BUILD:** Learner builds the index. The learner runs the indexing operation; the system loads the supported documents, chunks and embeds each chunk, stores the chunks and embeddings, and reports the document and chunk counts. When the corpus directory is missing the system reports an error and leaves the index empty; when the directory holds no supported document the system builds an empty index and emits a warning.
- **UC-INSPECT-QUERY:** Learner inspects retrieval for a query. The learner runs the retrieval inspection command with a query string; the system embeds the query, scores and ranks the stored chunks by cosine similarity, and prints the top-k chunks with their source identifiers and scores without invoking the model.
- **UC-AGENT-SEARCH:** Agent retrieves context on demand. Actor: Pi coding agent. Goal: obtain relevant corpus chunks for the current task. Precondition: the Pi session has started, the index is built, and the search tool is registered. Main success flow: the agent invokes the search tool with a query string; the system embeds the query, scores and ranks the stored chunks by cosine similarity, and returns at most top-k chunks as structured hits, each carrying source identifier, score, and text. Alternative: the agent passes an explicit top-k override, which bounds the number of hits for that call. Exception: when no chunk meets the minimum score the system returns an empty hit list without error. Postcondition: the agent receives the hits and no context is injected automatically. Cites FEAT-AGENT-SEARCHTOOL and FEAT-PI-EXTENSION.
- **UC-PDF-CONVERT:** Learner converts PDFs to Markdown. Actor: Learner. Goal: add text-based PDF sources to the corpus. Precondition: one or more `.pdf` files are available. Main success flow: the learner runs the conversion command; the system reads each text-based PDF, extracts its text layer, and writes a corresponding `.md` file into the output directory; indexing later consumes those `.md` files. Exception: a PDF with no extractable text layer is reported and skipped, and its path is recorded in a list of skipped files. Postcondition: an inspectable `.md` file exists for every converted PDF. Cites FEAT-PDF-CONVERT.
- **UC-STORE-SELECT:** Learner selects the pgvector backend. Actor: Learner. Goal: run the pipeline against a persistent store. Precondition: a reachable PostgreSQL database with the `pgvector` extension and a configured connection string. Main success flow: the learner sets the vector store backend to pgvector in configuration; the system connects, ensures the required schema exists, upserts chunk vectors during index build, and answers retrieval queries from pgvector. Exception: a missing or invalid connection string, or an unreachable database, is reported as a configuration error and no index is built. Postcondition: embeddings persist in the database and are reused on the next run. Cites FEAT-STORE-PGVECTOR.
- **UC-EMPTY-NOCONTEXT:** Query with no relevant context. The learner submits a query through a command or the agent invokes the search tool; the system embeds the query and scores the stored chunks; finding no chunk at or above the minimum score, the system returns an empty result without raising an error.
- **UC-SWAP-CONFIGURE:** Swap the embedder via configuration. The learner sets the embedder name in configuration; the system selects the named embedder when building the index and uses the same embedder for queries; an unknown embedder name is reported as a configuration error.
- **UC-CONFIG-INVALID:** Invalid configuration handling. The learner starts indexing with an invalid configuration value; the system validates the configuration and reports an error describing the invalid value, building no index and avoiding an unhandled crash.

---

## Functional Requirements

### Document Loading

- **FR-LOAD-READSUPPORTED:** The system shall load every supported text document found under the configured corpus directory.
- **FR-LOAD-STABLEID:** The system shall derive a stable document identifier from each document's path relative to the corpus directory.
- **FR-LOAD-SKIPUNSUPPORTED:** The system shall skip each file whose extension is not a supported text type and record its path in a list of skipped files.
- **FR-LOAD-MISSINGDIR:** The system shall report an error identifying the path and leave the index empty when the configured corpus directory does not exist.
- **FR-LOAD-EMPTYCORPUS:** The system shall build an empty index and emit a warning when the corpus directory exists but contains no supported document.

### Chunking

- **FR-CHUNK-MAXSIZE:** The system shall divide each document's text into chunks of at most the configured chunk size in characters.
- **FR-CHUNK-OVERLAP:** The system shall overlap each pair of consecutive chunks of a document by the configured chunk overlap in characters.
- **FR-CHUNK-OFFSETS:** The system shall record the source document identifier and the start offset for every chunk.
- **FR-CHUNK-OVERLAPGUARD:** The system shall report a configuration error when the configured chunk overlap is greater than or equal to the configured chunk size.

### Embedding

- **FR-EMBED-VECTORIZE:** The system shall transform a text string into a fixed-length numeric vector through the active embedder.
- **FR-EMBED-DETERMINISTIC:** The system shall provide a default embedder that maps identical input text to one identical vector.
- **FR-EMBED-UNITNORM:** The system shall scale every embedding vector to unit length under the Euclidean norm.
- **FR-EMBED-SELECTBYNAME:** The system shall select the active embedder by name from configuration so an alternative embedder can replace the default.

### Indexing and Vector Store

- **FR-INDEX-STORECHUNK:** The system shall store each chunk's text, metadata, and embedding vector together in the in-memory vector store.
- **FR-INDEX-BUILDONEPASS:** The system shall build the index by loading, chunking, and embedding the corpus in one indexing operation.
- **FR-INDEX-REPORTCOUNTS:** The system shall report the count of indexed documents and the count of indexed chunks after the index is built.

### Retrieval

- **FR-RETR-EMBEDQUERY:** The system shall transform the user query into an embedding through the active embedder.
- **FR-RETR-COSINESCORE:** The system shall score each stored chunk by the cosine similarity between its embedding and the query embedding.
- **FR-RETR-TOPK:** The system shall return at most the configured top-k highest-scoring chunks for a query.
- **FR-RETR-MINSCORE:** The system shall omit from the result every chunk whose similarity score is below the configured minimum score.
- **FR-RETR-EMPTYSTORE:** The system shall return an empty result when the vector store holds no chunk.
- **FR-RETR-SOURCEANDSCORE:** The system shall include the source document identifier and the similarity score with each returned chunk.
- **FR-RETR-ZEROVECTOR:** The system shall return an empty result for a query whose embedding has zero magnitude under the Euclidean norm.

### Pi Integration

- **FR-PI-REGISTER:** The system shall export a default factory function that registers the extension with the Pi host.
- **FR-PI-BUILDONSTART:** The system shall build the index one time when the Pi session starts.

### Agent Search Tool

- **FR-AGENT-REGISTERTOOL:** The system shall register a Pi tool for RAG search that the agent can invoke during a turn (UC-AGENT-SEARCH, FEAT-AGENT-SEARCHTOOL).
- **FR-AGENT-TOOLQUERY:** The system shall accept a required query string parameter and an optional top-k override parameter on the search tool (UC-AGENT-SEARCH).
- **FR-AGENT-TOOLVALIDATE:** The system shall reject a search-tool call whose query is empty or whose top-k override is not a positive integer, returning a reported error instead of performing retrieval (UC-AGENT-SEARCH).
- **FR-AGENT-TOOLHITS:** The system shall return the retrieved chunks from the search tool as a structured list in which each hit carries the chunk text, the source document identifier, and the similarity score (UC-AGENT-SEARCH).
- **FR-AGENT-TOOLEMPTY:** The system shall return an empty hit list from the search tool when retrieval matches no chunk (UC-AGENT-SEARCH, UC-EMPTY-NOCONTEXT).
- **FR-AGENT-NOAUTOINJECT:** The system shall not inject retrieved context automatically on any Pi session event; retrieval shall occur only through the search tool (UC-AGENT-SEARCH).

### PDF Ingestion

- **FR-PDF-DETECTTEXT:** The system shall extract the machine-readable text layer from each text-based PDF file supplied to the conversion command (UC-PDF-CONVERT, FEAT-PDF-CONVERT).
- **FR-PDF-WRITEMD:** The system shall write one Markdown file into the configured output directory for every successfully converted PDF, deriving the Markdown file name from the source PDF name and overwriting any existing Markdown file of that name so conversion is repeatable (UC-PDF-CONVERT).
- **FR-PDF-SKIPNOTEXT:** The system shall skip each PDF that has no extractable text layer, record its path in a list of skipped files, and continue converting the remaining PDFs (UC-PDF-CONVERT).

### Persistent Vector Store

- **FR-STORE-SELECTBACKEND:** The system shall select the vector store backend by name from configuration, defaulting to the in-memory store and supporting the pgvector store as an alternative (UC-STORE-SELECT, FEAT-STORE-PGVECTOR).
- **FR-STORE-CONNECT:** The system shall read the pgvector connection string from configuration and report a configuration error when the pgvector backend is selected with a missing, invalid, or unreachable connection (UC-STORE-SELECT).
- **FR-STORE-ENSURESCHEMA:** The system shall ensure the required `pgvector` extension and vector table exist before writing or reading vectors on the pgvector backend (UC-STORE-SELECT).
- **FR-STORE-DIMCHECK:** The system shall record the active embedder name and embedding dimension with the pgvector store and report a configuration error when a later run selects an embedder or dimension that does not match the stored vectors (UC-STORE-SELECT).
- **FR-STORE-UPSERT:** The system shall upsert each chunk's text, metadata, and embedding vector into the pgvector store during index build so that re-indexing the same chunk replaces its stored vector (UC-STORE-SELECT).
- **FR-STORE-QUERYSIMILARITY:** The system shall retrieve at most the configured top-k chunks from the pgvector store ordered by vector similarity to the query embedding (UC-STORE-SELECT).
- **FR-STORE-PERSISTACROSSRUNS:** The system shall retrieve previously stored chunks from the pgvector store on a later run without rebuilding the index (UC-STORE-SELECT).

### Inspection and Configuration

- **FR-INSPECT-STATS:** The system shall register a Pi command that prints the current index statistics and the active configuration.
- **FR-INSPECT-QUERY:** The system shall register a Pi command that prints the chunks retrieved for a supplied query without invoking the model.
- **FR-CONFIG-DEFAULTS:** The system shall read corpus path, chunk size, chunk overlap, top-k, minimum score, embedder name, and vector store backend from configuration, applying the documented default for each absent value.

### Embedding Cache

- **FR-CACHE-READPATH:** The system shall read an optional embedding cache path from configuration.
- **FR-CACHE-CONTENTKEY:** The system shall derive a content key for each chunk from the chunk text, the active embedder name, and the embedding dimension count.
- **FR-CACHE-EMBEDONMISS:** The system shall request an embedding from the active embedder only for a chunk whose content key is absent from the loaded embedding cache.
- **FR-CACHE-REUSEONHIT:** The system shall reuse the stored vector for a chunk whose content key is present in the loaded embedding cache.
- **FR-CACHE-WRITEFILE:** The system shall write every newly computed chunk embedding to the embedding cache file when an embedding cache path is configured.

---

## Non-Functional Requirements

- **NFR-PORT-OFFLINE:** The default pipeline shall perform indexing and retrieval while issuing 0 req to network endpoints and depending on 0 third-party runtime packages.
- **NFR-DET-REPEATABLE:** The default embedder shall map identical input text to output vectors that agree to 15 decimals across repeated runs under identical configuration.
- **NFR-PERF-INDEX100:** The system shall complete indexing of up to 100 documents within 10 s on commodity hardware.
- **NFR-TEST-UNITCALLABLE:** The system shall expose its loading, chunking, embedding, storing, and retrieval stages as units callable without a running Pi session, each returning within 1 s in isolation.
- **NFR-NODE-VERSION18:** The system shall compile as TypeScript and run on Node.js version 18 or later while requiring 0 mb of compiled native addons.
- **NFR-SEC-NOCODEEVAL:** The system shall spend 0 ms evaluating corpus content or query text as program code.
- **NFR-REL-EMPTYNOERROR:** The system shall handle every query that matches no chunk by returning an empty result, raising 0 unhandled errors and responding within 1 s.
- **NFR-REL-CONFIGERROR:** The system shall reject every invalid configuration value with a reported error within 1 s instead of an unhandled crash.
- **NFR-DOC-RUNINSTRUCTIONS:** The system shall provide run instructions that a learner can follow within 5 min to build the index and run the test suite.
- **NFR-PDF-OFFLINE:** The PDF-to-Markdown conversion shall run offline, issuing 0 req to remote services and loading 0 native addon binaries.
- **NFR-STORE-PARITY:** The pgvector backend shall return the same top-k chunk ranking as the default store for identical inputs, with similarity scores that agree to 6 decimals.
- **NFR-DEPLOY-COMPOSE:** The provided docker-compose configuration shall bring up PostgreSQL with the `pgvector` extension reachable within 60 s on commodity hardware.
- **NFR-DOC-NEWFEATURES:** The documentation shall describe the agent search tool, the PDF-to-Markdown conversion, and the pgvector backend so that a learner can exercise each within 10 min.

---

## Acceptance Tests

Each acceptance test is written as Given/When/Then and references the requirements and use cases
it verifies.

- **AT-LOAD-STABLEIDS** (FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, UC-INDEX-BUILD): Given a corpus directory with two `.md` documents, when the corpus is loaded, then both documents load and each receives a stable identifier derived from its relative path.
- **AT-LOAD-SKIPUNSUPPORTED** (FR-LOAD-SKIPUNSUPPORTED): Given a corpus directory containing one `.txt` file and one `.png` file, when the corpus is loaded, then the `.png` file is skipped and its path appears in the skipped-files list.
- **AT-LOAD-MISSINGDIR** (FR-LOAD-MISSINGDIR): Given a corpus path that does not exist, when the index is built, then an error naming the missing path is reported and the index remains empty.
- **AT-LOAD-EMPTYCORPUS** (FR-LOAD-EMPTYCORPUS): Given an existing corpus directory with no supported document, when the index is built, then the index is empty and a warning is emitted.
- **AT-CHUNK-MAXSIZE** (FR-CHUNK-MAXSIZE): Given a document longer than the configured chunk size, when the document is chunked, then every chunk has a length not greater than the configured chunk size.
- **AT-CHUNK-OVERLAP** (FR-CHUNK-OVERLAP): Given a document longer than the chunk size with a positive overlap, when the document is chunked, then each consecutive pair of chunks shares the configured number of overlapping characters.
- **AT-CHUNK-OFFSETS** (FR-CHUNK-OFFSETS): Given a multi-chunk document, when the document is chunked, then each chunk carries its source document identifier and correct start offset.
- **AT-CHUNK-OVERLAPGUARD** (FR-CHUNK-OVERLAPGUARD): Given a configuration whose overlap equals or exceeds the chunk size, when the configuration is validated, then a configuration error is reported and no chunking proceeds.
- **AT-EMBED-UNITVECTOR** (FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM): Given the active embedder and an arbitrary text string, when the string is embedded, then the result is a fixed-length vector whose Euclidean norm equals one within tolerance.
- **AT-EMBED-DETERMINISTIC** (FR-EMBED-DETERMINISTIC, NFR-DET-REPEATABLE): Given the default deterministic embedder, when the same text is embedded twice across separate runs, then both embeddings are identical element by element.
- **AT-EMBED-SELECTBYNAME** (FR-EMBED-SELECTBYNAME, UC-SWAP-CONFIGURE): Given two embedders registered under different names, when the configuration names the second embedder, then the index and queries use the second embedder.
- **AT-INDEX-COUNTS** (FR-INDEX-STORECHUNK, FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, UC-INDEX-BUILD): Given a corpus of three documents, when the index is built, then the vector store holds one entry per chunk and the reported counts equal the documents and chunks indexed.
- **AT-RETR-RANKED** (FR-RETR-EMBEDQUERY, FR-RETR-COSINESCORE, FR-RETR-TOPK, UC-INSPECT-QUERY): Given an index built from documents on distinct topics and a query on one topic, when retrieval runs for the query, then at most top-k chunks are returned, ordered by descending cosine similarity, with the on-topic chunk ranked first.
- **AT-RETR-MINSCORE** (FR-RETR-MINSCORE): Given an index and a minimum score above the best achievable score for a query, when retrieval runs for the query, then no chunk is returned because all scores are below the minimum.
- **AT-RETR-EMPTYSTORE** (FR-RETR-EMPTYSTORE, NFR-REL-EMPTYNOERROR, UC-EMPTY-NOCONTEXT): Given an empty vector store, when retrieval runs for any query, then an empty result is returned and no error is raised.
- **AT-RETR-SOURCEANDSCORE** (FR-RETR-SOURCEANDSCORE): Given a non-empty index, when retrieval returns chunks, then each returned chunk includes its source document identifier and similarity score.
- **AT-RETR-ZEROVECTOR** (FR-RETR-ZEROVECTOR, NFR-REL-EMPTYNOERROR): Given a non-empty index and a token-less query such as punctuation-only or non-ASCII text, when retrieval runs for the query, then an empty result is returned because the query embedding has zero magnitude.
- **AT-PI-REGISTER** (FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-REGISTERTOOL, UC-AGENT-SEARCH): Given a fake Pi host that records registrations, when the extension factory is invoked and a session-start event is delivered, then the extension registers with the host, registers the search tool with its query and top-k input schema, and the index is built one time.
- **AT-AGENT-SEARCHHITS** (FR-AGENT-TOOLQUERY, FR-AGENT-TOOLHITS, UC-AGENT-SEARCH): Given a built index and a registered search tool, when the agent invokes the tool with a query and a top-k override, then the tool returns at most that many structured hits, each carrying chunk text, source identifier, and similarity score, ordered by descending similarity.
- **AT-AGENT-TOOLVALIDATE** (FR-AGENT-TOOLVALIDATE): Given the registered search tool, when it is invoked with an empty query or a top-k override that is not a positive integer, then a reported error is returned and no retrieval is performed.
- **AT-AGENT-SEARCHEMPTY** (FR-AGENT-TOOLEMPTY, UC-EMPTY-NOCONTEXT): Given a built index that matches no chunk for a query, when the agent invokes the search tool, then the tool returns an empty hit list and raises no error.
- **AT-AGENT-NOAUTOINJECT** (FR-AGENT-NOAUTOINJECT, UC-AGENT-SEARCH): Given the extension registered with a fake Pi host, when a session-start or turn event is delivered, then no context message is injected automatically and retrieval occurs only when the search tool is invoked.
- **AT-INSPECT-STATS** (FR-INSPECT-STATS): Given a built index, when the statistics command runs, then the output reports the document count, chunk count, and the active configuration.
- **AT-INSPECT-QUERY** (FR-INSPECT-QUERY): Given a built index, when the retrieval inspection command runs with a query, then the retrieved chunks and their scores are printed and the model is not invoked.
- **AT-CONFIG-DEFAULTS** (FR-CONFIG-DEFAULTS): Given a configuration that omits chunk size and top-k, when the configuration is read, then the omitted values take the documented defaults and supplied values are kept.
- **AT-CONFIG-UNKNOWNEMBEDDER** (NFR-REL-CONFIGERROR, UC-CONFIG-INVALID): Given a configuration with an unknown embedder name, when the index is built, then a configuration error is reported and no unhandled crash occurs.
- **AT-CACHE-REUSE** (FR-CACHE-READPATH, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE): Given a configured embedding cache path and a recording embedder, when the index is built twice over the same corpus, then the embedder embeds each chunk on the first build, embeds no chunk on the second build, and the cache file holds the stored vectors.
- **AT-CACHE-CONTENTKEY** (FR-CACHE-CONTENTKEY): Given the active embedder and two chunk texts, when content keys are derived for the texts, then identical text yields one identical key and differing text yields differing keys.
- **AT-PORT-OFFLINE** (NFR-PORT-OFFLINE): Given the default configuration, when the pipeline indexes and retrieves, then it makes 0 network calls and needs 0 third-party runtime packages.
- **AT-PERF-INDEX100** (NFR-PERF-INDEX100): Given a generated corpus of 100 documents, when the index is built, then indexing completes within 10 s.
- **AT-TEST-UNITCALLABLE** (NFR-TEST-UNITCALLABLE): Given the loading, chunking, embedding, storing, and retrieval units, when each unit is called directly in a test, then each returns its result without a running Pi session.
- **AT-NODE-VERSION18** (NFR-NODE-VERSION18): Given the project sources, when the project is built and run, then it compiles as TypeScript and runs on Node.js version 18 or later.
- **AT-SEC-NOCODEEVAL** (NFR-SEC-NOCODEEVAL): Given a corpus document and a query containing code-like text, when the document is indexed and the query is retrieved, then the text is treated as data and is never executed as code.
- **AT-DOC-COMMANDS** (NFR-DOC-RUNINSTRUCTIONS): Given the delivered project, when the documentation is inspected, then it states the exact commands to build the index and run the test suite.
- **AT-PDF-CONVERTMD** (FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, UC-PDF-CONVERT): Given a directory holding one text-based PDF, when the conversion command runs, then a Markdown file named after the PDF is written to the output directory and contains the PDF's extracted text, and re-running the command overwrites that Markdown file rather than creating a duplicate.
- **AT-PDF-SKIPNOTEXT** (FR-PDF-SKIPNOTEXT, UC-PDF-CONVERT): Given a directory holding one text-based PDF and one PDF with no extractable text layer, when the conversion command runs, then the text-based PDF is converted and the text-less PDF is skipped with its path recorded in the skipped-files list.
- **AT-PDF-OFFLINE** (NFR-PDF-OFFLINE): Given a text-based PDF, when the conversion command runs, then it makes 0 network calls and uses no native addon binaries.
- **AT-STORE-SELECT** (FR-STORE-SELECTBACKEND, UC-STORE-SELECT): Given a configuration that names the pgvector backend, when the index is built, then the pgvector store is used for storage and the in-memory store is used only when the backend is left at its default.
- **AT-STORE-CONNECTERROR** (FR-STORE-CONNECT, NFR-REL-CONFIGERROR): Given the pgvector backend selected with a missing or unreachable connection string, when the index is built, then a configuration error is reported and no index is built.
- **AT-STORE-ENSURESCHEMA** (FR-STORE-ENSURESCHEMA, UC-STORE-SELECT): Given a database without the vector table, when the pgvector backend builds the index, then the `pgvector` extension and vector table are ensured to exist before any vector is written.
- **AT-STORE-DIMCHECK** (FR-STORE-DIMCHECK, NFR-REL-CONFIGERROR): Given a pgvector store populated with one embedder, when the index is built again with an embedder of a different embedding dimension, then a configuration error is reported and the mismatched vectors are not mixed.
- **AT-STORE-UPSERTQUERY** (FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, UC-STORE-SELECT): Given the pgvector backend and a built index, when a query is retrieved, then at most top-k chunks are returned ordered by vector similarity, and re-indexing a changed chunk replaces its stored vector rather than duplicating it.
- **AT-STORE-PERSIST** (FR-STORE-PERSISTACROSSRUNS): Given a pgvector store populated in one run, when a new process retrieves a query without rebuilding the index, then the previously stored chunks are returned.
- **AT-STORE-PARITY** (NFR-STORE-PARITY): Given the same corpus, embedder, and query, when retrieval runs against the in-memory store and the pgvector store, then both return the same top-k ranking with scores that agree to 6 decimals.
- **AT-DEPLOY-COMPOSE** (NFR-DEPLOY-COMPOSE): Given the provided docker-compose configuration, when it is started, then PostgreSQL with the `pgvector` extension becomes reachable within 60 s.
- **AT-DOC-NEWFEATURES** (NFR-DOC-NEWFEATURES): Given the delivered documentation, when it is inspected, then it explains how to invoke the search tool, convert PDFs to Markdown, and enable the pgvector backend.

---

## Traceability Matrix

| User Need | Features | Requirements |
|-----------|----------|--------------|
| UN-LEARN-PIPELINEEXAMPLE | FEAT-LOAD-DOCUMENTS, FEAT-CHUNK-FIXEDSIZE, FEAT-EMBED-PLUGGABLE, FEAT-STORE-COSINE | FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP, FR-CHUNK-OFFSETS, FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM, FR-INDEX-STORECHUNK, FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-RETR-EMBEDQUERY, FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-SOURCEANDSCORE |
| UN-LEARN-INSPECTABLESTAGES | FEAT-INSPECT-COMMANDS | FR-LOAD-SKIPUNSUPPORTED, FR-LOAD-MISSINGDIR, FR-LOAD-EMPTYCORPUS, FR-CHUNK-OVERLAPGUARD, FR-RETR-MINSCORE, FR-INSPECT-STATS, FR-INSPECT-QUERY; NFR-TEST-UNITCALLABLE, NFR-REL-CONFIGERROR, NFR-DOC-RUNINSTRUCTIONS |
| UN-AGENT-ONDEMANDRETRIEVAL | FEAT-PI-EXTENSION, FEAT-AGENT-SEARCHTOOL | FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-REGISTERTOOL, FR-AGENT-TOOLQUERY, FR-AGENT-TOOLVALIDATE, FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY, FR-AGENT-NOAUTOINJECT; NFR-NODE-VERSION18 |
| UN-OFFLINE-DETERMINISTIC | FEAT-EMBED-PLUGGABLE | FR-EMBED-DETERMINISTIC, FR-RETR-EMPTYSTORE, FR-RETR-ZEROVECTOR; NFR-PORT-OFFLINE, NFR-DET-REPEATABLE, NFR-PERF-INDEX100, NFR-SEC-NOCODEEVAL, NFR-REL-EMPTYNOERROR |
| UN-SWAP-REPLACEABLEEMBEDDER | FEAT-EMBED-PLUGGABLE | FR-EMBED-SELECTBYNAME, FR-CONFIG-DEFAULTS |
| UN-CACHE-REUSEVECTORS | FEAT-CACHE-CONTENTADDRESSED | FR-CACHE-READPATH, FR-CACHE-CONTENTKEY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE |
| UN-PDF-CORPUS | FEAT-PDF-CONVERT | FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT; NFR-PDF-OFFLINE |
| UN-STORE-PERSISTENT | FEAT-STORE-PGVECTOR | FR-STORE-SELECTBACKEND, FR-STORE-CONNECT, FR-STORE-ENSURESCHEMA, FR-STORE-DIMCHECK, FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, FR-STORE-PERSISTACROSSRUNS; NFR-STORE-PARITY, NFR-DEPLOY-COMPOSE, NFR-DOC-NEWFEATURES |

---

## Assumptions & Open Questions

### Assumptions

- **A-1:** The learner has Node.js version 18 or later installed.
- **A-2:** The corpus documents are UTF-8 encoded text; text-based PDFs carry a machine-readable text layer.
- **A-3:** The Pi coding-agent host exposes a tool-registration interface and a command-registration interface as documented.
- **A-4:** The corpus is small enough to fit in memory for the duration of a session when the in-memory backend is used.
- **A-5:** The optional pgvector and PDF-conversion dependencies are loaded only when their feature is selected, so the default in-memory, text/Markdown path preserves NFR-PORT-OFFLINE.
- **A-6:** When the pgvector backend is used, a PostgreSQL database with the `pgvector` extension is reachable at the configured connection string, provided either by the bundled docker-compose configuration or by the learner.

### Constraints

- **C-1:** The default vector store is held in memory; the optional pgvector backend provides persistence when selected.
- **C-2:** Only plain-text, Markdown, and text-based PDF documents are supported; PDFs are converted to Markdown before indexing.
- **C-3:** The default pipeline (in-memory store, text and Markdown corpus) uses no network access and no third-party runtime packages.
- **C-4:** The system runs under Node.js version 18 or later.
- **C-5:** The pgvector backend is the only supported persistent store; other databases are out of scope.

### Change Impact (version 3.0)

- **CI-1:** The agent search tool replaces automatic per-turn context injection. The following
  version 2.0 identifiers are retired (not reused): the context-injection user need, the
  augment-turn use case, the four Pi auto-injection functional requirements (retrieve-on-event,
  inject-message, format-chunks, and skip-when-empty), and their two auto-injection acceptance
  tests. Their behavior is superseded by the agent search-tool requirements in this revision.
- **CI-2:** Two version 2.0 non-goals are reversed: text-based PDF ingestion and an optional
  persistent (pgvector) store are now in scope. Scanned/OCR PDFs, non-pgvector databases, and
  production database operations remain out of scope.

### Open Questions

- **Q-1:** Should the embedding cache gain an eviction or versioning policy, or remain intentionally minimal for teaching?
- **Q-2:** Should the command-line entry points expose the embedding cache path as a flag, or remain configuration-file only?
- **Q-3:** Should the pgvector backend reuse the existing content-addressed embedding cache, or rely solely on stored vectors for reuse across runs?
- **Q-4:** Should the search tool expose retrieval filters (for example a minimum-score override) beyond the top-k override, or keep the tool surface minimal for teaching?
