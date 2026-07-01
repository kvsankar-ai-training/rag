/**
 * In-memory vector store with cosine-similarity search (FR-14, FR-18..FR-22).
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
  /** Cosine similarity between the query and this chunk (FR-22). */
  score: number;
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

/** Holds embedded chunks and ranks them against a query vector. */
export class VectorStore {
  private readonly items: StoredChunk[] = [];

  add(chunk: StoredChunk): void {
    this.items.push(chunk);
  }

  get size(): number {
    return this.items.length;
  }

  /**
   * Return at most `topK` chunks scoring at or above `minScore`, ordered by
   * descending similarity (FR-RETR-COSINESCORE, FR-RETR-TOPK, FR-RETR-MINSCORE). An empty store
   * or a zero-magnitude query yields [] (FR-RETR-EMPTYSTORE, FR-RETR-ZEROVECTOR). Ties break by
   * chunk id for determinism.
   */
  search(queryVector: number[], topK: number, minScore: number): SearchHit[] {
    if (this.items.length === 0) return []; // FR-RETR-EMPTYSTORE

    // A zero-magnitude query vector (e.g. a token-less, punctuation-only, or
    // non-ASCII query) is similar to nothing; return no results rather than an
    // arbitrary top-k at score 0 (FR-RETR-ZEROVECTOR, NFR-REL-EMPTYNOERROR).
    let queryNorm = 0;
    for (const value of queryVector) queryNorm += value * value;
    if (queryNorm === 0) return [];

    const hits: SearchHit[] = [];
    for (const item of this.items) {
      const score = cosineSimilarity(queryVector, item.vector); // FR-RETR-COSINESCORE
      if (score < minScore) continue; // FR-RETR-MINSCORE
      hits.push({
        id: item.id,
        docId: item.docId, // FR-RETR-SOURCEANDSCORE
        start: item.start,
        text: item.text,
        score, // FR-RETR-SOURCEANDSCORE
      });
    }

    hits.sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));
    return hits.slice(0, topK); // FR-RETR-TOPK
  }
}
