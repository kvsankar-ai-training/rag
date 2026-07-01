# RAG Teaching Extension for the Pi Coding Agent

A small, runnable teaching app that demonstrates **Retrieval-Augmented
Generation (RAG)** end to end, packaged as a TypeScript **extension** for the
[Pi coding agent](https://pi.dev). Documents are chunked, embedded, and stored
in an in-memory vector store. On each Pi turn the extension embeds your prompt,
retrieves the closest chunks, and injects them into the model's context via the
`before_agent_start` event.

It is built spec-first using the **agent-steered SDLC** workflow:
`srs-rag.md` (the spec) → `tools/spec_check.py` (mechanical review) →
`test/acceptance.test.ts` (executable acceptance tests) → implementation.

## The RAG pipeline (five stages)

```
corpus/*.md ──► load ──► chunk ──► embed ──► vector store
                                                 │
   user query ──► embed ──► cosine search ───────┘──► top-k chunks ──► inject into Pi turn
```

| Stage | Code | Requirements |
|-------|------|--------------|
| Load documents | `src/loader.ts` | FR-1..FR-5 |
| Chunk text | `src/chunker.ts` | FR-6..FR-9 |
| Embed (pluggable, default deterministic) | `src/embedder.ts` | FR-10..FR-13 |
| Store + cosine search | `src/vectorStore.ts` | FR-14, FR-18..FR-22 |
| Build index + retrieve | `src/pipeline.ts` | FR-15..FR-22 |
| Pi integration | `src/extension.ts` | FR-23..FR-30 |

## Requirements

- Node.js **18 or later**.

## Install

```bash
npm install
```

The runtime pipeline (`src/`) uses **only Node.js built-ins** — no third-party
or network dependencies. The dev dependencies (`typescript`, `vitest`, `tsx`)
are used only for building and testing.

## Build the index (CLI)

```bash
npm run index
```

Builds the index from `./corpus` and prints statistics (document count, chunk
count, and the active configuration).

## Query the index without a model (CLI)

```bash
npm run query -- "what is cosine similarity?"
```

Prints the retrieved chunks and their similarity scores. No model is called —
this is the teaching view of the retrieval step.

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

1. Place this project's `src/extension.ts` (compiled or run via `tsx`) where Pi
   loads extensions — for example `~/.pi/agent/extensions/` or `.pi/extensions/`
   — or publish it as a Pi package. See the
   [Pi extensions docs](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs/extensions.md).
2. Put your documents in `./corpus` (`.txt` and `.md` supported).
3. Start Pi. The extension builds the index on session start, injects retrieved
   context before each turn, and adds two commands: `rag-stats` and `rag-query`.

Pi calls the default export with its `ExtensionAPI`. This project models the
small slice of that API it uses with local interfaces (`PiExtensionApi` in
`src/extension.ts`) so it stays dependency-free; for full type safety you can
import `ExtensionAPI` from `@earendil-works/pi-coding-agent`.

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

Override any value by creating a `rag.config.json` in the working directory
(see `rag.config.example.json`).

## Swap in a real embedder

The embedder is pluggable (FR-13). Register another `Embedder` under a name and
select it via `embedderName`:

```ts
import { createRagExtension } from "./src/extension.js";
import { EmbedderRegistry, DeterministicEmbedder } from "./src/embedder.js";

const registry = new EmbedderRegistry()
  .register(new DeterministicEmbedder())
  .register(myOpenAiEmbedder); // implements { name, dimensions, embed(text) }

createRagExtension({ registry, config: { embedderName: myOpenAiEmbedder.name } });
```

## Project layout

```
srs-rag.md                 The Software Requirements Specification (spec-first)
tools/spec_check.py        Mechanical spec reviewer
src/                       Pipeline stages + Pi extension
corpus/                    Teaching documents
test/acceptance.test.ts    Executable acceptance tests (AT-1..AT-29)
```
