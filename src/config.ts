/**
 * Configuration for the RAG pipeline (FR-31) and its validation (FR-9, NFR-8).
 */

/** Raised for invalid configuration so callers get a reported error, not a crash (FR-9, NFR-8). */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export interface RagConfig {
  /** Directory containing the corpus documents. */
  corpusPath: string;
  /** Maximum number of characters per chunk. */
  chunkSize: number;
  /** Number of characters shared by consecutive chunks. */
  chunkOverlap: number;
  /** Maximum number of chunks returned per query. */
  topK: number;
  /** Chunks scoring below this cosine value are dropped. */
  minScore: number;
  /** Name of the embedder to use, looked up in the registry. */
  embedderName: string;
  /** Vector store backend to use: the in-memory store or pgvector (FR-STORE-SELECTBACKEND). */
  vectorStoreBackend: string;
  /** Optional PostgreSQL connection string for the pgvector backend. */
  pgConnectionString?: string;
  /** Optional path to a content-addressed embedding cache file (FR-32). */
  embeddingCachePath?: string;
}

/** The vector store backends the pipeline knows how to select (FR-STORE-SELECTBACKEND). */
export const VECTOR_STORE_BACKENDS = ["memory", "pgvector"] as const;

/** Documented defaults (see srs-rag.md, Section 2.1). */
export const DEFAULT_CONFIG: RagConfig = {
  corpusPath: "./corpus",
  chunkSize: 500,
  chunkOverlap: 100,
  topK: 3,
  minScore: 0.0,
  embedderName: "deterministic",
  vectorStoreBackend: "memory",
};

function stripUndefined<T extends object>(partial: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, value] of Object.entries(partial) as [keyof T, unknown][]) {
    if (value !== undefined) out[key] = value as T[keyof T];
  }
  return out;
}

/** Apply documented defaults for any absent value, keeping supplied values (FR-31). */
export function resolveConfig(partial: Partial<RagConfig> = {}): RagConfig {
  return { ...DEFAULT_CONFIG, ...stripUndefined(partial) };
}

/** Validate a config, throwing ConfigError on any invalid value (FR-9, NFR-8). */
export function validateConfig(config: RagConfig, embedderNames: Iterable<string>): void {
  if (!Number.isInteger(config.chunkSize) || config.chunkSize <= 0) {
    throw new ConfigError(`chunkSize must be a positive integer, got ${config.chunkSize}`);
  }
  if (!Number.isInteger(config.chunkOverlap) || config.chunkOverlap < 0) {
    throw new ConfigError(`chunkOverlap must be a non-negative integer, got ${config.chunkOverlap}`);
  }
  if (config.chunkOverlap >= config.chunkSize) {
    throw new ConfigError(
      `chunkOverlap (${config.chunkOverlap}) must be less than chunkSize (${config.chunkSize})`,
    );
  }
  if (!Number.isInteger(config.topK) || config.topK <= 0) {
    throw new ConfigError(`topK must be a positive integer, got ${config.topK}`);
  }
  if (typeof config.minScore !== "number" || Number.isNaN(config.minScore)) {
    throw new ConfigError(`minScore must be a number, got ${config.minScore}`);
  }
  const names = new Set(embedderNames);
  if (!names.has(config.embedderName)) {
    throw new ConfigError(
      `unknown embedder "${config.embedderName}"; registered: ${[...names].join(", ")}`,
    );
  }
  if (!(VECTOR_STORE_BACKENDS as readonly string[]).includes(config.vectorStoreBackend)) {
    throw new ConfigError(
      `unknown vectorStoreBackend "${config.vectorStoreBackend}"; supported: ${VECTOR_STORE_BACKENDS.join(", ")}`,
    );
  }
  if (
    config.pgConnectionString !== undefined &&
    (typeof config.pgConnectionString !== "string" || config.pgConnectionString.trim() === "")
  ) {
    throw new ConfigError(
      `pgConnectionString must be a non-empty string when provided, got ${config.pgConnectionString}`,
    );
  }
  if (
    config.embeddingCachePath !== undefined &&
    (typeof config.embeddingCachePath !== "string" || config.embeddingCachePath.trim() === "")
  ) {
    throw new ConfigError(
      `embeddingCachePath must be a non-empty string when provided, got ${config.embeddingCachePath}`,
    );
  }
}
