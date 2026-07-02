/**
 * Embedder interface, a default offline deterministic embedder, and a registry
 * so the active embedder can be selected by name (FR-10..FR-13, NFR-2). This
 * module is pure LAYER-CORE: its registry seed holds only the deterministic
 * embedder, and shell entry points register network-backed adapters such as
 * OpenAI into it, so the core never imports any transport (C-CORE-PURE,
 * DEC-REGISTRY).
 */
import { ConfigError } from "./config.js";

/** Converts a text string into a fixed-length numeric vector (FR-10). */
export interface Embedder {
  readonly name: string;
  readonly dimensions: number;
  /**
   * Embed one text into a vector. May be synchronous (the default offline
   * embedder) or asynchronous (a network-backed provider such as OpenAI).
   */
  embed(text: string): number[] | Promise<number[]>;
  /**
   * Optional batch embedding. When present, the pipeline uses it to embed a
   * whole corpus efficiently (e.g. one API round-trip per batch).
   */
  embedMany?(texts: string[]): Promise<number[][]>;
}

/** FNV-1a hash, used to map a token to a vector dimension. Deterministic (NFR-2). */
function fnv1a(token: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/** Scale a vector to unit length under the Euclidean norm (FR-12). Zero vector stays zero. */
export function normalize(vector: number[]): number[] {
  let sumSquares = 0;
  for (const value of vector) sumSquares += value * value;
  const norm = Math.sqrt(sumSquares);
  if (norm === 0) return vector;
  return vector.map((value) => value / norm);
}

/**
 * Default embedder: hashes each token into one of `dimensions` buckets and
 * counts term frequencies, then normalizes to unit length. Purely local and
 * deterministic — identical input always yields the identical vector (FR-11, NFR-2).
 */
export class DeterministicEmbedder implements Embedder {
  readonly name = "deterministic";
  constructor(readonly dimensions: number = 256) {}

  embed(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    for (const token of tokenize(text)) {
      vector[fnv1a(token) % this.dimensions] += 1;
    }
    return normalize(vector);
  }
}

/** A registry of embedders selectable by name (FR-13). */
export class EmbedderRegistry {
  private readonly embedders = new Map<string, Embedder>();

  register(embedder: Embedder): this {
    this.embedders.set(embedder.name, embedder);
    return this;
  }

  has(name: string): boolean {
    return this.embedders.has(name);
  }

  names(): string[] {
    return [...this.embedders.keys()];
  }

  /** Look up an embedder by name; throws ConfigError if unknown (NFR-8). */
  get(name: string): Embedder {
    const embedder = this.embedders.get(name);
    if (!embedder) {
      throw new ConfigError(
        `unknown embedder "${name}"; registered: ${this.names().join(", ")}`,
      );
    }
    return embedder;
  }
}

/**
 * Core registry seeded with the offline deterministic embedder only. Shell
 * composition (src/registry.ts) registers the OpenAI embedder on top of this so
 * LAYER-CORE stays free of any network transport (DEC-REGISTRY, C-CORE-PURE).
 */
export function defaultRegistry(): EmbedderRegistry {
  return new EmbedderRegistry().register(new DeterministicEmbedder());
}
