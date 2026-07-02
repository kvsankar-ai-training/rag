/**
 * Persistent pgvector backend integration tests (COMP-PGVECTORSTORE,
 * IFACE-VECTORSTORE) against the docker-compose Postgres on host port 5433.
 * Cover schema, the dimension guard, upsert + cosine query, persistence across
 * a reconnect, and in-memory parity (TEST-PGVECTOR-PERSIST, TEST-PGVECTOR-PARITY).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import pg from "pg";
import { PgVectorStore } from "../src/pgVectorStore.js";
import { InMemoryVectorStore, StoredChunk } from "../src/vectorStore.js";
import { DeterministicEmbedder } from "../src/embedder.js";
import { createStore } from "../src/storeFactory.js";
import { resolveConfig, ConfigError } from "../src/config.js";

const CONN =
  process.env.RAG_PG_CONNECTION_STRING ?? "postgres://rag:rag@localhost:5433/rag";

const embedder = new DeterministicEmbedder();
const meta = { embedderName: embedder.name, dimensions: embedder.dimensions };

function buildRecords(): StoredChunk[] {
  const rows: [string, string, number, string][] = [
    ["a#0", "docA", 0, "cats and dogs are common household pets"],
    ["b#0", "docB", 0, "vector databases store embeddings for similarity search"],
    ["c#0", "docC", 0, "the weather today is sunny with a light breeze"],
    ["d#0", "docD", 0, "cosine similarity measures the angle between vectors"],
  ];
  return rows.map(([id, docId, start, text]) => ({
    id,
    docId,
    start,
    text,
    vector: embedder.embed(text),
  }));
}

/** Drop the store tables so each test starts from a clean schema. */
async function resetDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: CONN, connectionTimeoutMillis: 5000 });
  await client.connect();
  await client.query("DROP TABLE IF EXISTS rag_chunks");
  await client.query("DROP TABLE IF EXISTS rag_store_meta");
  await client.end();
}

let stores: PgVectorStore[] = [];
function track(store: PgVectorStore): PgVectorStore {
  stores.push(store);
  return store;
}

describe("pgvector store", () => {
  beforeEach(async () => {
    stores = [];
    await resetDatabase();
  });

  afterEach(async () => {
    for (const store of stores) {
      try {
        await store.close();
      } catch {
        /* already closed */
      }
    }
  });

  it("ensures the extension and vector table before any vector is written", async () => {
    // Covers: FR-STORE-ENSURESCHEMA, AT-STORE-ENSURESCHEMA, TEST-PGVECTOR-PERSIST (PR-STORE-PGVECTOR)
    const store = track(new PgVectorStore(CONN));
    await store.init(meta);

    const inspector = new pg.Client({ connectionString: CONN });
    await inspector.connect();
    const table = await inspector.query("SELECT to_regclass('public.rag_chunks') AS t");
    const ext = await inspector.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
    await inspector.end();

    expect(table.rows[0].t).toBe("rag_chunks");
    expect(ext.rows.length).toBe(1);
    expect(await store.query(embedder.embed("anything"), 3, 0)).toEqual([]);
  });

  it("records the embedder dimension and refuses a later mismatched dimension", async () => {
    // Covers: FR-STORE-DIMCHECK, AT-STORE-DIMCHECK, FR-STORE-CONNECT (PR-STORE-PGVECTOR)
    const store = track(new PgVectorStore(CONN));
    await store.init(meta);
    await store.replaceCorpus(buildRecords());
    await store.close();

    const mismatched = track(new PgVectorStore(CONN));
    await expect(
      mismatched.init({ embedderName: "deterministic", dimensions: 128 }),
    ).rejects.toThrow(ConfigError);

    const same = track(new PgVectorStore(CONN));
    await same.init(meta);
    const hits = await same.query(embedder.embed("vector similarity search"), 10, 0);
    expect(hits.length).toBe(4);
  });

  it("upserts, queries by similarity, and replaces a changed chunk without duplicating", async () => {
    // Covers: FR-STORE-UPSERT, FR-STORE-QUERYSIMILARITY, AT-STORE-UPSERTQUERY (PR-STORE-PGVECTOR)
    const store = track(new PgVectorStore(CONN));
    await store.init(meta);
    await store.replaceCorpus(buildRecords());

    const topHits = await store.query(embedder.embed("vector embeddings similarity"), 2, 0);
    expect(topHits.length).toBe(2);
    expect(topHits[0].score).toBeGreaterThanOrEqual(topHits[1].score);

    await store.upsert([
      { id: "b#0", docId: "docB", start: 0, text: "totally different content now", vector: embedder.embed("totally different content now") },
    ]);
    const changed = await store.query(embedder.embed("totally different content now"), 1, 0);
    expect(changed[0].id).toBe("b#0");
    expect(changed[0].text).toBe("totally different content now");

    const inspector = new pg.Client({ connectionString: CONN });
    await inspector.connect();
    const count = await inspector.query("SELECT count(*)::int AS n FROM rag_chunks");
    await inspector.end();
    expect(count.rows[0].n).toBe(4);
  });

  it("persists stored chunks across a reconnect without rebuilding the index", async () => {
    // Covers: FR-STORE-PERSISTACROSSRUNS, AT-STORE-PERSIST, TEST-PGVECTOR-PERSIST (PR-STORE-PGVECTOR)
    const first = track(new PgVectorStore(CONN));
    await first.init(meta);
    await first.replaceCorpus(buildRecords());
    await first.close();

    const second = track(new PgVectorStore(CONN));
    await second.init(meta); // no replaceCorpus: rows must already be present
    const hits = await second.query(embedder.embed("cosine similarity between vectors"), 10, 0);
    expect(hits.length).toBe(4);
    expect(hits.map((h) => h.id).sort()).toEqual(["a#0", "b#0", "c#0", "d#0"]);
  });

  it("returns the same ranked hits and scores as the in-memory store", async () => {
    // Covers: NFR-STORE-PARITY, AT-STORE-PARITY, TEST-PGVECTOR-PARITY (PR-STORE-PGVECTOR)
    const records = buildRecords();
    const query = embedder.embed("how do vector embeddings measure similarity");

    const mem = new InMemoryVectorStore();
    await mem.init(meta);
    await mem.replaceCorpus(records);
    const memHits = await mem.query(query, 4, 0);

    const pgStore = track(new PgVectorStore(CONN));
    await pgStore.init(meta);
    await pgStore.replaceCorpus(records);
    const pgHits = await pgStore.query(query, 4, 0);

    expect(pgHits.map((h) => h.id)).toEqual(memHits.map((h) => h.id));
    for (let i = 0; i < memHits.length; i++) {
      expect(pgHits[i].score).toBeCloseTo(memHits[i].score, 6);
    }
  });

  it("breaks score ties by codepoint id identically to the in-memory store", async () => {
    // Covers: NFR-STORE-PARITY, FR-RETR-TOPK (PR-STORE-PGVECTOR)
    // Chunks with identical text share an identical vector, so their scores tie;
    // the id tie-break (case/punctuation sensitive) must match both backends.
    const sharedText = "identical tied content for the ranking tie break";
    const vector = embedder.embed(sharedText);
    const tied: StoredChunk[] = [
      { id: "Zeta#0", docId: "Zeta", start: 0, text: sharedText, vector },
      { id: "alpha#0", docId: "alpha", start: 0, text: sharedText, vector },
      { id: "Alpha#0", docId: "Alpha", start: 0, text: sharedText, vector },
      { id: "alpha-2#0", docId: "alpha-2", start: 0, text: sharedText, vector },
      { id: "alpha_1#0", docId: "alpha_1", start: 0, text: sharedText, vector },
    ];

    const mem = new InMemoryVectorStore();
    await mem.init(meta);
    await mem.replaceCorpus(tied);
    const memHits = await mem.query(embedder.embed(sharedText), 10, 0);

    const pgStore = track(new PgVectorStore(CONN));
    await pgStore.init(meta);
    await pgStore.replaceCorpus(tied);
    const pgHits = await pgStore.query(embedder.embed(sharedText), 10, 0);

    expect(pgHits.map((h) => h.id)).toEqual(memHits.map((h) => h.id));
  });

  it("is selected by the store factory for the pgvector backend", async () => {
    // Covers: FR-STORE-SELECTBACKEND, FR-STORE-CONNECT, AT-STORE-SELECT (PR-STORE-PGVECTOR)
    const config = resolveConfig({ vectorStoreBackend: "pgvector", pgConnectionString: CONN });
    const store = await createStore(config, meta);
    expect(store).toBeInstanceOf(PgVectorStore);
    await (store as PgVectorStore).close();
  });
}, 30000);
