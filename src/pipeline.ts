/**
 * The indexing and retrieval pipeline that wires the stages together
 * (FR-14..FR-22). Every stage is callable without a running Pi session (NFR-4).
 */
import { chunkText } from "./chunker.js";
import { RagConfig, validateConfig } from "./config.js";
import { Embedder, EmbedderRegistry } from "./embedder.js";
import { EmbeddingCache, contentKey } from "./embeddingCache.js";
import { CorpusNotFoundError, loadCorpus } from "./loader.js";
import { InMemoryVectorStore, SearchHit, StoredChunk, VectorStore } from "./vectorStore.js";

export interface IndexStats {
  documents: number;
  chunks: number;
}

export interface IndexResult {
  store: VectorStore;
  stats: IndexStats;
  skipped: string[];
  warnings: string[];
  /** Reported, non-crashing errors such as a missing corpus (FR-4). */
  errors: string[];
}

/**
 * Build the index by loading, chunking, and embedding the corpus in one
 * operation (FR-15). Configuration is validated first; invalid values throw
 * ConfigError (FR-9, NFR-8). A missing corpus is reported, not thrown (FR-4).
 * An already-initialized store may be injected (IFACE-STOREFACTORY,
 * DEC-STOREINJECT); otherwise a fresh in-memory store is created and initialized.
 */
export async function buildIndex(
  config: RagConfig,
  registry: EmbedderRegistry,
  injectedStore?: VectorStore,
): Promise<IndexResult> {
  validateConfig(config, registry.names()); // FR-9, NFR-8 (throws ConfigError)
  const embedder = registry.get(config.embedderName);
  let store = injectedStore;
  if (!store) {
    const created = new InMemoryVectorStore();
    await created.init({ embedderName: embedder.name, dimensions: embedder.dimensions });
    store = created;
  }

  let load;
  try {
    load = await loadCorpus(config.corpusPath);
  } catch (error) {
    if (error instanceof CorpusNotFoundError) {
      return {
        store, // empty (FR-4)
        stats: { documents: 0, chunks: 0 },
        skipped: [],
        warnings: [],
        errors: [error.message], // FR-4: reported, index left empty
      };
    }
    throw error;
  }

  let chunkCount = 0;
  const pending: { docId: string; start: number; text: string }[] = [];
  for (const doc of load.documents) {
    const chunks = chunkText(doc.id, doc.text, config.chunkSize, config.chunkOverlap);
    for (const chunk of chunks) pending.push(chunk);
    chunkCount += chunks.length;
  }

  const vectors = await embedChunks(embedder, config, pending); // FR-14, FR-32..FR-36
  const records: StoredChunk[] = pending.map((chunk, i) => ({
    id: `${chunk.docId}#${chunk.start}`,
    docId: chunk.docId,
    start: chunk.start,
    text: chunk.text,
    vector: vectors[i],
  }));
  await store.replaceCorpus(records); // FR-INDEX-STORECHUNK, FR-INDEX-BUILDONEPASS

  return {
    store,
    stats: { documents: load.documents.length, chunks: chunkCount }, // FR-16
    skipped: load.skipped,
    warnings: load.warnings, // FR-5
    errors: [],
  };
}

/**
 * Produce a vector for every chunk. When an embedding cache path is configured
 * (FR-32), reuse cached vectors (FR-35), embed only the cache misses (FR-34),
 * and persist newly computed vectors (FR-36). Without a cache path, embed all
 * chunks directly (the offline default behavior).
 */
async function embedChunks(
  embedder: Embedder,
  config: RagConfig,
  chunks: { text: string }[],
): Promise<number[][]> {
  if (!config.embeddingCachePath) {
    return embedAll(embedder, chunks.map((c) => c.text));
  }

  const cache = EmbeddingCache.load(config.embeddingCachePath);
  const keys = chunks.map((c) => contentKey(c.text, embedder.name, embedder.dimensions)); // FR-33
  const missIndexes: number[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (cache.get(keys[i]) === undefined) missIndexes.push(i); // FR-34
  }

  const fresh = await embedAll(
    embedder,
    missIndexes.map((i) => chunks[i].text),
  );
  missIndexes.forEach((chunkIndex, j) => cache.set(keys[chunkIndex], fresh[j])); // FR-36
  cache.save();

  return keys.map((key) => cache.get(key) as number[]); // FR-35
}

/**
 * Embed many texts, using the embedder's batch method when available
 * (e.g. one API round-trip per batch) and falling back to per-text embedding.
 */
async function embedAll(embedder: Embedder, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (embedder.embedMany) return embedder.embedMany(texts);
  const vectors: number[][] = [];
  for (const text of texts) vectors.push(await embedder.embed(text));
  return vectors;
}

/**
 * Embed the query (FR-17) and return the matching chunks (FR-18..FR-22).
 * A query that matches nothing yields [] without error (FR-21, NFR-7).
 */
export async function retrieve(
  store: VectorStore,
  config: RagConfig,
  embedder: Embedder,
  query: string,
): Promise<SearchHit[]> {
  const queryVector = await embedder.embed(query); // FR-17
  return store.query(queryVector, config.topK, config.minScore);
}
