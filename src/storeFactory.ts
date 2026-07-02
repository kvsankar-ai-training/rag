/**
 * Shell store factory (COMP-STOREFACTORY, IFACE-STOREFACTORY, DEC-STOREINJECT).
 *
 * Selects and constructs a vector store from configuration, calling the store's
 * `init` so the backend records the active embedder and dimension, and surfaces
 * a descriptive error when a requested backend cannot be constructed rather than
 * silently falling back to the in-memory store (FR-STORE-SELECTBACKEND,
 * FR-STORE-CONNECT).
 */
import { RagConfig } from "./config.js";
import { InMemoryVectorStore, StoreMeta, VectorStore } from "./vectorStore.js";

/** Raised when a requested vector-store backend cannot be constructed or connected. */
export class StoreBackendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreBackendError";
  }
}

/**
 * Build the vector store named by `config.vectorStoreBackend`, initializing it
 * with `meta`. Defaults to the in-memory store; the pgvector backend is wired by
 * PR-STORE-PGVECTOR and until then surfaces a clear not-yet-connected error.
 */
export async function createStore(config: RagConfig, meta: StoreMeta): Promise<VectorStore> {
  const backend = config.vectorStoreBackend;

  if (backend === "memory") {
    const store = new InMemoryVectorStore();
    await store.init(meta);
    return store;
  }

  if (backend === "pgvector") {
    const connectionString = config.pgConnectionString;
    if (!connectionString || connectionString.trim() === "") {
      throw new StoreBackendError(
        'pgvector backend requires a non-empty "pgConnectionString"',
      );
    }
    // Load the pgvector store lazily so the default in-memory path never pulls
    // in the `pg` driver (keeps the offline default clean, DEC-STOREINJECT).
    const { PgVectorStore } = await import("./pgVectorStore.js");
    const store = new PgVectorStore(connectionString);
    try {
      await store.init(meta);
    } catch (error) {
      await store.close().catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      throw new StoreBackendError(`pgvector backend could not be initialized: ${message}`);
    }
    return store;
  }

  throw new StoreBackendError(`unknown vector store backend: ${backend}`);
}
