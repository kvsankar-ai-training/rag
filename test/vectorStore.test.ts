/**
 * Unit tests for the async in-memory vector store (IFACE-VECTORSTORE).
 *
 * These exercise the async seam directly: init, replaceCorpus, upsert, and
 * query, plus ranking, top-k, min-score, and the zero-vector / empty-store
 * safe outcomes. Names are plain behaviour; covered IDs live in the docstrings.
 */
import { describe, it, expect } from "vitest";

import {
  InMemoryVectorStore,
  StoredChunk,
} from "../src/vectorStore.js";

const meta = { embedderName: "deterministic", dimensions: 2 };

function record(id: string, vector: number[]): StoredChunk {
  return { id, docId: `${id}.md`, start: 0, text: `text-${id}`, vector };
}

async function storeWith(records: StoredChunk[]): Promise<InMemoryVectorStore> {
  const store = new InMemoryVectorStore();
  await store.init(meta);
  await store.replaceCorpus(records);
  return store;
}

describe("InMemoryVectorStore", () => {
  it("returns an empty result when the store holds no vectors", async () => {
    // Covers AT-RETR-EMPTYSTORE, FR-RETR-EMPTYSTORE, TEST-STORE-RANKING
    //   (PR-STORE-ASYNCSEAM). Verifies: query resolves to [].
    const store = new InMemoryVectorStore();
    await store.init(meta);
    expect(await store.query([1, 0], 3, 0)).toEqual([]);
  });

  it("ranks matching chunks by descending cosine similarity", async () => {
    // Covers AT-RETR-RANKED, FR-RETR-COSINESCORE, TEST-STORE-RANKING
    //   (PR-STORE-ASYNCSEAM). Verifies: returned Hit order and scores.
    const store = await storeWith([
      record("a", [1, 0]),
      record("b", [0.7071, 0.7071]),
      record("c", [0, 1]),
    ]);
    const hits = await store.query([1, 0], 3, -1);
    expect(hits.map((h) => h.id)).toEqual(["a", "b", "c"]);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    expect(hits[1].score).toBeGreaterThan(hits[2].score);
  });

  it("returns at most topK hits", async () => {
    // Covers AT-RETR-RANKED (top-k slice), FR-RETR-TOPK (PR-STORE-ASYNCSEAM).
    // Verifies: length of the returned Hit array.
    const store = await storeWith([
      record("a", [1, 0]),
      record("b", [0.9, 0.1]),
      record("c", [0.8, 0.2]),
    ]);
    const hits = await store.query([1, 0], 2, -1);
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.id)).toEqual(["a", "b"]);
  });

  it("omits chunks scoring below the minimum score", async () => {
    // Covers AT-RETR-MINSCORE, FR-RETR-MINSCORE (PR-STORE-ASYNCSEAM).
    // Verifies: filtered Hit array excludes the orthogonal vector.
    const store = await storeWith([record("a", [1, 0]), record("c", [0, 1])]);
    const hits = await store.query([1, 0], 5, 0.5);
    expect(hits.map((h) => h.id)).toEqual(["a"]);
  });

  it("returns an empty result for a zero-magnitude query vector", async () => {
    // Covers AT-RETR-ZEROVECTOR, FR-RETR-ZEROVECTOR (PR-STORE-ASYNCSEAM).
    // Verifies: query resolves to [] rather than an arbitrary top-k.
    const store = await storeWith([record("a", [1, 0])]);
    expect(await store.query([0, 0], 5, -1)).toEqual([]);
  });

  it("includes the source id and a numeric score on every hit", async () => {
    // Covers AT-RETR-SOURCEANDSCORE, FR-RETR-SOURCEANDSCORE
    //   (PR-STORE-ASYNCSEAM). Verifies: Hit.docId and Hit.score fields.
    const store = await storeWith([record("a", [1, 0])]);
    const [hit] = await store.query([1, 0], 3, -1);
    expect(hit.docId).toBe("a.md");
    expect(typeof hit.score).toBe("number");
  });

  it("replaceCorpus replaces the full set so stale chunks do not linger", async () => {
    // Covers FR-INDEX-STORECHUNK, TEST-STORE-RANKING (PR-STORE-ASYNCSEAM).
    // Verifies: after a second replaceCorpus only the new records are queryable.
    const store = await storeWith([record("a", [1, 0]), record("b", [0, 1])]);
    await store.replaceCorpus([record("c", [1, 0])]);
    const hits = await store.query([1, 0], 5, -1);
    expect(hits.map((h) => h.id)).toEqual(["c"]);
  });

  it("upsert inserts new records and updates existing ones by id", async () => {
    // Supplemental unit test for the async upsert path (PR-STORE-ASYNCSEAM,
    // COMP-STORE). Verifies: an id present twice keeps the latest vector/text.
    const store = new InMemoryVectorStore();
    await store.init(meta);
    await store.upsert([record("a", [0, 1])]);
    await store.upsert([{ ...record("a", [1, 0]), text: "updated" }]);
    const [hit] = await store.query([1, 0], 5, -1);
    expect(hit.text).toBe("updated");
    expect(hit.score).toBeGreaterThan(0.9);
  });
});
