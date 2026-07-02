/**
 * Offline PDF-to-Markdown conversion (COMP-PDF, IFACE-PDFCONVERT).
 *
 * Extracts the text layer from a PDF with `unpdf` (a pure-JS pdf.js build that
 * never reaches the network) and writes `outDir/<basename>.md`, overwriting any
 * existing file atomically. A PDF whose extracted text is empty after trimming
 * is treated as a no-text (image-only) PDF and skipped with a reported reason
 * instead of writing an empty file.
 *
 * Requirements: FR-PDF-DETECTTEXT, FR-PDF-WRITEMD, FR-PDF-SKIPNOTEXT,
 * NFR-PDF-OFFLINE.
 */
import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

/** Outcome of converting a single PDF. */
export interface ConvertResult {
  /** Absolute or relative path of the input PDF. */
  input: string;
  /** Path of the written Markdown file, present only when text was extracted. */
  markdownPath?: string;
  /** True when the PDF was skipped because it had no extractable text. */
  skipped?: boolean;
  /** Human-readable reason, present only when the PDF was skipped. */
  reason?: string;
}

/**
 * Convert a single PDF to Markdown under `outDir`. Returns the written path, or
 * a skip result when the PDF has no extractable text after trimming.
 */
export async function convertPdf(inputPath: string, outDir: string): Promise<ConvertResult> {
  let data: Uint8Array;
  try {
    data = new Uint8Array(await readFile(inputPath));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot read PDF at ${inputPath}: ${message}`);
  }

  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: true });
  const trimmed = text.trim();

  if (trimmed === "") {
    return {
      input: inputPath,
      skipped: true,
      reason: "no extractable text layer (image-only or empty PDF)",
    };
  }

  const base = path.basename(inputPath, path.extname(inputPath));
  const markdownPath = path.join(outDir, `${base}.md`);
  const tempPath = path.join(outDir, `.${base}.md.${process.pid}.tmp`);
  await writeFile(tempPath, `${trimmed}\n`, "utf-8");
  await rename(tempPath, markdownPath);

  return { input: inputPath, markdownPath };
}

/** Convert several PDFs to Markdown under `outDir`, one result per input. */
export async function convertPdfs(inputPaths: string[], outDir: string): Promise<ConvertResult[]> {
  const results: ConvertResult[] = [];
  for (const inputPath of inputPaths) {
    results.push(await convertPdf(inputPath, outDir));
  }
  return results;
}
