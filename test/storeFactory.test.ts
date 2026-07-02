/**
 * Vector-store selection via the shell factory (COMP-STOREFACTORY,
 * IFACE-STOREFACTORY). The factory returns the in-memory store by default and
 * surfaces a descriptive error for a backend it cannot construct.
 */
import { describe, it, expect } from "vitest";
import { createStore, StoreBackendError } from "../src/storeFactory.js";
import { InMemoryVectorStore, StoreMeta } from "../src/vectorStore.js";
import { resolveConfig } from "../src/config.js";

const meta: StoreMeta = { embedderName: "deterministic", dimensions: 256 };

describe("store factory", () => {
  it("returns an initialized in-memory store for the default memory backend", async () => {
    // Covers: FR-STORE-SELECTBACKEND, UC-STORE-SELECT, AT-STORE-SELECT, TEST-STOREFACTORY-SELECT (PR-STORE-FACTORY)
    const config = resolveConfig({ vectorStoreBackend: "memory" });
    const store = await createStore(config, meta);
    expect(store).toBeInstanceOf(InMemoryVectorStore);
    // init already applied by the factory: the fresh store queries to [].
    expect(await store.query([1, 0, 0], 3, 0)).toEqual([]);
  });

  it("surfaces a descriptive error when the pgvector backend cannot be constructed", async () => {
    // Covers: FR-STORE-CONNECT, AT-STORE-CONNECTERROR (PR-STORE-FACTORY)
    const config = resolveConfig({
      vectorStoreBackend: "pgvector",
      pgConnectionString: "postgres://localhost:1/none",
    });
    await expect(createStore(config, meta)).rejects.toThrow(StoreBackendError);
    await expect(createStore(config, meta)).rejects.toThrow(/pgvector/i);
  });

  it("rejects an unrecognized backend rather than silently falling back", async () => {
    // Covers: FR-STORE-SELECTBACKEND (PR-STORE-FACTORY)
    const config = { ...resolveConfig(), vectorStoreBackend: "sqlite" };
    await expect(createStore(config, meta)).rejects.toThrow(StoreBackendError);
  });
});
