/**
 * Executable acceptance tests for the RAG Teaching Extension.
 *
 * Each test is named after its acceptance criterion in srs-rag.md and, in a
 * leading comment, references the requirement and design component it verifies.
 * The suite is deterministic and offline. Run with: npm test
 */
import { describe, it, expect } from "vitest";

import { chunkText } from "../src/chunker.js";
import {
  ConfigError,
  DEFAULT_CONFIG,
  resolveConfig,
  validateConfig,
} from "../src/config.js";
import {
  DeterministicEmbedder,
  Embedder,
  EmbedderRegistry,
  defaultRegistry,
} from "../src/embedder.js";
import { OpenAIEmbedder } from "../src/openaiEmbedder.js";
import { loadCorpus } from "../src/loader.js";
import { buildIndex, retrieve } from "../src/pipeline.js";
import { EmbeddingCache, contentKey } from "../src/embeddingCache.js";
import { InMemoryVectorStore } from "../src/vectorStore.js";
import { createRagExtension, PiExtensionApi, CommandSpec } from "../src/extension.js";
import { corpusDir, makeCorpus, makeEmptyDir, readSrcFiles } from "./helpers.js";

const reg = () => defaultRegistry();
const cfg = (over = {}) => resolveConfig(over);

describe("Document loading", () => {
  it("AT-LOAD-STABLEIDS: loads supported documents with stable ids (FR-LOAD-READSUPPORTED, FR-LOAD-STABLEID, COMP-LOADER)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha", "b.md": "beta" });
    const result = await loadCorpus(dir);
    expect(result.documents.map((d) => d.id).sort()).toEqual(["a.md", "b.md"]);
  });

  it("AT-LOAD-SKIPUNSUPPORTED: skips unsupported file extensions (FR-LOAD-SKIPUNSUPPORTED, COMP-LOADER)", async () => {
    const dir = await makeCorpus({ "note.txt": "hello", "image.png": "binary" });
    const result = await loadCorpus(dir);
    expect(result.documents.map((d) => d.id)).toEqual(["note.txt"]);
    expect(result.skipped).toContain("image.png");
  });

  it("AT-LOAD-MISSINGDIR: reports a missing corpus and leaves the index empty (FR-LOAD-MISSINGDIR, COMP-LOADER)", async () => {
    const missing = "./definitely-not-a-real-corpus-dir";
    const result = await buildIndex(cfg({ corpusPath: missing }), reg());
    expect(result.stats.chunks).toBe(0);
    expect(result.errors.join(" ")).toContain(missing);
  });

  it("AT-LOAD-EMPTYCORPUS: builds an empty index and warns on an empty corpus (FR-LOAD-EMPTYCORPUS, COMP-LOADER)", async () => {
    const dir = await makeEmptyDir();
    const result = await buildIndex(cfg({ corpusPath: dir }), reg());
    expect(result.stats).toEqual({ documents: 0, chunks: 0 });
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("Chunking", () => {
  const text = Array.from({ length: 1000 }, (_, i) =>
    String.fromCharCode(97 + (i % 26)),
  ).join("");

  it("AT-CHUNK-MAXSIZE: every chunk is at most the configured size (FR-CHUNK-MAXSIZE, COMP-CHUNKER)", () => {
    const chunks = chunkText("d", text, 400, 100);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(400);
  });

  it("AT-CHUNK-OVERLAP: consecutive chunks overlap by exactly the configured amount (FR-CHUNK-OVERLAP)", () => {
    const size = 400;
    const overlap = 100;
    const chunks = chunkText("d", text, size, overlap);
    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 0; i + 1 < chunks.length; i++) {
      const tail = chunks[i].text.slice(size - overlap);
      const head = chunks[i + 1].text.slice(0, overlap);
      expect(tail).toBe(head);
    }
  });

  it("AT-CHUNK-OFFSETS: each chunk records source id and start offset (FR-CHUNK-OFFSETS)", () => {
    const chunks = chunkText("doc-1", text, 400, 100);
    expect(chunks.map((c) => c.start)).toEqual([0, 300, 600]);
    expect(chunks.every((c) => c.docId === "doc-1")).toBe(true);
  });

  it("AT-CHUNK-OVERLAPGUARD: rejects overlap >= chunk size as a config error (FR-CHUNK-OVERLAPGUARD, COMP-CONFIG)", async () => {
    expect(() => validateConfig(cfg({ chunkOverlap: 500, chunkSize: 500 }), ["deterministic"])).toThrow(
      ConfigError,
    );
    await expect(buildIndex(cfg({ chunkOverlap: 500, chunkSize: 500 }), reg())).rejects.toThrow(
      ConfigError,
    );
  });
});

describe("Embedding", () => {
  it("AT-EMBED-UNITVECTOR: embeds to a fixed-length unit vector (FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM, COMP-EMBEDDER)", () => {
    const embedder = new DeterministicEmbedder(256);
    const vector = embedder.embed("retrieval augmented generation");
    expect(vector.length).toBe(256);
    const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0));
    expect(Math.abs(norm - 1)).toBeLessThan(1e-9);
  });

  it("AT-EMBED-DETERMINISTIC: identical text yields identical vectors across runs (FR-EMBED-DETERMINISTIC, COMP-EMBEDDER)", () => {
    const a = new DeterministicEmbedder().embed("cats and embeddings");
    const b = new DeterministicEmbedder().embed("cats and embeddings");
    expect(a).toEqual(b);
  });

  it("AT-EMBED-SELECTBYNAME: the embedder named in config is the one used (FR-EMBED-SELECTBYNAME, COMP-LOADENV)", async () => {
    const calls: string[] = [];
    const recording: Embedder = {
      name: "recording",
      dimensions: 4,
      embed(t: string) {
        calls.push(t);
        return [1, 0, 0, 0];
      },
    };
    const registry = new EmbedderRegistry()
      .register(new DeterministicEmbedder())
      .register(recording);
    const dir = await makeCorpus({ "x.md": "hello world" });
    const config = cfg({ corpusPath: dir, embedderName: "recording" });
    const result = await buildIndex(config, registry);
    await retrieve(result.store, config, registry.get("recording"), "a query");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("OpenAI embedder requires an API key when used, no network (COMP-OPENAI)", async () => {
    const embedder = new OpenAIEmbedder({ apiKey: undefined });
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      await expect(embedder.embed("hello")).rejects.toThrow(ConfigError);
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });

  it("OpenAI embedder: batches inputs and unit-normalizes output (injected fetch)", async () => {
    const fakeFetch = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { input: string[] };
      const data = body.input.map((_text, index) => ({ index, embedding: [3, 4] }));
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        json: async () => ({ data }),
      };
    }) as unknown as typeof fetch;
    const embedder = new OpenAIEmbedder({ apiKey: "fake-api-key", fetchImpl: fakeFetch });
    const vectors = await embedder.embedMany(["a", "b"]);
    expect(vectors).toHaveLength(2);
    for (const v of vectors) {
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      expect(Math.abs(norm - 1)).toBeLessThan(1e-9); // FR-EMBED-UNITNORM
    }
  });
});

describe("Indexing and retrieval", () => {
  it("AT-INDEX-COUNTS: index holds one entry per chunk and reports counts (FR-INDEX-STORECHUNK, FR-INDEX-BUILDONEPASS, FR-INDEX-REPORTCOUNTS, COMP-PIPELINE, COMP-STORE)", async () => {
    const dir = await makeCorpus({ "a.md": "one", "b.md": "two", "c.md": "three" });
    const result = await buildIndex(cfg({ corpusPath: dir }), reg());
    expect(result.stats.documents).toBe(3);
    // Oracle: with minScore=-1 the store returns every stored vector, so the
    // hit count equals the reported chunk count (COMP-STORE async query).
    const probe = await reg().get("deterministic").embed("one");
    const stored = await result.store.query(probe, 1000, -1);
    expect(stored.length).toBe(result.stats.chunks);
  });

  it("AT-RETR-RANKED: returns top-k chunks ranked by cosine similarity (FR-RETR-EMBEDQUERY, FR-RETR-COSINESCORE, FR-RETR-TOPK, COMP-STORE)", async () => {
    const dir = await makeCorpus({
      "cats.md": "Cats are wonderful pets. A cat loves to purr, meow, and nap in the sun.",
      "finance.md": "Banks manage money and loans. Interest rates affect mortgages and savings.",
    });
    const config = cfg({ corpusPath: dir });
    const result = await buildIndex(config, reg());
    const hits = await retrieve(result.store, config, reg().get("deterministic"), "tell me about cats");
    expect(hits.length).toBeLessThanOrEqual(config.topK);
    expect(hits[0].docId).toBe("cats.md");
    for (let i = 0; i + 1 < hits.length; i++) {
      expect(hits[i].score).toBeGreaterThanOrEqual(hits[i + 1].score);
    }
  });

  it("AT-RETR-MINSCORE: omits chunks below the minimum score (FR-RETR-MINSCORE, COMP-STORE)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha beta gamma" });
    const config = cfg({ corpusPath: dir, minScore: 1.1 });
    const result = await buildIndex(config, reg());
    const hits = await retrieve(result.store, config, reg().get("deterministic"), "alpha");
    expect(hits).toEqual([]);
  });

  it("AT-RETR-EMPTYSTORE: empty store returns no result and does not throw (FR-RETR-EMPTYSTORE, COMP-STORE)", async () => {
    const store = new InMemoryVectorStore();
    await store.init({ embedderName: "deterministic", dimensions: 256 });
    expect(await store.query([1, 0, 0], 3, 0)).toEqual([]);
  });

  it("AT-RETR-SOURCEANDSCORE: each hit includes source id and score (FR-RETR-SOURCEANDSCORE, COMP-STORE)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha beta gamma" });
    const config = cfg({ corpusPath: dir });
    const result = await buildIndex(config, reg());
    const hits = await retrieve(result.store, config, reg().get("deterministic"), "alpha");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].docId).toBe("a.md");
    expect(typeof hits[0].score).toBe("number");
  });

  it("AT-RETR-ZEROVECTOR: a zero-magnitude query embedding yields an empty result (FR-RETR-ZEROVECTOR, COMP-STORE)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha beta gamma" });
    const config = cfg({ corpusPath: dir });
    const result = await buildIndex(config, reg());
    const embedder = new DeterministicEmbedder();
    // A query with no tokenizable terms (punctuation/non-ASCII) embeds to the
    // zero vector; retrieval must return [] rather than arbitrary chunks.
    const zeroVector = embedder.embed("!!! 世界 ???");
    const norm = Math.sqrt(zeroVector.reduce((s, x) => s + x * x, 0));
    expect(norm).toBe(0);
    const hits = await retrieve(result.store, config, embedder, "!!! 世界 ???");
    expect(hits).toEqual([]);
  });
});

describe("Pi integration", () => {
  class FakePi implements PiExtensionApi {
    handlers = new Map<string, (event: any, ctx?: any) => any>();
    commands = new Map<string, CommandSpec>();
    on(event: string, handler: (event: any, ctx?: any) => any): void {
      this.handlers.set(event, handler);
    }
    registerCommand(name: string, spec: CommandSpec): void {
      this.commands.set(name, spec);
    }
  }

  it("AT-PI-REGISTER: registers with the host and builds the index once on session start (FR-PI-REGISTER, FR-PI-BUILDONSTART, COMP-EXTENSION)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha" });
    const ext = createRagExtension({ config: { corpusPath: dir } });
    const pi = new FakePi();
    ext.register(pi);
    expect(pi.handlers.has("before_agent_start")).toBe(true);
    expect(pi.commands.has("rag-stats")).toBe(true);
    await pi.handlers.get("session_start")!({});
    expect(ext.getBuildCount()).toBe(1);
  });

  it("AT-PI-INJECTMESSAGE: injects a formatted context message before the turn (FR-PI-RETRIEVEONEVENT, FR-PI-INJECTMESSAGE, FR-PI-FORMATCHUNKS, COMP-FORMAT)", async () => {
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const out = await ext.beforeAgentStart({ prompt: "What is retrieval augmented generation?" });
    expect(out.message).toBeDefined();
    expect(out.message!.customType).toBe("rag-context");
    expect(out.message!.content).toContain("source=");
    expect(out.message!.content).toContain("score=");
    expect(out.message!.content).toContain("rag-overview.md");
  });

  it("AT-PI-SKIPWHENEMPTY: injects nothing when retrieval is empty (FR-PI-SKIPWHENEMPTY, COMP-EXTENSION)", async () => {
    const ext = createRagExtension({ config: { corpusPath: corpusDir, minScore: 1.1 } });
    const out = await ext.beforeAgentStart({ prompt: "anything at all" });
    expect(out.message).toBeUndefined();
  });

  it("AT-INSPECT-STATS: the stats command reports counts and configuration (FR-INSPECT-STATS, COMP-CLI)", async () => {
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const out = await ext.statsCommand();
    expect(out.content).toContain("documents indexed");
    expect(out.content).toContain("chunks indexed");
    expect(out.content).toContain("embedderName");
  });

  it("AT-INSPECT-QUERY: the query command prints chunks without invoking the model (FR-INSPECT-QUERY, COMP-CLI)", async () => {
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const out = await ext.queryCommand("embeddings and cosine similarity");
    expect(out.content.startsWith("Retrieved")).toBe(true);
    expect(out.content).toContain("source=");
  });
});

describe("Configuration and non-functional requirements", () => {
  it("AT-CONFIG-DEFAULTS: applies documented defaults for absent values (FR-CONFIG-DEFAULTS, COMP-CONFIG)", () => {
    const config = resolveConfig({ corpusPath: "/custom", chunkOverlap: 50 });
    expect(config.corpusPath).toBe("/custom");
    expect(config.chunkOverlap).toBe(50);
    expect(config.chunkSize).toBe(DEFAULT_CONFIG.chunkSize);
    expect(config.topK).toBe(DEFAULT_CONFIG.topK);
  });

  it("AT-PORT-OFFLINE: uses no network and no third-party runtime imports (NFR-PORT-OFFLINE, COMP-ASK)", async () => {
    const files = await readSrcFiles();
    const network = /\b(node:)?(https?|net|dns|tls|dgram)\b|fetch\s*\(/;
    // NFR-PORT-OFFLINE governs the DEFAULT pipeline. Opt-in / shell modules that
    // wrap a third-party library are excluded from the static import purity scan:
    // the OpenAI embedder (G-OPENAI, non-default provider) and the PDF converter
    // (COMP-PDF, which uses the pure-JS offline `unpdf` library and is guarded at
    // runtime by AT-PDF-OFFLINE).
    const optInProviders = new Set(["openaiEmbedder.ts", "pdfConvert.ts"]);
    for (const file of files) {
      if (optInProviders.has(file.name)) continue;
      const imports = [...file.text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      for (const spec of imports) {
        const allowed = spec.startsWith("node:") || spec.startsWith(".");
        expect(allowed, `${file.name} imports ${spec}`).toBe(true);
      }
      expect(network.test(file.text), `${file.name} references network API`).toBe(false);
    }
  });

  it("AT-PERF-INDEX100: indexes 100 documents within 10 seconds (NFR-PERF-INDEX100)", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 100; i++) {
      files[`doc-${i}.md`] = `Document ${i} about topic ${i % 7} with several words to embed.`;
    }
    const dir = await makeCorpus(files);
    const start = Date.now();
    const result = await buildIndex(cfg({ corpusPath: dir }), reg());
    const elapsed = Date.now() - start;
    expect(result.stats.documents).toBe(100);
    expect(elapsed).toBeLessThan(10000);
  });

  it("AT-TEST-UNITCALLABLE: each stage is callable without a running Pi session (NFR-TEST-UNITCALLABLE)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha beta gamma delta" });
    const load = await loadCorpus(dir);
    const chunks = chunkText(load.documents[0].id, load.documents[0].text, 500, 100);
    const embedder = new DeterministicEmbedder();
    const vector = embedder.embed(chunks[0].text);
    const store = new InMemoryVectorStore();
    await store.init({ embedderName: embedder.name, dimensions: embedder.dimensions });
    await store.upsert([{ id: "a#0", docId: "a.md", start: 0, text: chunks[0].text, vector }]);
    const hits = await store.query(embedder.embed("alpha"), 3, 0);
    expect(hits[0].docId).toBe("a.md");
  });

  it("AT-NODE-VERSION18: runs on Node.js 18 or later (NFR-NODE-VERSION18)", () => {
    const major = Number(process.versions.node.split(".")[0]);
    expect(major).toBeGreaterThanOrEqual(18);
  });

  it("AT-SEC-NOCODEEVAL: treats content and queries as data, never code (NFR-SEC-NOCODEEVAL)", async () => {
    const files = await readSrcFiles();
    for (const file of files) {
      expect(/\beval\s*\(|new\s+Function\s*\(/.test(file.text), `${file.name}`).toBe(false);
    }
    const dir = await makeCorpus({ "danger.md": "system call: process.exit(1) should be inert text" });
    const config = cfg({ corpusPath: dir });
    const result = await buildIndex(config, reg());
    const hits = await retrieve(result.store, config, reg().get("deterministic"), "system process exit");
    expect(hits[0].text).toContain("process.exit(1)");
  });

  it("AT-CONFIG-UNKNOWNEMBEDDER: reports an error for an unknown embedder without crashing (NFR-REL-EMPTYNOERROR)", async () => {
    const dir = await makeCorpus({ "a.md": "alpha" });
    await expect(buildIndex(cfg({ corpusPath: dir, embedderName: "nope" }), reg())).rejects.toThrow(
      ConfigError,
    );
  });

  it("AT-DOC-COMMANDS: documents the exact build and test commands (NFR-DOC-RUNINSTRUCTIONS)", async () => {
    const { readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { repoRoot } = await import("./helpers.js");
    const readme = await readFile(path.join(repoRoot, "README.md"), "utf-8");
    expect(readme).toContain("npm test");
    expect(readme).toContain("npm run index");
  });

  it("AT-CACHE-REUSE: caches embeddings so a rebuild re-embeds no chunk (FR-CACHE-READPATH, FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT, FR-CACHE-WRITEFILE, COMP-CACHE, COMP-PIPELINE)", async () => {
    const os = await import("node:os");
    const path = await import("node:path");
    const { existsSync } = await import("node:fs");

    let calls = 0;
    const counting: Embedder = {
      name: "counting",
      dimensions: 4,
      embedMany(texts: string[]) {
        calls += texts.length;
        return Promise.resolve(texts.map(() => [1, 0, 0, 0]));
      },
      embed(text: string) {
        calls += 1;
        void text;
        return [1, 0, 0, 0];
      },
    };
    const registry = new EmbedderRegistry()
      .register(new DeterministicEmbedder())
      .register(counting);

    const cacheFile = path.join(os.tmpdir(), `rag-cache-${Date.now()}-${Math.random()}.json`);
    const dir = await makeCorpus({ "a.md": "alpha", "b.md": "beta", "c.md": "gamma" });
    const config = cfg({ corpusPath: dir, embedderName: "counting", embeddingCachePath: cacheFile });

    const first = await buildIndex(config, registry);
    const callsAfterFirst = calls;
    expect(callsAfterFirst).toBe(first.stats.chunks); // embedded every chunk once
    expect(existsSync(cacheFile)).toBe(true); // cache persisted (FR-CACHE-WRITEFILE)

    await buildIndex(config, registry);
    expect(calls).toBe(callsAfterFirst); // second build embedded nothing (FR-CACHE-EMBEDONMISS, FR-CACHE-REUSEONHIT)
  });

  it("AT-CACHE-CONTENTKEY: content keys are stable for identical text and differ otherwise (FR-CACHE-CONTENTKEY, COMP-CACHE)", () => {
    const a1 = contentKey("hello world", "openai-3-small", 1536);
    const a2 = contentKey("hello world", "openai-3-small", 1536);
    const b = contentKey("different text", "openai-3-small", 1536);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    // A cache addressed by these keys round-trips a stored vector in memory.
    const cache = EmbeddingCache.load("./definitely-no-such-cache-file.json");
    cache.set(a1, [0.1, 0.2]);
    expect(cache.get(a2)).toEqual([0.1, 0.2]);
  });
});
