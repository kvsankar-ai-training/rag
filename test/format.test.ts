/**
 * Unit tests for the formatting layer (COMP-FORMAT): the tool hit renderer that
 * returns both the model-facing text and the structured hit array, and the
 * statistics renderer. Test names describe behaviour; the requirement and
 * design ids they verify live in the docstrings.
 */
import { describe, it, expect } from "vitest";

import { renderHits, formatStats } from "../src/format.js";
import type { Hit } from "../src/vectorStore.js";
import type { IndexResult } from "../src/pipeline.js";
import { resolveConfig } from "../src/config.js";

const hits: Hit[] = [
  { id: "cats.md#0", docId: "cats.md", start: 0, text: "cats purr", score: 0.9123 },
  { id: "cats.md#1", docId: "cats.md", start: 40, text: "cats nap", score: 0.5001 },
];

describe("Tool hit rendering", () => {
  it("returns model-facing text carrying each source and score", () => {
    // Covers TEST-FORMAT-RENDER, FR-AGENT-TOOLHITS (PR-FORMAT-TOOLHITS).
    const rendered = renderHits("tell me about cats", hits);
    expect(rendered.content).toContain("cats.md");
    expect(rendered.content).toContain("0.9123");
    expect(rendered.content).toContain("cats purr");
  });

  it("returns the raw structured hits alongside the text for tool details", () => {
    // Covers TEST-FORMAT-RENDER, FR-AGENT-TOOLHITS (PR-FORMAT-TOOLHITS).
    const rendered = renderHits("cats", hits);
    expect(rendered.hits).toEqual(hits);
    expect(rendered.hits[0].docId).toBe("cats.md");
    expect(typeof rendered.hits[0].score).toBe("number");
  });

  it("renders an explicit no-results message and empty details for no hits", () => {
    // Covers TEST-FORMAT-RENDER, FR-AGENT-TOOLEMPTY (PR-FORMAT-TOOLHITS).
    const rendered = renderHits("nothing matches", []);
    expect(rendered.content.toLowerCase()).toContain("no chunks");
    expect(rendered.hits).toEqual([]);
  });
});

describe("Index statistics rendering", () => {
  it("reports document and chunk counts and the active configuration", () => {
    // Covers TEST-FORMAT-RENDER, AT-INSPECT-STATS, FR-INSPECT-STATS
    //   (PR-FORMAT-TOOLHITS).
    const result: IndexResult = {
      store: undefined as never,
      stats: { documents: 3, chunks: 7 },
      skipped: [],
      warnings: [],
      errors: [],
    };
    const config = resolveConfig({ corpusPath: "/corpus", embedderName: "deterministic" });
    const text = formatStats(result, config);
    expect(text).toContain("documents indexed : 3");
    expect(text).toContain("chunks indexed    : 7");
    expect(text).toContain("corpusPath   : /corpus");
    expect(text).toContain("embedderName : deterministic");
  });
});
