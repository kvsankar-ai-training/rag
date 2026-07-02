# RAG Teaching Extension for the Pi Coding Agent

A small, runnable teaching app that demonstrates **Retrieval-Augmented
Generation (RAG)** end to end, packaged as a TypeScript **extension** for the
[Pi coding agent](https://pi.dev). Documents are chunked, embedded, and stored
in a vector store (in-memory by default, or an optional persistent pgvector
backend). On session start the extension builds the index and registers a
`rag_search` **tool** that the agent invokes on demand: the agent decides when
to search, the extension embeds the query, retrieves the closest chunks, and
returns them as structured hits (source, score, text) for the agent to ground
its answer.

It is built spec-first using the **agent-steered SDLC** workflow:
`srs-rag.md` (the spec) → `tools/spec_check.py` (mechanical review) →
`test/acceptance.test.ts` (executable acceptance tests) → implementation.

## The RAG pipeline (five stages)

```
corpus/*.md, *.pdf ─► convert ─► load ─► chunk ─► embed ─► vector store
                                                              │  (memory or pgvector)
   agent calls rag_search(query) ─► embed ─► cosine search ───┘─► top-k hits ─► returned to the agent
```

| Stage | Code | Requirements |
|-------|------|--------------|
| Convert PDFs to Markdown (offline) | `src/pdfConvert.ts` | FR-PDF-* |
| Load documents | `src/loader.ts` | FR-LOAD-* |
| Chunk text | `src/chunker.ts` | FR-CHUNK-* |
| Embed (pluggable, default deterministic) | `src/embedder.ts` | FR-EMBED-* |
| Store + cosine search (memory / pgvector) | `src/vectorStore.ts`, `src/pgVectorStore.ts` | FR-RETR-*, FR-STORE-* |
| Build index + retrieve | `src/pipeline.ts` | FR-INDEX-*, FR-RETR-* |
| Pi integration (`rag_search` tool) | `src/extension.ts` | FR-AGENT-* |

## Requirements

- Node.js **18 or later**.

## Install

```bash
npm install
```

The core runtime pipeline (loading, chunking, deterministic embedding, in-memory
store) uses **only Node.js built-ins** — no network access. Two capabilities pull
in small, offline-friendly libraries only when you opt into them: PDF conversion
(`unpdf`, a bundled pure-JS PDF reader) and the pgvector backend (`pg` +
`pgvector`). The deterministic default path never loads them.

## Convert PDFs to Markdown (CLI)

RAG can ingest PDFs by first converting them to Markdown, entirely offline:

```bash
npm run convert-pdf -- --out corpus report.pdf whitepaper.pdf
```

Each input `<name>.pdf` becomes `<name>.md` in the `--out` directory (default:
alongside the source). Text is extracted with the bundled `unpdf` reader — no
network call. PDFs with no extractable text (e.g. pure scans) are skipped with a
notice. Convert into `./corpus`, then run `npm run index` to include them.

## Build the index (CLI)

```bash
npm run index
npm run index -- --corpus ./news-corpus   # override the corpus for this run
```

Builds the index from `corpusPath` in `rag.config.json` (default `./corpus`) and
prints statistics (document count, chunk count, and the active configuration).
Pass `--corpus <dir>` to index a different folder for that run only — the config
file is left untouched.

## Query the index without a model (CLI)

```bash
npm run query -- "what is cosine similarity?"
npm run query -- --corpus ./corpus "what is cosine similarity?"
```

Prints the retrieved chunks and their similarity scores. No model is called —
this is the teaching view of the retrieval step. `--corpus <dir>` (given before
the question) overrides the corpus for that run only.

## Ask end-to-end: retrieval + generation via Pi (CLI)

```bash
npm run ask -- "who won the Nottingham test?"
```

This is the **full RAG loop**. It retrieves the top-k chunks, writes a grounded
prompt, and pipes it to the Pi coding agent in non-interactive print mode
(`pi -p`) as the upstream agent. Pi's model then answers using only the
retrieved context and cites the source file. Requires Pi to be installed and
authenticated (`pi` then `/login`, or an API key in the environment).

## Run the acceptance tests

```bash
npm test
```

Runs `test/acceptance.test.ts`, whose tests are named after the acceptance
criteria (e.g. `AT-LOAD-STABLEIDS`) in `srs-rag.md` and, in a leading comment,
reference the requirement and design component each verifies. To
measure line coverage of the core pipeline and print a labeled summary:

```bash
npm run test:cov
```

To type-check the sources:

```bash
npm run build
```

## Review the spec mechanically

```bash
python tools/spec_check.py srs-rag.md
```

## Use it as a Pi extension

1. Load this project's `src/extension.ts` into Pi. The quickest way is
   `pi -e src/extension.ts` (Pi runs the TypeScript directly); to register it
   permanently use `pi install src/extension.ts`, or place it where Pi discovers
   extensions (e.g. `~/.pi/agent/extensions/`). See the
   [Pi extensions docs](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs/extensions.md).
2. Put your documents in the folder named by `corpusPath` in `rag.config.json`
   (`.txt` and `.md` supported; convert PDFs first with `npm run convert-pdf`).
3. Start Pi. The extension builds the index on session start and registers:
   - a **`rag_search`** tool the agent invokes on demand with `{ query, topK? }`,
     returning structured hits (source, score, text) to ground its answer;
   - two slash commands for manual inspection: `rag-stats` and `rag-query`.

Unlike earlier versions, the extension no longer auto-injects context on every
turn — retrieval happens only when the agent chooses to call `rag_search`, so
the model controls when it needs the corpus.

**Secrets under Pi.** Pi does not read `.env` files itself, so the extension
calls the same loader the CLI uses on startup (`./.env` then `~/.env`, without
overwriting real environment variables). This makes secrets such as
`OPENAI_API_KEY` available to the OpenAI embedder when running inside Pi. Note
that this key is for the *retrieval* embedder and is independent of how Pi
authenticates its own answering model.

Pi calls the default export with its `ExtensionAPI`. This project models the
small slice of that API it uses with local interfaces (`PiExtensionApi`,
`ToolDefinition`, `AgentToolResult` in `src/extension.ts`) so it stays
dependency-free; for full type safety you can import `ExtensionAPI` from
`@earendil-works/pi-coding-agent`. The `rag_search` result returns `content` as
an **array of Pi content blocks** (`[{ type: "text", text }]`) — Pi renders
results via `content.filter(...)`, so a bare string crashes the host. Because
these local interfaces mirror the SDK, keep them in sync (see `docs/adr/
ADR-PIAPI.md` "Drift control").

## Optional: a persistent pgvector backend

By default the store is in-memory and rebuilt each run. For persistence across
runs you can switch to a PostgreSQL + [pgvector](https://github.com/pgvector/pgvector)
backend. A ready-to-use database is provided via Docker Compose:

```bash
docker compose up -d          # starts pgvector on host port 5433
```

Then point the config at it (see `rag.config.example.json`):

```json
{
  "vectorStoreBackend": "pgvector",
  "pgConnectionString": "postgres://rag:rag@localhost:5433/rag"
}
```

Now `npm run index` writes the embeddings into pgvector, and later `npm run
query` / the `rag_search` tool read them back **without rebuilding**. The store
records the embedder name and dimension on first use and refuses a later run that
mixes a different embedder or dimension.

**Re-index caveat:** the pgvector store persists whatever you last indexed. After
you change the corpus, the chunker settings, or the embedder, run `npm run index`
again to refresh the stored vectors — stale rows are replaced transactionally.
The pgvector backend returns the same ranked hits and scores as the in-memory
store, so switching backends does not change retrieval behavior.

When you are done, tear the database down with `docker compose down -v`.

## Configuration

Defaults (see `srs-rag.md`, Section 2.1):

| Key | Default |
|-----|---------|
| `corpusPath` | `./corpus` |
| `chunkSize` | `500` |
| `chunkOverlap` | `100` |
| `topK` | `3` |
| `minScore` | `0.0` |
| `embedderName` | `deterministic` |
| `vectorStoreBackend` | `memory` |
| `pgConnectionString` | _(unset; required only for `pgvector`)_ |

Override any value by creating a `rag.config.json` in the working directory
(see `rag.config.example.json`).

## Switch the embedder (deterministic ↔ OpenAI)

The embedder is pluggable and selected by name via `embedderName`. The default
`deterministic` embedder is offline and repeatable — ideal for teaching and
tests. An `openai` embedder (`src/openaiEmbedder.ts`, model
`text-embedding-3-small`) is available for real semantic embeddings; select it
in `rag.config.json` and provide an API key in the environment:

```json
{ "embedderName": "openai" }
```

Switching the embedder changes the vector space, so re-run `npm run index` after
changing it (and, with the pgvector backend, the dimension guard enforces this).

### Register a custom embedder programmatically

To add your own `Embedder` (anything implementing `{ name, dimensions,
embed(text) }`), register it and select it by name:

```ts
import { createRagExtension } from "./src/extension.js";
import { EmbedderRegistry, DeterministicEmbedder } from "./src/embedder.js";

const registry = new EmbedderRegistry()
  .register(new DeterministicEmbedder())
  .register(myEmbedder); // implements { name, dimensions, embed(text) }

createRagExtension({ registry, config: { embedderName: myEmbedder.name } });
```

## Project layout

```
srs-rag.md                 The Software Requirements Specification (spec-first)
design.md                  The Software Design Document
plan.md                    The work plan (PR-by-PR)
tools/spec_check.py        Mechanical spec reviewer
docker-compose.yml         Optional pgvector database for the persistent backend
src/                       Pipeline stages, PDF conversion, stores, Pi extension
corpus/                    Teaching documents
docs/rag-teaching.html     Illustrated walkthrough of the pipeline
test/                      Executable acceptance and unit tests
```
