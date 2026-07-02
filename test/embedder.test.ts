/**
 * Unit tests for the pure core embedder and its registry (COMP-EMBEDDER,
 * DEC-REGISTRY). They pin the offline guarantee that the core registry seed
 * holds only the deterministic embedder, plus determinism, unit-norm output,
 * and name-based selection. Test names describe behaviour; the requirement and
 * design ids they verify live in the docstrings.
 */
import { describe, it, expect } from "vitest";

import { ConfigError } from "../src/config.js";
import {
  DeterministicEmbedder,
  EmbedderRegistry,
  defaultRegistry,
  normalize,
} from "../src/embedder.js";

describe("Deterministic embedder", () => {
  it("produces the identical vector for identical text across runs", () => {
    // Covers TEST-EMBEDDER-DETERMINISM, AT-EMBED-DETERMINISTIC,
    //   FR-EMBED-DETERMINISTIC, NFR-DET-REPEATABLE (PR-EMBED-REGISTRYPURITY).
    const a = new DeterministicEmbedder().embed("cats and embeddings");
    const b = new DeterministicEmbedder().embed("cats and embeddings");
    expect(a).toEqual(b);
  });

  it("embeds to a fixed-length unit-norm vector", () => {
    // Covers TEST-EMBEDDER-DETERMINISM, AT-EMBED-UNITVECTOR, FR-EMBED-UNITNORM,
    //   FR-EMBED-VECTORIZE (PR-EMBED-REGISTRYPURITY).
    const vector = new DeterministicEmbedder(256).embed("retrieval augmented generation");
    expect(vector.length).toBe(256);
    const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0));
    expect(Math.abs(norm - 1)).toBeLessThan(1e-9);
  });

  it("leaves a zero vector unchanged when normalized", () => {
    // Covers FR-EMBED-UNITNORM (PR-EMBED-REGISTRYPURITY). A token-less text has
    // no non-zero components, so normalization must not divide by zero.
    expect(normalize([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe("Core embedder registry", () => {
  it("seeds only the deterministic embedder, keeping the core offline", () => {
    // Covers DEC-REGISTRY, NFR-PORT-OFFLINE, TEST-EMBEDDER-DETERMINISM
    //   (PR-EMBED-REGISTRYPURITY). The OpenAI transport is registered by the
    //   shell, never by the core seed.
    const registry = defaultRegistry();
    expect(registry.names()).toEqual(["deterministic"]);
    expect(registry.has("openai-3-small")).toBe(false);
  });

  it("returns the embedder selected by name", () => {
    // Covers TEST-EMBEDDER-DETERMINISM, AT-EMBED-SELECTBYNAME,
    //   FR-EMBED-SELECTBYNAME (PR-EMBED-REGISTRYPURITY).
    const recording = { name: "recording", dimensions: 4, embed: () => [1, 0, 0, 0] };
    const registry = new EmbedderRegistry()
      .register(new DeterministicEmbedder())
      .register(recording);
    expect(registry.get("recording")).toBe(recording);
    expect(registry.get("deterministic").name).toBe("deterministic");
  });

  it("throws a configuration error for an unknown embedder name", () => {
    // Covers FR-EMBED-SELECTBYNAME, NFR-REL-CONFIGERROR (PR-EMBED-REGISTRYPURITY).
    expect(() => defaultRegistry().get("nope")).toThrow(ConfigError);
  });
});
