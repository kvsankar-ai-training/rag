/**
 * Shell tests for the OpenAI transport adapter and the shell registry
 * composition (COMP-OPENAI, COMP-LOADENV, DEC-REGISTRY). The adapter is
 * exercised through an injected transport double against a captured
 * embeddings-response fixture, with no live network. Test names describe
 * behaviour; the ids they verify live in the docstrings.
 */
import { describe, it, expect } from "vitest";

import { ConfigError } from "../src/config.js";
import { OpenAIEmbedder } from "../src/openaiEmbedder.js";
import { parseEnv } from "../src/loadEnv.js";
import { shellRegistry } from "../src/registry.js";

/**
 * A captured OpenAI embeddings response for two inputs, returned out of index
 * order so the adapter's ordering logic is genuinely exercised.
 */
const EMBEDDINGS_FIXTURE = {
  object: "list",
  model: "text-embedding-3-small",
  data: [
    { object: "embedding", index: 1, embedding: [0, 5] },
    { object: "embedding", index: 0, embedding: [3, 4] },
  ],
  usage: { prompt_tokens: 4, total_tokens: 4 },
};

function fixtureFetch(): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => EMBEDDINGS_FIXTURE,
  })) as unknown as typeof fetch;
}

describe("OpenAI transport adapter", () => {
  it("embeds through the injected transport and unit-normalizes in input order", async () => {
    // Covers TEST-OPENAI-TRANSPORT, FR-EMBED-VECTORIZE, FR-EMBED-UNITNORM
    //   (PR-EMBED-REGISTRYPURITY). No live network: fetch is injected.
    const embedder = new OpenAIEmbedder({ apiKey: "fake-api-key", fetchImpl: fixtureFetch() });
    const [first, second] = await embedder.embedMany(["a", "b"]);
    expect(first).toEqual([0.6, 0.8]); // index 0 -> [3,4] normalized
    expect(second).toEqual([0, 1]); //  index 1 -> [0,5] normalized
    for (const v of [first, second]) {
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      expect(Math.abs(norm - 1)).toBeLessThan(1e-9);
    }
  });

  it("reports a configuration error when no API key is available", async () => {
    // Covers TEST-OPENAI-TRANSPORT, NFR-REL-CONFIGERROR (PR-EMBED-REGISTRYPURITY).
    const embedder = new OpenAIEmbedder({ apiKey: undefined, fetchImpl: fixtureFetch() });
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      await expect(embedder.embed("hello")).rejects.toThrow(ConfigError);
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });
});

describe("Shell registry and environment", () => {
  it("registers the OpenAI embedder on top of the deterministic core", () => {
    // Covers DEC-REGISTRY, AT-EMBED-SELECTBYNAME, UC-SWAP-CONFIGURE
    //   (PR-EMBED-REGISTRYPURITY). The shell adds the transport the core omits.
    const registry = shellRegistry();
    expect(registry.has("deterministic")).toBe(true);
    expect(registry.has("openai-3-small")).toBe(true);
    expect(registry.get("openai-3-small")).toBeInstanceOf(OpenAIEmbedder);
  });

  it("applies .env values that supply the OpenAI key", () => {
    // Covers TEST-LOADENV-APPLY, FR-EMBED-VECTORIZE (PR-EMBED-REGISTRYPURITY).
    const pairs = parseEnv('# comment\nOPENAI_API_KEY="sk-from-dotenv"\nEMPTY=\n');
    expect(pairs.OPENAI_API_KEY).toBe("sk-from-dotenv");
    expect(pairs.EMPTY).toBe("");
  });
});
