# Software Requirements Specification: RAG Teaching Extension for the Pi Coding Agent

**Document version:** 2.0
**Status:** Draft for human review (re-authored to the agent-steered SDLC spec schema)
**Scope:** Product/system (small, self-contained teaching application)
**Implementation Readiness:** Code-ready — this SRS documents an already-built system and is
the basis for the design and plan artifacts.

> Schema note: Version 2.0 re-expresses the previously approved requirements using the
> `KIND-AREA-n` identifier scheme and the fixed section structure required by the installed
> `check_spec.py` checker. Requirement content is preserved from version 1.0; only the
> identifiers, sectioning, and acceptance-test form changed. The version 1.0 document is
> retained as a session artifact.

---

## Mission Statement

Learners exploring Retrieval-Augmented Generation (RAG) lack a minimal, runnable example that
shows every stage of the pipeline — document chunking, embedding, vector storage, similarity
retrieval, and context injection — wired into a real coding agent. Existing demonstrations
either hide the stages behind a framework or require paid embedding services and network
access, which prevents step-by-step study and deterministic testing.

This product delivers one small teaching application that demonstrates RAG end to end, packaged
as a TypeScript extension for the Pi coding agent. Documents are chunked, embedded, and stored
in an in-memory vector store; on each user turn the extension embeds the query, retrieves
matching chunks, and injects them into the Pi model's context. The default path runs offline
and deterministically so every stage can be inspected and unit-tested, while the embedder
remains replaceable so a real embedding provider can be substituted through configuration.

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
| Context injection | Adding the retrieved chunks to a Pi turn as a message sent to the model. |
| Content key | A digest derived from a chunk's text, the active embedder name, and the embedding dimension count, used to address a cached embedding. |
| Embedding cache | An optional file mapping content keys to previously computed embedding vectors, consulted to avoid recomputing them. |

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

### Actors

| Actor | Type | Role |
|-------|------|------|
| Learner | Primary, human | Runs the indexer, inspection commands, and the Pi session. |
| Pi coding agent | External system | Hosts the extension and fires lifecycle events such as `before_agent_start`. |
| Filesystem | External system | Supplies the corpus documents. |
| Model provider | External system | Receives the injected context as part of the Pi turn through the host. |
| Node.js runtime | External system | Executes the TypeScript extension on Node.js version 18 or later. |

---

## User Needs

- **UN-LEARN-PIPELINEEXAMPLE:** A learner needs one runnable example that demonstrates the end-to-end RAG pipeline — chunking, embedding, vector storage, and similarity retrieval.
- **UN-LEARN-INSPECTABLESTAGES:** A learner needs each pipeline stage to be independently inspectable, unit-testable, and protected by validation of its inputs.
- **UN-PI-CONTEXTINJECTION:** A Pi user needs retrieved chunks injected into the model's context before each turn.
- **UN-OFFLINE-DETERMINISTIC:** A learner needs the default pipeline to run offline and deterministically with no third-party model or network dependency.
- **UN-SWAP-REPLACEABLEEMBEDDER:** A learner needs the embedding mechanism to be replaceable so a real embedding provider can be substituted through configuration.
- **UN-CACHE-REUSEVECTORS:** A learner needs the system to avoid recomputing chunk embeddings across runs by reusing previously computed vectors.

---

## Non-Goals

- **Persistence:** Persistent or on-disk vector databases are out of scope; the vector store is held in memory only.
- **Formats:** Document formats other than plain text and Markdown (for example PDF, DOCX, HTML) are out of scope.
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
- **FEAT-PI-EXTENSION:** A Pi extension that injects retrieved context on the `before_agent_start` event.
- **FEAT-INSPECT-COMMANDS:** Inspection commands that print index statistics and per-query retrieval results.
- **FEAT-CACHE-CONTENTADDRESSED:** An optional content-addressed embedding cache that avoids redundant embedding work.

---

## Use Cases

- **UC-INDEX-BUILD:** Learner builds the index. The learner runs the indexing operation; the system loads the supported documents, chunks and embeds each chunk, stores the chunks and embeddings, and reports the document and chunk counts. When the corpus directory is missing the system reports an error and leaves the index empty; when the directory holds no supported document the system builds an empty index and emits a warning.
- **UC-INSPECT-QUERY:** Learner inspects retrieval for a query. The learner runs the retrieval inspection command with a query string; the system embeds the query, scores and ranks the stored chunks by cosine similarity, and prints the top-k chunks with their source identifiers and scores without invoking the model.
- **UC-PI-AUGMENTTURN:** Pi turn augmented with retrieved context. The learner submits a prompt in the Pi session; the host fires the `before_agent_start` event; the system retrieves chunks for the prompt and returns the formatted chunks as one injected context message that the host sends to the model with the prompt.
- **UC-EMPTY-NOCONTEXT:** Query with no relevant context. The learner submits a query through a command or a Pi turn; the system embeds the query and scores the stored chunks; finding no chunk at or above the minimum score, the system returns an empty result without raising an error.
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
- **FR-PI-RETRIEVEONEVENT:** The system shall retrieve chunks for the submitted prompt when the `before_agent_start` event fires.
- **FR-PI-INJECTMESSAGE:** The system shall return the retrieved chunks to the Pi host as one injected context message for that turn.
- **FR-PI-FORMATCHUNKS:** The system shall format the injected message with the source identifier, similarity score, and text of each retrieved chunk.
- **FR-PI-SKIPWHENEMPTY:** The system shall let the turn proceed without an injected context message when retrieval returns no chunk.

### Inspection and Configuration

- **FR-INSPECT-STATS:** The system shall register a Pi command that prints the current index statistics and the active configuration.
- **FR-INSPECT-QUERY:** The system shall register a Pi command that prints the chunks retrieved for a supplied query without invoking the model.
- **FR-CONFIG-DEFAULTS:** The system shall read corpus path, chunk size, chunk overlap, top-k, minimum score, and embedder name from configuration, applying the documented default for each absent value.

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
- **AT-PI-REGISTER** (FR-PI-REGISTER, FR-PI-BUILDONSTART, UC-PI-AUGMENTTURN): Given a fake Pi host that records registrations, when the extension factory is invoked and a session-start event is delivered, then the extension registers with the host and the index is built one time.
- **AT-PI-INJECTMESSAGE** (FR-PI-RETRIEVEONEVENT, FR-PI-INJECTMESSAGE, FR-PI-FORMATCHUNKS): Given a built index and a fake `before_agent_start` event carrying a prompt, when the event handler runs, then the handler returns one message whose content lists each retrieved chunk's source identifier, score, and text.
- **AT-PI-SKIPWHENEMPTY** (FR-PI-SKIPWHENEMPTY): Given a built index that returns no chunk for a prompt, when the `before_agent_start` handler runs, then the handler injects no message and the turn proceeds unchanged.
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

---

## Traceability Matrix

| User Need | Features | Requirements |
|-----------|----------|--------------|
| UN-LEARN-PIPELINEEXAMPLE | FEAT-LOAD-DOCUMENTS, FEAT-CHUNK-FIXEDSIZE, FEAT-EMBED-PLUGGABLE, FEAT-STORE-COSINE | FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, FR-CHUNK-MAXSIZE, FR-CHUNK-OVERLAP, FR-CHUNK-OFFSETS, FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM, FR-INDEX-STORECHUNK, FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, FR-RETR-EMBEDQUERY, FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-SOURCEANDSCORE |
| UN-LEARN-INSPECTABLESTAGES | FEAT-INSPECT-COMMANDS | FR-LOAD-SKIPUNSUPPORTED, FR-LOAD-MISSINGDIR, FR-LOAD-EMPTYCORPUS, FR-CHUNK-OVERLAPGUARD, FR-RETR-MINSCORE, FR-INSPECT-STATS, FR-INSPECT-QUERY; NFR-TEST-UNITCALLABLE, NFR-REL-CONFIGERROR, NFR-DOC-RUNINSTRUCTIONS |
| UN-PI-CONTEXTINJECTION | FEAT-PI-EXTENSION | FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-PI-RETRIEVEONEVENT, FR-PI-INJECTMESSAGE, FR-PI-FORMATCHUNKS, FR-PI-SKIPWHENEMPTY; NFR-NODE-VERSION18 |
| UN-OFFLINE-DETERMINISTIC | FEAT-EMBED-PLUGGABLE | FR-EMBED-DETERMINISTIC, FR-RETR-EMPTYSTORE, FR-RETR-ZEROVECTOR; NFR-PORT-OFFLINE, NFR-DET-REPEATABLE, NFR-PERF-INDEX100, NFR-SEC-NOCODEEVAL, NFR-REL-EMPTYNOERROR |
| UN-SWAP-REPLACEABLEEMBEDDER | FEAT-EMBED-PLUGGABLE | FR-EMBED-SELECTBYNAME, FR-CONFIG-DEFAULTS |
| UN-CACHE-REUSEVECTORS | FEAT-CACHE-CONTENTADDRESSED | FR-CACHE-READPATH, FR-CACHE-CONTENTKEY, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE |

---

## Assumptions & Open Questions

### Assumptions

- **A-1:** The learner has Node.js version 18 or later installed.
- **A-2:** The corpus documents are UTF-8 encoded text.
- **A-3:** The Pi coding-agent host exposes the `before_agent_start` event and a command-registration interface as documented.
- **A-4:** The corpus is small enough to fit in memory for the duration of a session.

### Constraints

- **C-1:** The vector store is held in memory only.
- **C-2:** Only plain-text and Markdown documents are supported.
- **C-3:** The default pipeline uses no network access and no third-party runtime packages.
- **C-4:** The system runs under Node.js version 18 or later.

### Open Questions

- **Q-1:** Should the embedding cache gain an eviction or versioning policy, or remain intentionally minimal for teaching?
- **Q-2:** Should the command-line entry points expose the embedding cache path as a flag, or remain configuration-file only?
