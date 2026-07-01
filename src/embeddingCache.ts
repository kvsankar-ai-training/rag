/**
 * Content-addressed embedding cache (FR-32..FR-36, G-6). Memoizes computed
 * embedding vectors on disk so re-running indexing does not re-embed chunks
 * whose text and embedder are unchanged. This is a computation cache, distinct
 * from the in-memory vector store (C-1, OOS-1): the store is still rebuilt each
 * run; only the embedding step consults the cache.
 *
 * Uses only Node.js built-ins (no network, no third-party packages).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Derive a stable content key for a chunk from its text plus the embedder
 * identity (name and dimension count), so vectors from different embedders
 * never collide (FR-33).
 */
export function contentKey(text: string, embedderName: string, dimensions: number): string {
  return createHash("sha256").update(`${embedderName}|${dimensions}|${text}`).digest("hex");
}

/** A disk-backed map of content key to embedding vector. */
export class EmbeddingCache {
  private readonly entries = new Map<string, number[]>();
  private dirty = false;

  private constructor(readonly file: string) {}

  /** Load the cache from `file`, tolerating an absent or unreadable file. */
  static load(file: string): EmbeddingCache {
    const cache = new EmbeddingCache(file);
    try {
      const parsed = JSON.parse(readFileSync(file, "utf-8")) as Record<string, number[]>;
      for (const [key, vector] of Object.entries(parsed)) {
        if (Array.isArray(vector)) cache.entries.set(key, vector);
      }
    } catch {
      // No usable cache file yet; start empty.
    }
    return cache;
  }

  get(key: string): number[] | undefined {
    return this.entries.get(key);
  }

  set(key: string, vector: number[]): void {
    this.entries.set(key, vector);
    this.dirty = true;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Persist the cache to `file` when it has changed (FR-36). */
  save(): void {
    if (!this.dirty) return;
    mkdirSync(path.dirname(path.resolve(this.file)), { recursive: true });
    const obj: Record<string, number[]> = {};
    for (const [key, vector] of this.entries) obj[key] = vector;
    writeFileSync(this.file, JSON.stringify(obj), "utf-8");
    this.dirty = false;
  }
}
