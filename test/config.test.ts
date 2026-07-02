/**
 * Unit tests for vector-store backend selection in the configuration layer
 * (COMP-CONFIG). They pin the documented default backend, the accepted
 * alternative, and the reported errors for invalid values. Test names are plain
 * behaviour; the requirement/design ids they verify live in the docstrings.
 */
import { describe, it, expect } from "vitest";

import {
  ConfigError,
  DEFAULT_CONFIG,
  resolveConfig,
  validateConfig,
} from "../src/config.js";

const names = ["deterministic"];

describe("Vector-store backend configuration", () => {
  it("defaults the vector-store backend to the in-memory store", () => {
    // Covers TEST-CONFIG-DEFAULTS, AT-CONFIG-DEFAULTS, FR-CONFIG-DEFAULTS,
    //   FR-STORE-SELECTBACKEND (PR-CONFIG-STOREKEYS).
    const config = resolveConfig({ corpusPath: "/custom" });
    expect(config.vectorStoreBackend).toBe("memory");
    expect(config.corpusPath).toBe("/custom");
    expect(DEFAULT_CONFIG.vectorStoreBackend).toBe("memory");
  });

  it("keeps a supplied backend name when one is provided", () => {
    // Covers FR-CONFIG-DEFAULTS, FR-STORE-SELECTBACKEND (PR-CONFIG-STOREKEYS).
    const config = resolveConfig({ vectorStoreBackend: "pgvector", pgConnectionString: "postgres://x" });
    expect(config.vectorStoreBackend).toBe("pgvector");
    expect(config.pgConnectionString).toBe("postgres://x");
  });

  it("accepts the pgvector backend as a valid selection", () => {
    // Covers FR-STORE-SELECTBACKEND, TEST-CONFIG-DEFAULTS (PR-CONFIG-STOREKEYS).
    expect(() =>
      validateConfig(resolveConfig({ vectorStoreBackend: "pgvector" }), names),
    ).not.toThrow();
  });

  it("rejects an unknown vector-store backend with a configuration error", () => {
    // Covers NFR-REL-CONFIGERROR, FR-STORE-SELECTBACKEND, UC-CONFIG-INVALID,
    //   TEST-CONFIG-DEFAULTS (PR-CONFIG-STOREKEYS).
    expect(() =>
      validateConfig(resolveConfig({ vectorStoreBackend: "redis" }), names),
    ).toThrow(ConfigError);
  });

  it("rejects an unknown embedder name with a configuration error", () => {
    // Covers AT-CONFIG-UNKNOWNEMBEDDER, NFR-REL-CONFIGERROR, UC-CONFIG-INVALID
    //   (PR-CONFIG-STOREKEYS).
    expect(() =>
      validateConfig(resolveConfig({ embedderName: "nope" }), names),
    ).toThrow(ConfigError);
  });

  it("rejects an empty pgvector connection string when one is supplied", () => {
    // Covers NFR-REL-CONFIGERROR, FR-STORE-SELECTBACKEND (PR-CONFIG-STOREKEYS).
    expect(() =>
      validateConfig(
        resolveConfig({ vectorStoreBackend: "pgvector", pgConnectionString: "   " }),
        names,
      ),
    ).toThrow(ConfigError);
  });
});
