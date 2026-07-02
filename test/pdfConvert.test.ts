/**
 * Offline PDF-to-Markdown conversion and the convert-pdf CLI command
 * (COMP-PDF, COMP-CLI). Fixtures under test/fixtures/ are the source of truth
 * for extraction behavior.
 */
import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { convertPdf, convertPdfs } from "../src/pdfConvert.js";

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = path.join(repoRoot, "test", "fixtures");
const textPdf = path.join(fixtures, "text.pdf");
const noTextPdf = path.join(fixtures, "notext.pdf");

async function tmpDir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "rag-pdf-"));
}

describe("PDF conversion", () => {
  it("writes a Markdown file containing the extracted text for a text-bearing PDF", async () => {
    // Covers: FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, AT-PDF-CONVERTMD, TEST-PDF-EXTRACT (PR-PDF-CONVERT)
    const out = await tmpDir();
    const result = await convertPdf(textPdf, out);
    expect(result.markdownPath).toBe(path.join(out, "text.md"));
    expect(result.skipped).toBeFalsy();
    const md = await readFile(result.markdownPath!, "utf-8");
    expect(md).toContain("Retrieval Augmented Generation");
    expect(md).toContain("Cats");
  });

  it("skips a no-text PDF with a reported reason instead of writing a file", async () => {
    // Covers: FR-PDF-SKIPNOTEXT, AT-PDF-SKIPNOTEXT (PR-PDF-CONVERT)
    const out = await tmpDir();
    const result = await convertPdf(noTextPdf, out);
    expect(result.skipped).toBe(true);
    expect(result.reason).toBeTruthy();
    expect(result.markdownPath).toBeUndefined();
    const entries = await readdir(out);
    expect(entries).toHaveLength(0);
  });

  it("overwrites an existing Markdown file atomically on reconversion", async () => {
    // Covers: FR-PDF-WRITEMD (PR-PDF-CONVERT)
    const out = await tmpDir();
    const target = path.join(out, "text.md");
    await writeFile(target, "stale content", "utf-8");
    const result = await convertPdf(textPdf, out);
    expect(result.markdownPath).toBe(target);
    const md = await readFile(target, "utf-8");
    expect(md).not.toContain("stale content");
    expect(md).toContain("Retrieval Augmented Generation");
    const entries = await readdir(out);
    expect(entries).toEqual(["text.md"]);
  });

  it("converts a batch, writing the text PDF and skipping the no-text PDF", async () => {
    // Covers: FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT (PR-PDF-CONVERT)
    const out = await tmpDir();
    const results = await convertPdfs([textPdf, noTextPdf], out);
    const written = results.filter((r) => r.markdownPath);
    const skipped = results.filter((r) => r.skipped);
    expect(written).toHaveLength(1);
    expect(skipped).toHaveLength(1);
  });

  it("performs conversion without any network access", async () => {
    // Covers: NFR-PDF-OFFLINE, AT-PDF-OFFLINE (PR-PDF-CONVERT)
    const out = await tmpDir();
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (() => {
      fetchCalls++;
      throw new Error("network access is not allowed during conversion");
    }) as unknown as typeof fetch;
    try {
      const result = await convertPdf(textPdf, out);
      expect(result.markdownPath).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(fetchCalls).toBe(0);
  });

  it("writes the expected Markdown file when invoked through the convert-pdf CLI command", async () => {
    // Covers: FR-PDF-WRITEMD, UC-PDF-CONVERT, TEST-CLI-COMMANDS (PR-PDF-CONVERT)
    const out = await tmpDir();
    await execFileAsync(
      process.execPath,
      ["--import", "tsx", "src/cli.ts", "convert-pdf", "--out", out, textPdf],
      { cwd: repoRoot },
    );
    const md = await readFile(path.join(out, "text.md"), "utf-8");
    expect(md).toContain("Retrieval Augmented Generation");
  }, 30000);
});
