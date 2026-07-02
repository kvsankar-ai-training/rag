/**
 * Documentation feature check (COMP-EXTENSION, COMP-PDF, COMP-PGVECTORSTORE).
 * Verifies the README and the teaching HTML give a learner the exact commands to
 * build the index and run the tests, and explain the three v3.0 features — the
 * agent `rag_search` tool, offline PDF-to-Markdown conversion, and the optional
 * pgvector backend — with commands that resolve to real npm scripts.
 * Covers: TEST-DOC-FEATURES, AT-DOC-COMMANDS, AT-DOC-NEWFEATURES,
 * NFR-DOC-RUNINSTRUCTIONS, NFR-DOC-NEWFEATURES (PR-DOCS-FEATURES).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const readme = readFileSync(resolve(root, "README.md"), "utf8");
const html = readFileSync(resolve(root, "docs", "rag-teaching.html"), "utf8");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  scripts: Record<string, string>;
};

/** Extract `npm run <name>` script names referenced in a document. */
function npmScriptsReferenced(text: string): string[] {
  const names = new Set<string>();
  const re = /npm run ([a-z][a-z0-9:-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) names.add(match[1]);
  return [...names];
}

describe("documentation feature coverage", () => {
  it("states the exact commands to build the index and run the test suite", () => {
    // Covers: AT-DOC-COMMANDS, NFR-DOC-RUNINSTRUCTIONS
    expect(readme).toMatch(/npm run index/);
    expect(readme).toMatch(/npm (run )?test\b/);
  });

  it("only references npm commands that resolve to real package scripts", () => {
    // Covers: AT-DOC-COMMANDS (documented commands must be runnable)
    for (const name of npmScriptsReferenced(readme)) {
      expect(pkg.scripts, `README references "npm run ${name}"`).toHaveProperty(name);
    }
  });

  it("explains how to invoke the agent search tool instead of auto-injection", () => {
    // Covers: AT-DOC-NEWFEATURES, TEST-DOC-FEATURES (COMP-EXTENSION)
    expect(readme).toMatch(/rag_search/);
    // The retired auto-injection event must no longer be presented as the flow.
    expect(readme).not.toMatch(/before_agent_start/);
  });

  it("documents PDF-to-Markdown conversion with a runnable command", () => {
    // Covers: AT-DOC-NEWFEATURES, TEST-DOC-FEATURES (COMP-PDF)
    expect(readme).toMatch(/convert-pdf/);
    expect(pkg.scripts).toHaveProperty("convert-pdf");
  });

  it("documents enabling the optional pgvector backend and its re-index caveat", () => {
    // Covers: AT-DOC-NEWFEATURES, TEST-DOC-FEATURES (COMP-PGVECTORSTORE)
    expect(readme).toMatch(/pgvector/i);
    expect(readme).toMatch(/docker compose up/);
    expect(readme).toMatch(/re-?index/i);
  });

  it("keeps the teaching HTML aligned with the tool-invocation flow", () => {
    // Covers: TEST-DOC-FEATURES (COMP-EXTENSION, COMP-PDF, COMP-PGVECTORSTORE)
    expect(html).toMatch(/rag_search/);
    expect(html).toMatch(/pgvector/i);
    expect(html).not.toMatch(/before_agent_start/);
  });
});
