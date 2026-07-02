/**
 * Async vector-store seam (IFACE-VECTORSTORE, DEC-STOREASYNC) and its in-memory
 * implementation (COMP-STORE). The async signatures let a persistent backend
 * such as pgvector (COMP-PGVECTORSTORE) implement the same interface later
 * without changing the pipeline. Cosine-similarity search ranks chunks
 * (FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE); an empty store or a
 * zero-magnitude query yields [] (FR-RETR-EMPTYSTORE, FR-RETR-ZEROVECTOR).
 */

export interface StoredChunk {
  id: string;
  docId: string;
  start: number;
  text: string;
  vector: number[];
}

export interface SearchHit {
  id: string;
  docId: string;
  start: number;
  text: string;
  /** Cosine similarity between the query and this chunk (FR-RETR-SOURCEANDSCORE). */
  score: number;
}

/** Forward-compatible alias for SearchHit used by newer design interfaces. */
export type Hit = SearchHit;

/** Embedder identity and vector width recorded when a store is initialized. */
export interface StoreMeta {
  embedderName: string;
  dimensions: number;
}

/**
 * A vector store the pipeline talks to through an async seam (IFACE-VECTORSTORE).
 * `init` records the embedder/dimension for a store instance, `replaceCorpus`
 * swaps the full set transactionally, `upsert` adds or updates by id, and
 * `query` ranks stored chunks against a query vector.
 */
export interface VectorStore {
  init(meta: StoreMeta): Promise<void>;
  replaceCorpus(records: StoredChunk[]): Promise<void>;
  upsert(records: StoredChunk[]): Promise<void>;
  query(vector: number[], topK: number, minScore: number): Promise<SearchHit[]>;
}

/** Cosine similarity of two vectors; returns 0 if either has zero magnitude. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** In-memory vector store; holds embedded chunks and ranks them by cosine (COMP-STORE). */
export class InMemoryVectorStore implements VectorStore {
  private items: StoredChunk[] = [];
  private meta: StoreMeta | undefined;

  /** Record the embedder/dimension and start from an empty set (IFACE-VECTORSTORE). */
  async init(meta: StoreMeta): Promise<void> {
    this.meta = meta;
    this.items = [];
  }

  /** Replace the full set of stored chunks in one transactional swap. */
  async replaceCorpus(records: StoredChunk[]): Promise<void> {
    this.items = records.slice();
  }

  /** Insert new chunks or update existing ones, matching on chunk id. */
  async upsert(records: StoredChunk[]): Promise<void> {
    for (const record of records) {
      const index = this.items.findIndex((item) => item.id === record.id);
      if (index === -1) this.items.push(record);
      else this.items[index] = record;
    }
  }

  /**
   * Return at most `topK` chunks scoring at or above `minScore`, ordered by
   * descending similarity (FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE).
   * An empty store or a zero-magnitude query yields [] (FR-RETR-EMPTYSTORE,
   * FR-RETR-ZEROVECTOR). Ties break by chunk id for determinism.
   */
  async query(vector: number[], topK: number, minScore: number): Promise<SearchHit[]> {
    if (this.items.length === 0) return []; // FR-RETR-EMPTYSTORE

    // A zero-magnitude query vector (e.g. a token-less, punctuation-only, or
    // non-ASCII query) is similar to nothing; return no results rather than an
    // arbitrary top-k at score 0 (FR-RETR-ZEROVECTOR, NFR-REL-EMPTYNOERROR).
    let queryNorm = 0;
    for (const value of vector) queryNorm += value * value;
    if (queryNorm === 0) return [];

    const hits: SearchHit[] = [];
    for (const item of this.items) {
      const score = cosineSimilarity(vector, item.vector); // FR-RETR-COSINESCORE
      if (score < minScore) continue; // FR-RETR-MINSCORE
      hits.push({
        id: item.id,
        docId: item.docId, // FR-RETR-SOURCEANDSCORE
        start: item.start,
        text: item.text,
        score, // FR-RETR-SOURCEANDSCORE
      });
    }

    // Ties break by chunk id for determinism. Compare by Unicode code point
    // (not localeCompare) so the ordering is stable across locales and matches
    // the pgvector store's `id COLLATE "C"` tie-break exactly (NFR-STORE-PARITY).
    hits.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return hits.slice(0, topK); // FR-RETR-TOPK
  }
}
