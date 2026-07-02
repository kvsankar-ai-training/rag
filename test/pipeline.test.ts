/**
 * Component tests for the indexing/retrieval pipeline over the async store seam
 * (COMP-PIPELINE, COMP-STORE). They confirm buildIndex stores one queryable
 * vector per chunk, retrieve awaits the async query, and a rebuild replaces the
 * corpus rather than accumulating stale chunks. Covered IDs are in docstrings.
 */
import { describe, it, expect } from "vitest";

import { resolveConfig } from "../src/config.js";
import { defaultRegistry } from "../src/embedder.js";
import { buildIndex, retrieve } from "../src/pipeline.js";
import { makeCorpus } from "./helpers.js";

const reg = () => defaultRegistry();
const cfg = (over = {}) => resolveConfig(over);

describe("Pipeline over the async store", () => {
  it("stores one queryable entry per chunk and reports the counts", async () => {
    // Covers AT-INDEX-COUNTS, TEST-PIPELINE-BUILD, FR-INDEX-BUILDONEPASS,
    //   FR-INDEX-REPORTCOUNTS, FR-INDEX-STORECHUNK (PR-STORE-ASYNCSEAM).
    // Oracle: query with minScore=-1 returns every stored vector.
    const dir = await makeCorpus({ "a.md": "one", "b.md": "two", "c.md": "three" });
    const result = await buildIndex(cfg({ corpusPath: dir }), reg());
    expect(result.stats.documents).toBe(3);
    const probe = await reg().get("deterministic").embed("one");
    const hits = await result.store.query(probe, 1000, -1);
    expect(hits.length).toBe(result.stats.chunks);
  });

  it("retrieve awaits the async store and returns ranked hits", async () => {
    // Covers TEST-PIPELINE-BUILD, FR-RETR-EMBEDQUERY, FR-RETR-COSINESCORE
    //   (PR-STORE-ASYNCSEAM). Verifies the awaited retrieve path end-to-end.
    const dir = await makeCorpus({
      "cats.md": "Cats are wonderful pets. A cat loves to purr, meow, and nap in the sun.",
      "finance.md": "Banks manage money and loans. Interest rates affect mortgages.",
    });
    const config = cfg({ corpusPath: dir });
    const result = await buildIndex(config, reg());
    const hits = await retrieve(result.store, config, reg().get("deterministic"), "tell me about cats");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].docId).toBe("cats.md");
  });

  it("a rebuild replaces the corpus instead of accumulating stale chunks", async () => {
    // Covers FR-INDEX-BUILDONEPASS, FR-INDEX-STORECHUNK (PR-STORE-ASYNCSEAM).
    // Verifies buildIndex uses the transactional replaceCorpus path.
    const config = cfg({ corpusPath: await makeCorpus({ "a.md": "alpha beta gamma" }) });
    const first = await buildIndex(config, reg());
    const rebuilt = await buildIndex(
      cfg({ corpusPath: await makeCorpus({ "z.md": "zeta eta theta" }) }),
      reg(),
    );
    const probe = await reg().get("deterministic").embed("alpha");
    const staleHits = await rebuilt.store.query(probe, 1000, -1);
    expect(staleHits.every((h) => h.docId === "z.md")).toBe(true);
    expect(first.stats.chunks).toBeGreaterThan(0);
  });
});
